import type { INestApplicationContext } from '@nestjs/common';
import { Prisma, type TaskPriority, type TaskStatus, type TaskType } from '@prisma/client';
import { PasswordService } from '../core/auth/password.service';
import { Db, type Tx } from '../core/db/db.service';
import { CompaniesService } from '../modules/companies/companies.service';
import { buyerParty, sellerParty } from '../modules/finance/finance.utils';
import { DEMO_CLIENT_EMAIL, seedPhase3to5 } from './demo-data-phase3-5';

const DEMO_COMPANY = 'Nimbus Digital (Demo)';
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

interface DemoUser {
  key: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  designation: string;
  dept: string;
  code: string;
}

const USERS: DemoUser[] = [
  { key: 'owner', email: 'demo@demo.elqyra.com', firstName: 'Aarav', lastName: 'Mehta', role: 'owner', designation: 'Founder & CEO', dept: 'Leadership', code: 'EMP-001' },
  { key: 'pm', email: 'priya.pm@demo.elqyra.com', firstName: 'Priya', lastName: 'Sharma', role: 'project_manager', designation: 'Senior Project Manager', dept: 'Engineering', code: 'EMP-002' },
  { key: 'lead', email: 'rahul.lead@demo.elqyra.com', firstName: 'Rahul', lastName: 'Verma', role: 'team_lead', designation: 'Engineering Lead', dept: 'Engineering', code: 'EMP-003' },
  { key: 'sneha', email: 'sneha.dev@demo.elqyra.com', firstName: 'Sneha', lastName: 'Iyer', role: 'employee', designation: 'Frontend Engineer', dept: 'Engineering', code: 'EMP-004' },
  { key: 'arjun', email: 'arjun.dev@demo.elqyra.com', firstName: 'Arjun', lastName: 'Nair', role: 'employee', designation: 'Backend Engineer', dept: 'Engineering', code: 'EMP-005' },
  { key: 'kavya', email: 'kavya.design@demo.elqyra.com', firstName: 'Kavya', lastName: 'Reddy', role: 'employee', designation: 'Product Designer', dept: 'Design', code: 'EMP-006' },
  { key: 'finance', email: 'vikram.finance@demo.elqyra.com', firstName: 'Vikram', lastName: 'Rao', role: 'finance_manager', designation: 'Finance Manager', dept: 'Finance & Operations', code: 'EMP-007' },
  { key: 'sales', email: 'ananya.sales@demo.elqyra.com', firstName: 'Ananya', lastName: 'Gupta', role: 'sales_manager', designation: 'Head of Sales', dept: 'Sales', code: 'EMP-008' },
];

