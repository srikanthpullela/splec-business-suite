# 08 — Roadmap

Legend: ✅ delivered in the current MVP · 🟡 partially delivered (scope noted) · ⬜ remaining.

The MVP being built now = **Phase 1 + core of Phase 2 + a thin slice of Phase 3** (plus foundations
of P6 and P8 needed to run as a real SaaS: integration catalog, outgoing webhooks, plans, trial,
platform admin).

```mermaid
gantt
  title Splec Business Suite — phase plan (indicative)
  dateFormat YYYY-MM-DD
  axisFormat %b %Y
  section Foundation
  P1 Core foundation            :done,    p1, 2026-11-15, 30d
  P2 Business management        :active,  p2, 2026-12-01, 45d
  section Money
  P3 Financial                  :         p3, 2027-01-10, 45d
  section Delivery & customers
  P4 Team & engineering         :         p4, 2027-02-20, 60d
  P5 Customer experience        :         p5, 2027-04-20, 45d
  section Platform
  P6 Integration marketplace    :         p6, 2027-06-01, 60d
  P7 Intelligence               :         p7, 2027-08-01, 60d
  P8 Commercial launch          :         p8, 2027-09-15, 45d
```

Dates are planning estimates, not commitments. P8 items that are prerequisites for paid
customers (SaaS billing, monitoring, backups) may be pulled forward.

---

## Phase 1 — Core foundation

**Scope:** project setup, authentication, multi-tenancy, company registration, employee
management, RBAC, dashboard.

| Deliverable | Status |
|---|---|
| Monorepo (npm workspaces), TypeScript, shared package, lint/format, local embedded Postgres | ✅ |
| Prisma schema for all MVP modules + migrations | ✅ |
| PostgreSQL RLS on every tenant table (FORCE), non-bypass app role | ✅ |
| Tenant context guard (token + active membership re-validation), `Db.tenant` transactions | ✅ |
| Register company + owner, login, refresh rotation, logout, CSRF header | ✅ |
| Email verification, password reset (single-use hashed tokens), change password | ✅ |
| TOTP MFA (encrypted secret), lockout, login monitoring | ✅ |
| Company switcher, create additional company | ✅ |
| Company profile & settings (GST, locale, invoice numbering) | ✅ |
| Departments, employees (invite via link/email, profile, deactivate/reactivate) | ✅ |
| Branches management UI (Company Settings → Branches) | ✅ |
| RBAC: permission catalog, 8 system roles, custom roles, permission matrix UI, owner protections | ✅ |
| Dashboard with real aggregated KPIs, charts and customizable widgets | ✅ |
| Audit log + viewer | ✅ |
| In-app notifications, transactional outbox + dispatcher | ✅ |
| Global search (⌘K) | ✅ |
| SSO (Google/Microsoft), active-sessions management | ⬜ (P8) |

**Exit criteria:** two-tenant isolation e2e suite green; RLS-coverage test green; OWASP ASVS L1
auth controls checked; a new company can register, invite a colleague, assign a role and see a
dashboard with live numbers; deploys to the free-tier target.

**Status:** ✅ complete for the MVP (branches are managed under Company Settings; SSO and active-session management deferred to Phase 8). Verified by 109 API e2e tests incl. tenant-isolation, RLS-coverage and offboarding suites.

---

## Phase 2 — Business management

**Scope:** CRM, leads, clients, projects, tasks, milestones, Kanban, backlogs.

| Deliverable | Status |
|---|---|
| Pipeline with default stages, leads Kanban (drag & drop), lead list | ✅ |
| Lead activities timeline, follow-ups | ✅ |
| Lead → client conversion | ✅ |
| Clients & contacts (full CRUD, single primary contact, GSTIN-derived state) | ✅ |
| Custom pipeline stages (rename, recolour, reorder, add, delete with invariants) | ✅ |
| Projects: status, priority, dates, budget, billing type, health indicators, members, milestones | ✅ |
| Tasks: Kanban + list, types (incl. bugs with severity/repro), priorities, comments, activity, task keys | ✅ |
| Backlog view (ranked BACKLOG/TODO items, story points, quick moves) | ✅ |
| Subtasks / epics UI, dependencies UI (task drawer) | ✅ |
| @mentions in comments with notifications | ⬜ |
| CSV import of leads/clients | ⬜ |

