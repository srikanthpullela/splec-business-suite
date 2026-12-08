import { Prisma, type TaskStatus } from '@prisma/client';
import type { Tx } from '../core/db/db.service';
import { buyerParty } from '../modules/finance/finance.utils';

const D = (v: number | string) => new Prisma.Decimal(v);
const DAY = 86_400_000;
const today = () => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
};
const days = (n: number) => new Date(today().getTime() + n * DAY);
const round2 = (v: Prisma.Decimal) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** Indian financial year label for a date, FY starting in April: 2026-12-07 → "2026-27". */
function fyLabel(d: Date) {
  const y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
}

/** Monday (UTC date) of the week containing `d`. */
function mondayOf(d: Date) {
  const diff = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - diff * DAY);
}

export const DEMO_CLIENT_EMAIL = 'client@demo.elqyra.com';

interface TaskRef {
  id: string;
  points: number;
  status: TaskStatus;
  completedAt: Date | null;
  estimate: number;
}

export interface Phase3to5Context {
  tenantId: string;
  members: Map<string, string>;
  projects: Map<string, string>;
  clients: Map<string, string>;
  taskByKey: Map<string, TaskRef>;
  users: Map<string, string>;
  demoPasswordHash: string;
  roles: Map<string, string>;
  seller: unknown;
}