/** Creates the demo company with realistic sample data. Idempotent: skips if it already exists. */
export async function seedDemoData(app: INestApplicationContext, demoPassword: string): Promise<string> {
  const db = app.get(Db);
  const passwords = app.get(PasswordService);
  const companies = app.get(CompaniesService);

  const existing = await db.prisma.tenant.findFirst({ where: { name: DEMO_COMPANY, isDemo: true } });
  if (existing) return demoBanner(demoPassword, true);

  const hash = await passwords.hash(demoPassword);
  const users = new Map<string, string>();
  for (const u of USERS) {
    const user =
      (await db.prisma.user.findUnique({ where: { email: u.email } })) ??
      (await db.prisma.user.create({
        data: { email: u.email, firstName: u.firstName, lastName: u.lastName, passwordHash: hash, emailVerifiedAt: new Date() },
      }));
    users.set(u.key, user.id);
  }

  await db.transaction(async (tx) => {
    const ownerId = users.get('owner')!;
    const { tenant, membership: ownerMembership } = await companies.provisionTenant(tx, {
      userId: ownerId,
      isDemo: true,
      company: { name: DEMO_COMPANY, businessType: 'SOFTWARE_DEVELOPMENT', industry: 'Software & IT services', country: 'IN', currency: 'INR', timezone: 'Asia/Kolkata' },
    });
    const tenantId = tenant.id;
    await tx.user.update({ where: { id: ownerId }, data: { lastTenantId: tenantId } });
    await tx.companyProfile.update({
      where: { tenantId },
      data: {
        legalName: 'Nimbus Digital Private Limited',
        email: 'hello@nimbus.example',
        phone: '+91 80 4000 1234',
        website: 'https://nimbus.example',
        gstin: '29AAHCN4321K1Z8',
        pan: 'AAHCN4321K',
        addressLine1: '4th Floor, Prestige Tech Park',
        addressLine2: 'Outer Ring Road, Marathahalli',
        city: 'Bengaluru',
        state: 'Karnataka',
        stateCode: '29',
        postalCode: '560103',
        brandColor: '#155260',
      },
    });

    // ── People ──
    const roles = new Map((await tx.role.findMany({ where: { tenantId } })).map((r) => [r.key, r.id]));
    const deptIds = new Map<string, string>();
    for (const name of ['Leadership', 'Engineering', 'Design', 'Sales', 'Finance & Operations']) {
      const d = await tx.department.create({ data: { tenantId, name, code: name.slice(0, 3).toUpperCase() } });
      deptIds.set(name, d.id);
    }
    const members = new Map<string, string>([['owner', ownerMembership.id]]);
    await tx.employeeProfile.update({
      where: { membershipId: ownerMembership.id },
      data: { designation: 'Founder & CEO', departmentId: deptIds.get('Leadership'), joiningDate: days(-900), skills: ['Strategy', 'Sales'] },
    });
    for (const u of USERS.filter((x) => x.key !== 'owner')) {
      const m = await tx.membership.create({
        data: { tenantId, userId: users.get(u.key)!, roleId: roles.get(u.role)!, joinedAt: days(-400 + USERS.indexOf(u) * 30) },
      });
      members.set(u.key, m.id);
    }
    for (const u of USERS.filter((x) => x.key !== 'owner')) {
      await tx.employeeProfile.create({
        data: {
          tenantId,
          membershipId: members.get(u.key)!,
          employeeCode: u.code,
          designation: u.designation,
          departmentId: deptIds.get(u.dept),
          joiningDate: days(-400 + USERS.indexOf(u) * 30),
          reportingManagerId: ['sneha', 'arjun'].includes(u.key) ? members.get('lead') : members.get('owner'),
          skills: u.dept === 'Engineering' ? ['TypeScript', 'React', 'Node.js', 'PostgreSQL'] : u.dept === 'Design' ? ['Figma', 'UX research'] : [],
          costRatePerHour: D(u.role === 'employee' ? 900 : 1500),
          billableRatePerHour: D(u.role === 'employee' ? 2200 : 3500),
          phone: '+91 98' + String(10000000 + USERS.indexOf(u) * 1234567).slice(0, 8),
        },
      });
    }
    await tx.department.update({ where: { id: deptIds.get('Engineering')! }, data: { headId: members.get('lead') } });

    // ── CRM: clients & leads ──
    const clientsData = [
      { key: 'zenith', name: 'Zenith Retail Pvt Ltd', email: 'accounts@zenithretail.example', city: 'Mumbai', state: 'Maharashtra', stateCode: '27', gstin: '27AAACZ1234M1Z2', industry: 'Retail', owner: 'sales' },
      { key: 'lotus', name: 'Lotus Health Clinics', email: 'it@lotushealth.example', city: 'Bengaluru', state: 'Karnataka', stateCode: '29', gstin: '29AAGCL5678K1Z9', industry: 'Healthcare', owner: 'sales' },
      { key: 'indus', name: 'Indus Logistics LLP', email: 'ops@induslogistics.example', city: 'Chennai', state: 'Tamil Nadu', stateCode: '33', gstin: '33AAFFI9012Q1Z4', industry: 'Logistics', owner: 'owner' },
      { key: 'bright', name: 'BrightPath EdTech', email: 'founders@brightpath.example', city: 'Hyderabad', state: 'Telangana', stateCode: '36', gstin: '36AAICB3456R1Z7', industry: 'Education', owner: 'sales' },
    ];
    const clients = new Map<string, string>();
    for (const [i, c] of clientsData.entries()) {
      const client = await tx.client.create({
        data: {
          tenantId,
          name: c.name,
          email: c.email,
          phone: `+91 22 6000 10${i}0`,
          industry: c.industry,
          gstin: c.gstin,
          city: c.city,
          state: c.state,
          stateCode: c.stateCode,
          addressLine1: `${10 + i * 7}, Business Park Road`,
          postalCode: `${400001 + i * 1111}`,
          ownerId: members.get(c.owner),
          source: i % 2 ? 'REFERRAL' : 'WEBSITE',
          paymentTermsDays: 15,
          createdAt: days(-300 + i * 60),
        },
      });
      clients.set(c.key, client.id);
      await tx.clientContact.create({
        data: { tenantId, clientId: client.id, name: ['Rohan Kapoor', 'Dr. Meera Pillai', 'Suresh Kumar', 'Nikhil Jain'][i], email: c.email, designation: ['CTO', 'Director', 'Head of Operations', 'Co-founder'][i], isPrimary: true },
      });
    }
    const orbit = await tx.client.create({
      data: { tenantId, name: 'Orbit Labs Inc.', type: 'COMPANY', email: 'hello@orbitlabs.example', city: 'San Francisco', country: 'US', currency: 'USD', industry: 'SaaS', ownerId: members.get('sales'), source: 'PARTNER', createdAt: days(-12) },
    });
    clients.set('orbit', orbit.id);

    const stages = new Map((await tx.pipelineStage.findMany({ where: { tenantId } })).map((s) => [s.name, s.id]));
    const leads: [string, string, string, string, number, string, number][] = [
      ['Mobile app for restaurant chain', 'Karan Malhotra', 'TasteBuds Foods', 'New Lead', 800000, 'WEBSITE', 3],
      ['Website redesign', 'Isha Bansal', 'Urban Nest Realty', 'New Lead', 250000, 'SOCIAL_MEDIA', 5],
      ['ERP integration', 'Manoj Tiwari', 'Sterling Textiles', 'Contacted', 1500000, 'REFERRAL', 2],
      ['Customer portal', 'Farah Khan', 'Kinetic Insurance', 'Contacted', 950000, 'EVENT', 6],
      ['Data analytics dashboard', 'Deepak Joshi', 'AgriGrow Co-op', 'Qualified', 600000, 'WEBSITE', 1],
      ['Telemedicine MVP', 'Dr. Ritu Saxena', 'CareFirst Hospitals', 'Discussion', 2200000, 'PARTNER', 4],
      ['Shopify to headless migration', 'Aditya Rao', 'Hue & Thread', 'Proposal Sent', 1200000, 'REFERRAL', -2],
      ['HRMS customisation', 'Neha Kulkarni', 'PeopleFirst Consulting', 'Proposal Sent', 700000, 'WEBSITE', 7],
      ['Fleet tracking phase 2', 'Suresh Kumar', 'Indus Logistics LLP', 'Negotiation', 900000, 'REFERRAL', 1],
      ['AI support assistant', 'Jessica Lee', 'Orbit Labs Inc.', 'Won', 1800000, 'PARTNER', 0],
      ['School management system', 'Prakash Menon', 'Vidya Trust', 'Lost', 500000, 'EVENT', 0],
    ];
    for (const [i, [title, contact, company, stage, budget, source, followUp]] of leads.entries()) {
      const won = stage === 'Won';
      const lost = stage === 'Lost';
      const lead = await tx.lead.create({
        data: {
          tenantId,
          title,
          contactName: contact,
          companyName: company,
          email: `${contact.split(' ').slice(-1)[0].toLowerCase()}@${company.split(' ')[0].toLowerCase()}.example`,
          phone: `+91 99${String(10000000 + i * 7654321).slice(0, 8)}`,
          source: source as 'WEBSITE',
          interestedServices: i % 2 ? ['Web development', 'UI/UX'] : ['Mobile app', 'Cloud'],
          budget: D(budget),
          expectedTimeline: `${2 + (i % 4)} months`,
          requirements: `${title} for ${company}. Discovery call notes captured in activities.`,
          stageId: stages.get(stage)!,
          position: i,
          assignedToId: members.get(i % 3 === 0 ? 'owner' : 'sales'),
          followUpAt: won || lost ? null : days(followUp),
          wonAt: won ? days(-12) : null,
          lostAt: lost ? days(-20) : null,
          lostReason: lost ? 'Chose a lower-cost vendor' : null,
          convertedClientId: won ? orbit.id : null,
          createdAt: days(-60 + i * 4),
        },
      });
      await tx.crmActivity.create({
        data: { tenantId, leadId: lead.id, type: 'CALL', content: `Discovery call with ${contact}. Budget and timeline confirmed.`, authorId: members.get('sales'), occurredAt: days(-50 + i * 4) },
      });
      if (won) await tx.client.update({ where: { id: orbit.id }, data: { convertedFromLeadId: lead.id } });
    }

    // ── Projects, milestones, tasks ──
    type P = { key: string; code: string; name: string; client?: string; pm: string; status: 'IN_PROGRESS' | 'AT_RISK' | 'COMPLETED' | 'PLANNING' | 'ON_HOLD'; contract?: number; budget?: number; start: number; due: number; billing: 'FIXED_PRICE' | 'MILESTONE' | 'TIME_AND_MATERIALS' | 'NON_BILLABLE'; team: string[]; category: string };
    const projectDefs: P[] = [
      { key: 'zer', code: 'ZER', name: 'Zenith E-commerce Replatform', client: 'zenith', pm: 'pm', status: 'IN_PROGRESS', contract: 2400000, budget: 1800000, start: -95, due: 55, billing: 'MILESTONE', team: ['lead', 'sneha', 'arjun', 'kavya'], category: 'Web application' },
      { key: 'lpa', code: 'LPA', name: 'Lotus Patient App', client: 'lotus', pm: 'pm', status: 'AT_RISK', contract: 1200000, budget: 900000, start: -120, due: 13, billing: 'FIXED_PRICE', team: ['sneha', 'arjun'], category: 'Mobile app' },
      { key: 'ifd', code: 'IFD', name: 'Indus Fleet Dashboard', client: 'indus', pm: 'lead', status: 'COMPLETED', contract: 650000, budget: 500000, start: -200, due: -38, billing: 'FIXED_PRICE', team: ['arjun', 'kavya'], category: 'Dashboard' },
      { key: 'blr', code: 'BLR', name: 'BrightPath LMS Revamp', client: 'bright', pm: 'pm', status: 'PLANNING', contract: 1500000, budget: 1100000, start: 29, due: 150, billing: 'MILESTONE', team: ['lead', 'kavya'], category: 'Web application' },
      { key: 'web', code: 'WEB', name: 'Internal: Company Website', pm: 'lead', status: 'ON_HOLD', start: -40, due: 60, billing: 'NON_BILLABLE', team: ['kavya', 'sneha'], category: 'Internal' },
    ];
    const projects = new Map<string, string>();
    for (const p of projectDefs) {
      const project = await tx.project.create({
        data: {
          tenantId,
          code: p.code,
          name: p.name,
          description: `${p.name} — scope, deliverables and acceptance criteria agreed in the SOW.`,
          clientId: p.client ? clients.get(p.client) : null,
          category: p.category,
          managerId: members.get(p.pm),
          status: p.status,
          priority: p.status === 'AT_RISK' ? 'HIGH' : 'MEDIUM',
          startDate: days(p.start),
          dueDate: days(p.due),
          completedAt: p.status === 'COMPLETED' ? days(-36) : null,
          contractValue: p.contract ? D(p.contract) : null,
          budget: p.budget ? D(p.budget) : null,
          billingType: p.billing,
          createdById: members.get('owner'),
          createdAt: days(p.start - 10),
        },
      });
      projects.set(p.key, project.id);
      await tx.projectMember.create({ data: { tenantId, projectId: project.id, membershipId: members.get(p.pm)!, role: 'MANAGER' } });
      for (const t of p.team.filter((x) => x !== p.pm)) {
        await tx.projectMember.create({ data: { tenantId, projectId: project.id, membershipId: members.get(t)!, role: t === 'lead' ? 'LEAD' : 'MEMBER' } });
      }
    }
    const milestoneDefs: [string, string, number, 'COMPLETED' | 'IN_PROGRESS' | 'PENDING', number | null][] = [
      ['zer', 'Discovery & architecture', -70, 'COMPLETED', 720000],
      ['zer', 'Catalogue & checkout MVP', 10, 'IN_PROGRESS', 960000],
      ['zer', 'Launch & hypercare', 55, 'PENDING', 720000],
      ['lpa', 'Design sign-off', -60, 'COMPLETED', null],
      ['lpa', 'Beta release', -5, 'IN_PROGRESS', null],
      ['lpa', 'App store launch', 13, 'PENDING', null],
      ['ifd', 'Dashboard go-live', -38, 'COMPLETED', null],
      ['blr', 'Kick-off & discovery', 35, 'PENDING', 450000],
    ];
    const milestones = new Map<string, string>();
    for (const [i, [pk, name, due, status, amount]] of milestoneDefs.entries()) {
      const m = await tx.milestone.create({
        data: { tenantId, projectId: projects.get(pk)!, name, dueDate: days(due), status, completedAt: status === 'COMPLETED' ? days(due) : null, amount: amount ? D(amount) : null, position: i },
      });
      milestones.set(`${pk}:${name}`, m.id);
    }

    type T = [string, string, TaskType, TaskStatus, TaskPriority, string | null, number | null, number, number?];
    const taskDefs: T[] = [
      ['zer', 'Set up Next.js storefront skeleton', 'TASK', 'DONE', 'HIGH', 'sneha', -60, 16, 5],
      ['zer', 'Product catalogue API', 'STORY', 'DONE', 'HIGH', 'arjun', -45, 32, 8],
      ['zer', 'Design system & component library', 'STORY', 'DONE', 'MEDIUM', 'kavya', -50, 24, 5],
      ['zer', 'Cart & checkout flow', 'STORY', 'IN_PROGRESS', 'HIGHEST', 'sneha', 6, 40, 13],
      ['zer', 'Razorpay payment integration', 'FEATURE', 'TODO', 'HIGH', 'arjun', 12, 24, 8],
      ['zer', 'Order management admin', 'STORY', 'TODO', 'MEDIUM', 'arjun', 20, 30, 8],
      ['zer', 'Search relevance tuning', 'IMPROVEMENT', 'BACKLOG', 'LOW', null, null, 12, 3],
      ['zer', 'Checkout fails for coupon codes with spaces', 'BUG', 'CODE_REVIEW', 'HIGH', 'sneha', 2, 4, 2],
      ['zer', 'Performance budget & Lighthouse CI', 'TASK', 'BACKLOG', 'MEDIUM', 'lead', null, 8, 3],
      ['zer', 'Migrate legacy customer accounts', 'TASK', 'TESTING', 'HIGH', 'arjun', 3, 20, 5],
      ['zer', 'Wishlist API', 'STORY', 'DONE', 'MEDIUM', 'arjun', -4, 10, 3],
      ['zer', 'Price rounding error in cart totals', 'BUG', 'DONE', 'HIGH', 'sneha', -2, 3, 2],
      ['lpa', 'Appointment booking screens', 'STORY', 'DONE', 'HIGH', 'sneha', -30, 28, 8],
      ['lpa', 'Doctor availability API', 'STORY', 'IN_PROGRESS', 'HIGH', 'arjun', -4, 24, 8],
      ['lpa', 'Push notifications', 'FEATURE', 'TODO', 'MEDIUM', 'sneha', 5, 16, 5],
      ['lpa', 'Login OTP not received on Jio numbers', 'BUG', 'BLOCKED', 'HIGHEST', 'arjun', -2, 6, 3],
      ['lpa', 'Prescription PDF export', 'FEATURE', 'TODO', 'MEDIUM', null, 10, 12, 5],
      ['lpa', 'Crash on Android 12 when uploading reports', 'BUG', 'IN_PROGRESS', 'HIGH', 'sneha', -1, 8, 3],
      ['lpa', 'App store listing assets', 'TASK', 'TODO', 'LOW', 'kavya', 9, 6, 2],
      ['ifd', 'Live vehicle map', 'STORY', 'DONE', 'HIGH', 'arjun', -70, 30, 8],
      ['ifd', 'Fuel efficiency reports', 'STORY', 'DONE', 'MEDIUM', 'arjun', -55, 20, 5],
      ['ifd', 'Dashboard UI polish', 'IMPROVEMENT', 'DONE', 'LOW', 'kavya', -45, 10, 3],
      ['blr', 'Discovery workshop prep', 'TASK', 'TODO', 'MEDIUM', 'lead', 30, 6, 2],
      ['blr', 'Course authoring epic', 'EPIC', 'BACKLOG', 'MEDIUM', null, null, 0],
      ['blr', 'Wireframes for learner dashboard', 'STORY', 'BACKLOG', 'MEDIUM', 'kavya', 40, 16, 5],
      ['web', 'New homepage hero', 'TASK', 'IN_PROGRESS', 'LOW', 'kavya', -10, 6, 2],
      ['web', 'Case studies section', 'TASK', 'TODO', 'LOW', 'sneha', 15, 8, 3],
    ];
    const seq = new Map<string, number>();
    const taskByKey = new Map<string, { id: string; points: number; status: TaskStatus; completedAt: Date | null; estimate: number }>();
    const byProject = new Map<string, string[]>();
    for (const [pk, title, type, status, priority, assignee, due, est, points] of taskDefs) {
      const n = (seq.get(pk) ?? 0) + 1;
      seq.set(pk, n);
      const projectId = projects.get(pk)!;
      const t = await tx.task.create({
        data: {
          tenantId,
          projectId,
          number: n,
          title,
          description: `${title}.\n\nAcceptance criteria are documented in the project wiki.`,
          type,
          status,
          priority,
          severity: type === 'BUG' ? (priority === 'HIGHEST' ? 'CRITICAL' : 'MAJOR') : null,
          reproSteps: type === 'BUG' ? '1. Open the app\n2. Follow the reported flow\n3. Observe the error' : null,
          environment: type === 'BUG' ? 'Production · Chrome 131 / Android 12' : null,
          assigneeId: assignee ? members.get(assignee) : null,
          reporterId: members.get(type === 'BUG' ? 'lead' : 'pm'),
          dueDate: due === null ? null : days(due),
          startDate: due === null ? null : days(due - 14),
          estimateHours: est ? D(est) : null,
          actualHours: status === 'DONE' ? D(Math.round(est * 1.1)) : null,
          storyPoints: points ?? null,
          labels: type === 'BUG' ? ['bug'] : pk === 'zer' ? ['frontend'] : [],
          position: n * 1000,
          completedAt: status === 'DONE' ? days((due ?? 0) - 1) : null,
          milestoneId: pk === 'zer' && n <= 3 ? milestones.get('zer:Discovery & architecture') : pk === 'zer' ? milestones.get('zer:Catalogue & checkout MVP') : null,
          createdAt: days((due ?? 20) - 30),
        },
      });
      byProject.set(pk, [...(byProject.get(pk) ?? []), t.id]);
      taskByKey.set(`${pk.toUpperCase()}-${n}`, { id: t.id, points: points ?? 0, status, completedAt: t.completedAt, estimate: est });
      await tx.taskActivity.create({ data: { tenantId, taskId: t.id, actorId: members.get('pm'), type: 'CREATED', data: { title } } });
    }
    for (const [pk, n] of seq) await tx.project.update({ where: { id: projects.get(pk)! }, data: { taskSequence: n } });
    const zerTasks = byProject.get('zer')!;
    await tx.taskComment.createMany({
      data: [
        { tenantId, taskId: zerTasks[3], authorId: members.get('pm'), body: 'Client wants Apple Pay in phase 2 — keep the payment step pluggable.' },
        { tenantId, taskId: zerTasks[3], authorId: members.get('sneha'), body: 'Noted. Address form is done, working on the order summary now.' },
        { tenantId, taskId: zerTasks[7], authorId: members.get('lead'), body: 'Repro confirmed on staging. Trim + normalise codes before lookup.' },
      ],
    });
    await tx.taskDependency.create({ data: { tenantId, taskId: zerTasks[4], dependsOnTaskId: zerTasks[3] } });

    // ── Finance: invoices, payments, expenses ──
    const seller = sellerParty(await tx.companyProfile.findUniqueOrThrow({ where: { tenantId } }));
    let invoiceSeq = 0;
    let receiptSeq = 0;
    const createInvoice = async (o: { client: string; project?: string; issued: number; dueIn: number; items: [string, number, number][]; status: 'PAID' | 'PARTIALLY_PAID' | 'ISSUED' | 'DRAFT'; paid?: [number, number][] }) => {
      const clientRow = await tx.client.findUniqueOrThrow({ where: { id: clients.get(o.client)! } });
      const exportSupply = clientRow.country !== 'IN';
      const intra = !exportSupply && clientRow.stateCode === seller.stateCode;
      let subtotal = D(0), cgst = D(0), sgst = D(0), igst = D(0);
      const items = o.items.map(([description, qty, price], i) => {
        const taxable = round2(D(qty).mul(price));
        const c = intra ? round2(taxable.mul(9).div(100)) : D(0);
        const s = intra ? round2(taxable.mul(9).div(100)) : D(0);
        const g = intra || exportSupply ? D(0) : round2(taxable.mul(18).div(100));
        subtotal = subtotal.add(taxable);
        cgst = cgst.add(c);
        sgst = sgst.add(s);
        igst = igst.add(g);
        return { tenantId, description, hsnSac: '998314', quantity: D(qty), unitPrice: D(price), taxRate: D(exportSupply ? 0 : 18), taxableAmount: taxable, cgstAmount: c, sgstAmount: s, igstAmount: g, total: taxable.add(c).add(s).add(g), position: i };
      });
      const tax = cgst.add(sgst).add(igst);
      const total = subtotal.add(tax);
      const paid = (o.paid ?? []).reduce((a, [amt]) => a.add(amt), D(0));
      const issueDate = days(o.issued);
      const draft = o.status === 'DRAFT';
      const number = draft ? `DRAFT-${Math.random().toString(36).slice(2, 8).toUpperCase()}` : `INV/${fyLabel(issueDate)}/${String(++invoiceSeq).padStart(4, '0')}`;
      const dueDate = days(o.issued + o.dueIn);
      const overdue = !draft && o.status !== 'PAID' && dueDate < today();
      const invoice = await tx.invoice.create({
        data: {
          tenantId,
          number,
          clientId: clientRow.id,
          projectId: o.project ? projects.get(o.project) : null,
          status: overdue ? 'OVERDUE' : o.status,
          issueDate,
          dueDate,
          taxMode: exportSupply ? 'EXPORT' : intra ? 'INTRA_STATE' : 'INTER_STATE',
          placeOfSupplyStateCode: clientRow.stateCode,
          subtotal,
          taxableAmount: subtotal,
          cgstTotal: cgst,
          sgstTotal: sgst,
          igstTotal: igst,
          taxTotal: tax,
          total,
          amountPaid: paid,
          balanceDue: total.sub(paid),
          notes: exportSupply ? 'Supply meant for export under LUT without payment of IGST.' : 'Thank you for your business.',
          terms: 'Payment due within the agreed terms. Bank transfer / UPI accepted.',
          sellerSnapshot: draft ? undefined : (seller as unknown as Prisma.InputJsonObject),
          buyerSnapshot: draft ? undefined : (buyerParty(clientRow) as unknown as Prisma.InputJsonObject),
          createdById: members.get('finance'),
          issuedAt: draft ? null : issueDate,
          items: { create: items },
        },
      });
      for (const [amount, ago] of o.paid ?? []) {
        await tx.payment.create({
          data: { tenantId, invoiceId: invoice.id, clientId: clientRow.id, amount: D(amount), method: 'BANK_TRANSFER', status: 'SUCCEEDED', gateway: 'MANUAL', reference: `UTR${100000 + receiptSeq * 7919}`, receiptNumber: `RCPT-${String(++receiptSeq).padStart(4, '0')}`, receivedAt: days(ago), recordedById: members.get('finance') },
        });
      }
    };
    const invoiceSpecs: Parameters<typeof createInvoice>[0][] = [
      { client: 'indus', project: 'ifd', issued: -150, dueIn: 15, items: [['Fleet dashboard — design & development (fixed price)', 1, 650000]], status: 'PAID', paid: [[767000, -138]] },
      { client: 'lotus', project: 'lpa', issued: -118, dueIn: 15, items: [['Patient app — UX research & design sprint', 1, 300000]], status: 'PAID', paid: [[354000, -105]] },
      { client: 'indus', issued: -125, dueIn: 15, items: [['Fleet platform support retainer — monthly', 1, 250000]], status: 'PAID', paid: [[295000, -112]] },
      { client: 'indus', issued: -95, dueIn: 15, items: [['Fleet platform support retainer — monthly', 1, 250000]], status: 'PAID', paid: [[295000, -84]] },
      { client: 'zenith', project: 'zer', issued: -72, dueIn: 15, items: [['Milestone 1 — Discovery & architecture', 1, 720000]], status: 'PAID', paid: [[849600, -60]] },
      { client: 'indus', issued: -65, dueIn: 15, items: [['Fleet platform support retainer — monthly', 1, 250000]], status: 'PAID', paid: [[295000, -52]] },
      { client: 'lotus', project: 'lpa', issued: -45, dueIn: 15, items: [['Patient app — design sign-off milestone', 1, 360000]], status: 'ISSUED' },
      { client: 'indus', issued: -35, dueIn: 15, items: [['Fleet platform support retainer — monthly', 1, 250000]], status: 'PAID', paid: [[295000, -24]] },
      { client: 'orbit', issued: -10, dueIn: 30, items: [['AI support assistant — discovery & prototype (export of services)', 1, 900000]], status: 'PAID', paid: [[900000, -4]] },
      { client: 'zenith', project: 'zer', issued: -12, dueIn: 30, items: [['Milestone 2 — Catalogue & checkout (part 1)', 1, 480000], ['Additional UI/UX design hours', 40, 2200]], status: 'PARTIALLY_PAID', paid: [[200000, -3]] },
      { client: 'indus', issued: -5, dueIn: 15, items: [['Fleet platform support retainer — monthly', 1, 250000]], status: 'ISSUED' },
      { client: 'bright', project: 'blr', issued: 0, dueIn: 15, items: [['LMS revamp — advance (30%)', 1, 450000]], status: 'DRAFT' },
    ];
    for (const spec of [...invoiceSpecs].sort((a, b) => a.issued - b.issued)) await createInvoice(spec);
    await tx.companyProfile.update({ where: { tenantId }, data: { invoicePrefix: 'INV', invoiceNextNumber: invoiceSeq + 1 } });

    const expenseRows: [string, 'SALARIES' | 'CLOUD_INFRASTRUCTURE' | 'SOFTWARE_SUBSCRIPTIONS' | 'OFFICE_OPERATIONS' | 'TRAVEL' | 'MARKETING' | 'EQUIPMENT', number, number, string | null, 'APPROVED' | 'PAID' | 'SUBMITTED', string][] = [];
    for (let m = 5; m >= 0; m--) {
      const d = -m * 30 - 3;
      expenseRows.push(['Monthly payroll', 'SALARIES', 480000, d, null, m === 0 ? 'APPROVED' : 'PAID', 'Payroll']);
      expenseRows.push(['AWS — production & staging', 'CLOUD_INFRASTRUCTURE', 38000 + m * 1500, d + 1, 'zer', 'PAID', 'Amazon Web Services']);
      expenseRows.push(['Figma, GitHub, Slack, Google Workspace', 'SOFTWARE_SUBSCRIPTIONS', 27500, d + 2, null, 'PAID', 'Various SaaS']);
      expenseRows.push(['Office rent & utilities', 'OFFICE_OPERATIONS', 85000, d, null, 'PAID', 'Prestige Estates']);
    }
    expenseRows.push(['Device lab — Android test phones', 'EQUIPMENT', 64000, -40, 'lpa', 'PAID', 'Croma']);
    expenseRows.push(['Client workshop travel — Mumbai', 'TRAVEL', 23500, -80, 'zer', 'PAID', 'MakeMyTrip']);
    expenseRows.push(['LinkedIn campaign — Q4', 'MARKETING', 50000, -20, null, 'APPROVED', 'LinkedIn']);
    expenseRows.push(['Firebase & SMS gateway', 'CLOUD_INFRASTRUCTURE', 12800, -6, 'lpa', 'SUBMITTED', 'Google Cloud']);
    for (const [description, category, amount, d, pk, status, vendor] of expenseRows) {
      await tx.expense.create({
        data: {
          tenantId,
          category,
          description,
          vendor,
          amount: D(amount),
          taxAmount: category === 'SALARIES' ? D(0) : round2(D(amount).mul(18).div(118)),
          expenseDate: days(d),
          projectId: pk ? projects.get(pk) : null,
          paymentMethod: 'BANK_TRANSFER',
          status,
          isRecurring: ['SALARIES', 'SOFTWARE_SUBSCRIPTIONS', 'OFFICE_OPERATIONS'].includes(category),
          createdById: members.get('finance'),
          approvedById: status === 'SUBMITTED' ? null : members.get('owner'),
          approvedAt: status === 'SUBMITTED' ? null : days(d + 1),
        },
      });
    }

    await seedPhase3to5(tx, {
      tenantId,
      members,
      projects,
      clients,
      taskByKey,
      users,
      demoPasswordHash: hash,
      roles,
      seller,
    });

    await tx.notification.createMany({
      data: [
        { tenantId, recipientId: ownerMembership.id, type: 'welcome', title: 'Welcome to the Elqyra demo company', body: 'This company contains sample data so you can explore every module safely.', link: '/dashboard' },
        { tenantId, recipientId: ownerMembership.id, type: 'invoice.overdue', title: 'Invoice overdue — Lotus Health Clinics', body: 'The design sign-off invoice is past its due date.', link: '/finance/invoices' },
      ],
    });
    // One large transaction — allow up to 10 minutes on very small hosts (e.g. 0.1 CPU free tiers).
  }, { timeoutMs: 600_000 });

  return demoBanner(demoPassword, false);
}

function demoBanner(password: string, existed: boolean) {
  return [
    `  Demo company: "${DEMO_COMPANY}"${existed ? ' (already existed — unchanged)' : ' created'}`,
    `  Demo logins (password for all: ${password}):`,
    ...USERS.map((u) => `    • ${u.email.padEnd(32)} ${u.designation}`),
    `    • ${DEMO_CLIENT_EMAIL.padEnd(32)} Client portal user (Zenith Retail)`,
  ].join('\n');
}

export type { Tx };