**Exit criteria:** a lead can flow to a client, a project and tasks without re-typing data;
project health reflects real task/milestone data; board drag-and-drop is keyboard accessible;
visibility rules (`view_all` vs `view_assigned`) covered by e2e tests.

**Status:** ✅ core delivered; @mentions and CSV imports remaining.

---

## Phase 3 — Financial

**Scope:** quotations, invoices, PDF, payment gateways, payment records, expenses, financial
dashboard.

| Deliverable | Status |
|---|---|
| GST invoices (intra-state CGST+SGST, inter-state IGST, export/no-tax), drafts, issue, cancel, per-tenant numbering | ✅ |
| Manual payment recording with balance/status updates | ✅ |
| Expenses with approval | ✅ |
| Finance KPIs on dashboard (invoiced, collected, outstanding, expenses — labelled separately) | ✅ |
| Quotations & proposals, convert to invoice | ⬜ |
| Invoice PDF + email to client | ⬜ |
| Payment gateways (Razorpay first, then Cashfree/Stripe) with signed webhooks & idempotency | ⬜ |
| Overdue detection (hourly sweep + `invoice.overdue` event & notifications), refunds | ✅ |
| Credit notes, recurring invoices, reminder emails | ⬜ |
| Financial reports (monthly invoiced vs collected vs expenses, by category/client, project profitability, receivables ageing, CSV export) — management figures | ✅ |
| Formal P&L / GST returns (GSTR-1/3B) exports | ⬜ |
| Professional GST compliance review; e-invoicing (IRN) assessment | ⬜ |

**Exit criteria:** an issued invoice can be paid online and is reconciled automatically exactly
once even when webhooks are duplicated; PDFs match totals to the paisa; compliance review signed
off; finance reports reconcile with invoice/payment/expense tables.

**Status:** 🟡 thin slice (invoices, manual payments, expenses) delivered.

---

## Phase 4 — Team & engineering

**Scope:** time tracking, workload, GitHub, Jira, bugs, sprints, releases, deployment tracking.

| Deliverable | Status |
|---|---|
| Bug tracking fields (type BUG, severity, repro steps, environment) | ✅ |
| Time tracking (timer + manual), timesheets with approval | ⬜ |
| Workload / capacity view (weekly capacity vs assigned estimates) | ⬜ |
| Sprints (planning, active board, burndown) | ⬜ (table exists) |
| Configurable per-project workflows (replacing fixed enum) — see ADR 0006 | ⬜ |
| Releases & deployment tracking | ⬜ |
| GitHub App connector (commit/PR ↔ task by key) | ⬜ |
| Jira connector (OAuth 3LO import + webhook sync) | ⬜ |
| Attendance & leave | ⬜ |

**Exit criteria:** teams can run a two-week sprint end-to-end; time logged rolls up to project cost
and billable value; GitHub PRs referencing `SPL-42` appear on the task; Jira import is idempotent.

**Status:** ⬜ not started (data model groundwork only).

---

## Phase 5 — Customer experience

**Scope:** client portal, approvals, progress, support, client notifications.

| Deliverable | Status |
|---|---|
| Client portal (separate login, `portal.access`, client-scoped) | ⬜ |
| Project progress & milestone view for clients (`client_portal_visible`) | ⬜ |
| Approvals (deliverables, quotations) | ⬜ |
| Support tickets from clients (task type SUPPORT) | ⬜ |
| Client notifications (email) | ⬜ |
| Documents & file sharing (object storage, signed URLs) | ⬜ |

**Exit criteria:** a client contact can log in, see only their projects, approve a milestone, pay
an invoice and raise a ticket; isolation tests extended to portal users.