/** Demo data for time tracking, sprints, releases, quotations and the client portal. */
export async function seedPhase3to5(tx: Tx, c: Phase3to5Context) {
  const { tenantId, members, projects, clients, taskByKey } = c;
  const task = (key: string) => {
    const t = taskByKey.get(key);
    if (!t) throw new Error(`Demo task ${key} missing`);
    return t;
  };

  // ── Time tracking: two weeks of realistic entries, one approved + one submitted timesheet ──
  const plan: Record<string, { tasks: string[]; billable: boolean }[]> = {
    sneha: [{ tasks: ['ZER-4', 'ZER-12'], billable: true }, { tasks: ['LPA-6'], billable: true }, { tasks: ['WEB-2'], billable: false }],
    arjun: [{ tasks: ['ZER-5', 'ZER-11'], billable: true }, { tasks: ['LPA-2'], billable: true }, { tasks: ['ZER-10'], billable: true }],
    kavya: [{ tasks: ['WEB-1'], billable: false }, { tasks: ['LPA-7'], billable: true }, { tasks: ['BLR-3'], billable: true }],
    lead: [{ tasks: ['ZER-9'], billable: true }, { tasks: ['BLR-1'], billable: true }, { tasks: ['ZER-8'], billable: true }],
  };
  const minutesPattern = [210, 150, 90];
  const currentMonday = mondayOf(today());
  const lastMonday = new Date(currentMonday.getTime() - 7 * DAY);
  const taskMinutes = new Map<string, number>();
  const entriesByMemberWeek = new Map<string, { ids: string[]; total: number; billable: number }>();
  for (const [who, slots] of Object.entries(plan)) {
    const membershipId = members.get(who)!;
    for (let d = -13; d <= -1; d++) {
      const date = days(d);
      const dow = date.getUTCDay();
      if (dow === 0 || dow === 6) continue;
      let start = date.getTime() + 4 * 3_600_000; // 09:30 IST
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[(i + d + 20) % slots.length];
        const key = slot.tasks[(d + 20) % slot.tasks.length];
        const t = task(key);
        const minutes = minutesPattern[i] - ((d + 13) % 3) * 15;
        const startedAt = new Date(start);
        const endedAt = new Date(start + minutes * 60_000);
        start = endedAt.getTime() + 30 * 60_000;
        const projectId = projects.get(key.split('-')[0].toLowerCase())!;
        const entry = await tx.timeEntry.create({
          data: {
            tenantId,
            membershipId,
            projectId,
            taskId: t.id,
            description: i === 0 ? 'Implementation & code review' : i === 1 ? 'Bug fixing and QA support' : 'Sync with team',
            startedAt,
            endedAt,
            durationMinutes: minutes,
            isBillable: slot.billable,
          },
        });
        taskMinutes.set(t.id, (taskMinutes.get(t.id) ?? 0) + minutes);
        const wk = `${membershipId}:${mondayOf(date).toISOString()}`;
        const agg = entriesByMemberWeek.get(wk) ?? { ids: [], total: 0, billable: 0 };
        agg.ids.push(entry.id);
        agg.total += minutes;
        if (slot.billable) agg.billable += minutes;
        entriesByMemberWeek.set(wk, agg);
      }
    }
  }
  // A timer that's still running (shows in Sneha's top bar).
  await tx.timeEntry.create({
    data: {
      tenantId,
      membershipId: members.get('sneha')!,
      projectId: projects.get('zer')!,
      taskId: task('ZER-4').id,
      description: 'Order summary & address validation',
      startedAt: new Date(Date.now() - 47 * 60_000),
      isBillable: true,
    },
  });
  for (const [taskId, minutes] of taskMinutes) {
    await tx.task.update({ where: { id: taskId }, data: { actualHours: D((minutes / 60).toFixed(2)) } });
  }
  const timesheet = async (who: string, status: 'APPROVED' | 'SUBMITTED') => {
    const membershipId = members.get(who)!;
    const agg = entriesByMemberWeek.get(`${membershipId}:${lastMonday.toISOString()}`);
    if (!agg) return;
    const sheet = await tx.timesheet.create({
      data: {
        tenantId,
        membershipId,
        weekStart: lastMonday,
        status,
        totalMinutes: agg.total,
        billableMinutes: agg.billable,
        submittedAt: days(-2),
        decidedById: status === 'APPROVED' ? members.get('pm') : null,
        decidedAt: status === 'APPROVED' ? days(-1) : null,
      },
    });
    await tx.timeEntry.updateMany({ where: { id: { in: agg.ids } }, data: { timesheetId: sheet.id } });
  };
  await timesheet('arjun', 'APPROVED');
  await timesheet('sneha', 'SUBMITTED');

  // ── Sprints (Zenith: one completed, one active, one planned; Lotus: one active) ──
  const zer = projects.get('zer')!;
  const sprint = async (o: { projectId: string; name: string; goal: string; status: 'COMPLETED' | 'ACTIVE' | 'PLANNED'; start: number; end: number; keys: string[] }) => {
    const committed = o.keys.reduce((s, k) => s + task(k).points, 0);
    const sp = await tx.sprint.create({
      data: {
        tenantId,
        projectId: o.projectId,
        name: o.name,
        goal: o.goal,
        status: o.status,
        startDate: days(o.start),
        endDate: days(o.end),
        startedAt: o.status === 'PLANNED' ? null : days(o.start),
        completedAt: o.status === 'COMPLETED' ? days(o.end) : null,
        committedPoints: o.status === 'PLANNED' ? null : committed,
      },
    });
    await tx.task.updateMany({ where: { id: { in: o.keys.map((k) => task(k).id) } }, data: { sprintId: sp.id } });
  };
  await sprint({ projectId: zer, name: 'Sprint 1', goal: 'Foundations: storefront, catalogue API and design system', status: 'COMPLETED', start: -70, end: -43, keys: ['ZER-1', 'ZER-2', 'ZER-3'] });
  await sprint({ projectId: zer, name: 'Sprint 2', goal: 'Checkout MVP ready for client UAT', status: 'ACTIVE', start: -9, end: 5, keys: ['ZER-4', 'ZER-5', 'ZER-8', 'ZER-10', 'ZER-11', 'ZER-12'] });
  await sprint({ projectId: zer, name: 'Sprint 3', goal: 'Order management and search', status: 'PLANNED', start: 6, end: 19, keys: ['ZER-6', 'ZER-7'] });
  await sprint({ projectId: projects.get('lpa')!, name: 'Beta hardening', goal: 'Stabilise the beta for app-store submission', status: 'ACTIVE', start: -6, end: 8, keys: ['LPA-2', 'LPA-3', 'LPA-4', 'LPA-6'] });

  // ── Releases ──
  const zerRelease = await tx.release.create({
    data: { tenantId, projectId: zer, name: 'Storefront MVP', version: '1.0.0', status: 'IN_PROGRESS', targetDate: days(20), description: 'First public release of the new storefront.' },
  });
  await tx.task.updateMany({
    where: { id: { in: ['ZER-4', 'ZER-5', 'ZER-6', 'ZER-8', 'ZER-10', 'ZER-11', 'ZER-12'].map((k) => task(k).id) } },
    data: { releaseId: zerRelease.id },
  });
  const ifdRelease = await tx.release.create({
    data: {
      tenantId,
      projectId: projects.get('ifd')!,
      name: 'Fleet dashboard GA',
      version: '1.0.0',
      status: 'RELEASED',
      targetDate: days(-40),
      releasedAt: days(-38),
      notes: '## Fleet dashboard GA (1.0.0)\n\n### ✨ Features\n- IFD-1: Live vehicle map\n- IFD-2: Fuel efficiency reports\n\n### 🛠 Improvements\n- IFD-3: Dashboard UI polish',
    },
  });
  await tx.task.updateMany({ where: { id: { in: ['IFD-1', 'IFD-2', 'IFD-3'].map((k) => task(k).id) } }, data: { releaseId: ifdRelease.id } });

  // ── Quotations / proposals ──
  let quoteSeq = 0;
  const quote = async (o: {
    client: string;
    title: string;
    status: 'DRAFT' | 'SENT' | 'ACCEPTED' | 'REJECTED';
    issued: number;
    items: [string, number, number][];
    responded?: number;
    respondedBy?: string;
    reason?: string;
    projectKey?: string;
  }) => {
    const client = await tx.client.findUniqueOrThrow({ where: { id: clients.get(o.client)! } });
    const exportSupply = client.country !== 'IN';
    const intra = !exportSupply && client.stateCode === '29';
    let subtotal = D(0), cgst = D(0), sgst = D(0), igst = D(0);
    const items = o.items.map(([description, qty, price], i) => {
      const taxable = round2(D(qty).mul(price));
      const cg = intra ? round2(taxable.mul(9).div(100)) : D(0);
      const sg = intra ? round2(taxable.mul(9).div(100)) : D(0);
      const ig = intra || exportSupply ? D(0) : round2(taxable.mul(18).div(100));
      subtotal = subtotal.add(taxable);
      cgst = cgst.add(cg);
      sgst = sgst.add(sg);
      igst = igst.add(ig);
      return { tenantId, description, hsnSac: '998314', quantity: D(qty), unitPrice: D(price), taxRate: D(exportSupply ? 0 : 18), taxableAmount: taxable, cgstAmount: cg, sgstAmount: sg, igstAmount: ig, total: taxable.add(cg).add(sg).add(ig), position: i };
    });
    const tax = cgst.add(sgst).add(igst);
    const issueDate = days(o.issued);
    const draft = o.status === 'DRAFT';
    await tx.quotation.create({
      data: {
        tenantId,
        number: `QT/${fyLabel(issueDate)}/${String(++quoteSeq).padStart(4, '0')}`,
        title: o.title,
        clientId: client.id,
        projectId: o.projectKey ? projects.get(o.projectKey) : null,
        status: o.status,
        issueDate,
        validUntil: days(o.issued + 30),
        taxMode: exportSupply ? 'EXPORT' : intra ? 'INTRA_STATE' : 'INTER_STATE',
        placeOfSupplyStateCode: client.stateCode,
        subtotal,
        taxableAmount: subtotal,
        cgstTotal: cgst,
        sgstTotal: sgst,
        igstTotal: igst,
        taxTotal: tax,
        total: subtotal.add(tax),
        paymentTerms: '40% advance, 40% on UAT sign-off, 20% on go-live',
        deliveryTimeline: '10–12 weeks from kick-off',
        introduction: `Thank you for the opportunity to work with you. This proposal covers the scope, timeline and commercials for “${o.title}”.`,
        terms: 'Prices exclude third-party licences. Quotation valid for 30 days.',
        notes: exportSupply ? 'Export of services — zero-rated under LUT.' : null,
        sellerSnapshot: draft ? undefined : (c.seller as Prisma.InputJsonObject),
        buyerSnapshot: draft ? undefined : (buyerParty(client) as unknown as Prisma.InputJsonObject),
        sentAt: draft ? null : days(o.issued),
        respondedAt: o.responded !== undefined ? days(o.responded) : null,
        respondedByName: o.respondedBy ?? null,
        rejectionReason: o.reason ?? null,
        createdById: members.get('sales'),
        items: { create: items },
      },
    });
  };
  await quote({ client: 'orbit', title: 'AI support assistant — Phase 2', status: 'ACCEPTED', issued: -20, responded: -15, respondedBy: 'Jessica Lee', items: [['Phase 2: multilingual intents & analytics', 1, 1400000], ['Hypercare (4 weeks)', 1, 200000]] });
  await quote({ client: 'lotus', title: 'Annual maintenance contract', status: 'REJECTED', issued: -40, responded: -33, respondedBy: 'Dr. Meera Pillai', reason: 'Budget deferred to next quarter', items: [['AMC — patient app (12 months)', 12, 45000]], projectKey: 'lpa' });
  await quote({ client: 'bright', title: 'LMS revamp proposal', status: 'SENT', issued: -9, items: [['Discovery & architecture', 1, 450000], ['Course authoring module', 1, 600000], ['Learner dashboard', 1, 300000], ['Payments & subscriptions', 1, 150000]], projectKey: 'blr' });
  await quote({ client: 'zenith', title: 'Mobile app (iOS & Android) add-on', status: 'DRAFT', issued: 0, items: [['React Native app — iOS & Android', 1, 900000], ['App store setup & release', 1, 40000]] });
  await tx.companyProfile.update({ where: { tenantId }, data: { quoteNextNumber: quoteSeq + 1 } });

  // ── Client portal: Zenith's CTO can follow the replatform project ──
  const clientUser =
    (await tx.user.findUnique({ where: { email: DEMO_CLIENT_EMAIL } })) ??
    (await tx.user.create({
      data: { email: DEMO_CLIENT_EMAIL, firstName: 'Rohan', lastName: 'Kapoor', passwordHash: c.demoPasswordHash, emailVerifiedAt: new Date() },
    }));
  const clientMembership = await tx.membership.create({ data: { tenantId, userId: clientUser.id, roleId: c.roles.get('client')! } });
  await tx.clientPortalAccess.create({ data: { tenantId, membershipId: clientMembership.id, clientId: clients.get('zenith')!, createdById: members.get('owner') } });
  await tx.project.update({ where: { id: zer }, data: { clientPortalVisible: true } });
  await tx.task.updateMany({ where: { id: { in: ['ZER-4', 'ZER-5', 'ZER-6', 'ZER-10', 'ZER-11'].map((k) => task(k).id) } }, data: { clientVisible: true } });
  await tx.taskComment.createMany({
    data: [
      { tenantId, taskId: task('ZER-4').id, authorId: members.get('pm'), body: 'Checkout is ready for your review on staging — please try a test order with UPI.', isInternal: false, createdAt: days(-2) },
      { tenantId, taskId: task('ZER-4').id, authorId: clientMembership.id, body: 'Looks great! Could we also capture the customer GSTIN for B2B orders?', isInternal: false, createdAt: days(-1) },
    ],
  });
  const zerProject = await tx.project.update({ where: { id: zer }, data: { taskSequence: { increment: 1 } } });
  await tx.task.create({
    data: {
      tenantId,
      projectId: zer,
      number: zerProject.taskSequence,
      title: 'Add GSTIN field on checkout for B2B buyers',
      description: 'Raised from the client portal: B2B customers need to enter their GSTIN so invoices show it.',
      type: 'SUPPORT',
      status: 'TODO',
      priority: 'MEDIUM',
      reporterId: clientMembership.id,
      clientVisible: true,
      position: zerProject.taskSequence * 1000,
    },
  });
  await tx.notification.create({
    data: {
      tenantId,
      recipientId: clientMembership.id,
      type: 'portal.welcome',
      title: 'Welcome to your Nimbus Digital project portal',
      body: 'Follow progress, review deliverables, approve proposals and pay invoices in one place.',
      link: '/portal',
    },
  });
}
