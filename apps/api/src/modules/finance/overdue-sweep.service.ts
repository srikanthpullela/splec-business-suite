import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db } from '../../core/db/db.service';
import { EventsService } from '../../core/events/events.service';
import { money, dateOnly } from '../../common/serialize';
import { dbDate, todayIso } from './finance.utils';

const HOUR = 60 * 60 * 1000;

/**
 * Hourly job: flips unpaid invoices past their due date to OVERDUE and publishes
 * `invoice.overdue` exactly once per transition. Disabled under NODE_ENV=test (call `sweepOverdue()`).
 */
@Injectable()
export class OverdueSweepService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('FinanceOverdueSweep');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.safeSweep(), HOUR);
    this.timer.unref();
    setTimeout(() => void this.safeSweep(), 30_000).unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  private async safeSweep() {
    if (this.running) return;
    this.running = true;
    try {
      const n = await this.sweepOverdue();
      if (n) this.logger.log(`Marked ${n} invoice(s) overdue`);
    } catch (err) {
      this.logger.error(`Overdue sweep failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Returns the number of invoices transitioned to OVERDUE. */
  async sweepOverdue(now = new Date()): Promise<number> {
    // UTC date is used for candidate discovery; each tenant is re-checked against its own time zone.
    const utcToday = now.toISOString().slice(0, 10);
    const candidates = await this.db.system('finance: overdue sweep', (tx) =>
      tx.invoice.findMany({
        where: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, dueDate: { lt: dbDate(addDays(utcToday, 1)) } },
        select: { id: true, tenantId: true },
        take: 5000,
      }),
    );
    let changed = 0;
    for (const c of candidates) {
      try {
        const done = await this.db.tenant(
          async (tx) => {
            const profile = await tx.companyProfile.findUnique({ where: { tenantId: c.tenantId }, select: { timezone: true } });
            const today = todayIso(profile?.timezone ?? 'Asia/Kolkata', now);
            const res = await tx.invoice.updateMany({
              where: { id: c.id, tenantId: c.tenantId, status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, dueDate: { lt: dbDate(today) } },
              data: { status: 'OVERDUE' },
            });
            if (res.count !== 1) return false;
            const inv = await tx.invoice.findFirstOrThrow({ where: { id: c.id, tenantId: c.tenantId } });
            await this.audit.record(tx, {
              tenantId: c.tenantId,
              action: 'invoice.overdue',
              entityType: 'invoice',
              entityId: inv.id,
              summary: `Invoice ${inv.number} is overdue (${money(inv.balanceDue)} ${inv.currency} due ${dateOnly(inv.dueDate)})`,
            });
            await this.events.publish(
              tx,
              'invoice.overdue',
              {
                invoiceId: inv.id,
                invoiceNumber: inv.number,
                clientId: inv.clientId,
                balanceDue: money(inv.balanceDue)!,
                currency: inv.currency,
                dueDate: dateOnly(inv.dueDate)!,
              },
              { tenantId: c.tenantId },
            );
            return true;
          },
          { tenantId: c.tenantId },
        );
        if (done) changed++;
      } catch (err) {
        this.logger.warn(`Failed to mark invoice ${c.id} overdue: ${(err as Error).message}`);
      }
    }
    return changed;
  }
}

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