**Status:** ⬜

---

## Phase 6 — Integration marketplace

**Scope:** catalog, OAuth framework, credential management, connectors, webhook framework, sync
engine.

| Deliverable | Status |
|---|---|
| Marketplace catalog with honest availability | ✅ |
| Outgoing webhooks (signed, retried, delivery log) | ✅ |
| Connection storage with encrypted credentials | ✅ (table + crypto) |
| OAuth 2.0 framework (PKCE, state binding, refresh, revoke) | ⬜ |
| Inbound webhook framework (signature verification, replay protection) | ⬜ |
| Sync engine (cursor-based, backoff, conflict resolution, `integration_entity_links`) | ⬜ |
| Connectors: Slack, Jira, GitHub, Google Calendar/Drive, Razorpay (with P3), Zapier | ⬜ |
| Public API keys & API management | ⬜ |

**Exit criteria:** at least 3 connectors `available` with health checks; disconnect revokes tokens
at the provider; credentials rotate without downtime.

**Status:** 🟡 foundations only.

---

## Phase 7 — Intelligence

**Scope:** analytics, AI assistant, automated workflows, risk detection, insights.

| Deliverable | Status |
|---|---|
| Analytics & reports module (saved reports, exports) | ⬜ |
| AI assistant (permission-aware tools, citations, human confirmation) | ⬜ |
| Automation rules (event → conditions → actions) on the outbox | ⬜ |
| Risk detection (project slippage, overdue receivables, overloaded people) | ⬜ |
| Insights digest (weekly email) | ⬜ |

**Exit criteria:** assistant answers cite sources and periods; red-team tests show no cross-tenant
or cross-permission leakage; automations are idempotent and auditable.

**Status:** ⬜

---

## Phase 8 — Commercial launch

**Scope:** subscriptions, pricing, usage metering, onboarding, platform admin, production
deployment, monitoring, docs.

| Deliverable | Status |
|---|---|
| Plans (Free, Starter, Professional, Business, Enterprise) & 14-day Professional trial | ✅ |
| Subscription page, plan change recorded | ✅ |
| Platform admin: tenants (status), plans | ✅ |
| SaaS billing (Razorpay subscriptions / Stripe), invoices for Splec itself (`saas_invoices`) | ⬜ |
| Usage metering & limit enforcement for all limits | 🟡 (employees/projects) |
| Onboarding checklist & sample data | 🟡 |
| Data export, account deletion | ⬜ |
| Production deployment (paid tier), backups/PITR, monitoring, alerting, status page | ⬜ (free-tier demo ✅) |
| Public docs, terms, privacy policy, DPA | ⬜ |
| External penetration test | ⬜ |

**Exit criteria:** paying customers can self-serve signup → trial → paid plan; restore drill
passed; on-call and incident runbook in place; pre-launch security checklist
([11-security.md](11-security.md#7-pre-launch-security-checklist)) complete.

---

## Next 4 sprints (2 weeks each)

| Sprint | Goal | Key items |
|---|---|---|
| **S1 — Harden the MVP** | Make the demo production-shaped | Finish e2e isolation & RLS-coverage suites in CI; error/empty states across screens; onboarding checklist; seed demo data for Splec Developers; deploy to Render + Neon; smoke tests; axe accessibility pass |
| **S2 — Complete Phase 2** | Daily-driver for delivery teams | @mentions + notifications; CSV import for leads/clients; saved filters; sprint planning groundwork |
| **S3 — Phase 3 part 1** | Get paid faster | Quotations (create, send, accept, convert to invoice); invoice PDF (server-rendered, tenant-branded); email invoice; overdue job + `invoice.overdue` event + reminders; receivables ageing report |
| **S4 — Phase 3 part 2** | Online payments | Razorpay connector: per-tenant credentials, payment links/orders, signed webhook endpoint, idempotent reconciliation, receipts, refunds; `Idempotency-Key` support; GST compliance review kickoff |
