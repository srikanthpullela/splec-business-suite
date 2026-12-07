import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  DEFAULT_PIPELINE_STAGES,
  PLAN_DEFINITIONS,
  SYSTEM_ROLE_TEMPLATES,
  TRIAL_DAYS,
  TRIAL_PLAN_KEY,
  type CreateCompanyInput,
} from '@splec/shared';
import { AuditService } from '../../core/audit/audit.service';
import { Db, type Tx } from '../../core/db/db.service';
import { EventsService } from '../../core/events/events.service';

/** Tenant provisioning: creates a company with its default roles, pipeline, owner and trial. */
@Injectable()
export class CompaniesService implements OnModuleInit {
  private readonly logger = new Logger('Companies');

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  async onModuleInit() {
    await this.ensurePlans();
  }

  /** Idempotently inserts the default SaaS plans (existing rows are left untouched). */
  async ensurePlans() {
    await this.db.prisma.plan.createMany({
      data: PLAN_DEFINITIONS.map((p, i) => ({
        key: p.key,
        name: p.name,
        description: p.description,
        priceMonthly: p.priceMonthly === null ? null : new Prisma.Decimal(p.priceMonthly),
        priceYearly: p.priceYearly === null ? null : new Prisma.Decimal(p.priceYearly),
        currency: p.currency,
        limits: p.limits as unknown as Prisma.InputJsonObject,
        highlights: p.highlights,
        sortOrder: i,
      })),
      skipDuplicates: true,
    });
  }

  /**
   * Provisions a new company inside an open transaction and makes `userId` its owner.
   * Sets the RLS context to the new tenant for the rest of the transaction.
   */
  async provisionTenant(tx: Tx, p: { userId: string; company: CreateCompanyInput; isDemo?: boolean }) {
    const slug = await this.uniqueSlug(tx, p.company.name);
    const tenant = await tx.tenant.create({
      data: { name: p.company.name, slug, status: 'TRIAL', isDemo: p.isDemo ?? false },
    });
    await Db.setContext(tx, { tenantId: tenant.id, userId: p.userId });

    await tx.companyProfile.create({
      data: {
        tenantId: tenant.id,
        displayName: p.company.name,
        businessType: p.company.businessType,
        industry: p.company.industry,
        country: p.company.country,
        currency: p.company.currency,
        timezone: p.company.timezone,
        fiscalYearStartMonth: p.company.country === 'IN' ? 4 : 1,
      },
    });

    const roles = new Map<string, string>();
    for (const r of SYSTEM_ROLE_TEMPLATES) {
      const role = await tx.role.create({
        data: { tenantId: tenant.id, key: r.key, name: r.name, description: r.description, isSystem: true, permissions: r.permissions },
      });
      roles.set(r.key, role.id);
    }

    const membership = await tx.membership.create({
      data: { tenantId: tenant.id, userId: p.userId, roleId: roles.get('owner')!, isOwner: true },
    });
    await tx.employeeProfile.create({
      data: { tenantId: tenant.id, membershipId: membership.id, employeeCode: 'EMP-001', designation: 'Founder' },
    });

    await tx.pipelineStage.createMany({
      data: DEFAULT_PIPELINE_STAGES.map((s, i) => ({ tenantId: tenant.id, name: s.name, type: s.type, color: s.color, position: i })),
    });

    const plan = await tx.plan.findUnique({ where: { key: TRIAL_PLAN_KEY } });
    if (plan) {
      const now = new Date();
      await tx.subscription.create({
        data: {
          tenantId: tenant.id,
          planId: plan.id,
          status: 'TRIALING',
          trialEndsAt: new Date(now.getTime() + TRIAL_DAYS * 86_400_000),
          currentPeriodStart: now,
        },
      });
    } else {
      this.logger.warn('Trial plan missing — run the seed or restart the API to create plans');
    }

    await this.audit.record(tx, {
      tenantId: tenant.id,
      action: 'company.created',
      entityType: 'tenant',
      entityId: tenant.id,
      summary: `Company "${tenant.name}" created`,
    });
    await this.events.publish(tx, 'tenant.created', { tenantId: tenant.id, name: tenant.name }, { tenantId: tenant.id });
    return { tenant, membership };
  }

  private async uniqueSlug(tx: Tx, name: string) {
    const base =
      name
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'company';
    let slug = base;
    for (let i = 0; i < 20; i++) {
      const exists = await tx.tenant.findUnique({ where: { slug }, select: { id: true } });
      if (!exists) return slug;
      slug = `${base}-${Math.random().toString(36).slice(2, 6)}`;
    }
    return `${base}-${Date.now().toString(36)}`;
  }
}
