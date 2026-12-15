# 08 — Roadmap

Legend: ✅ delivered in the current MVP · 🟡 partially delivered (scope noted) · ⬜ remaining.

Delivered so far = **Phases 1–5** (with the remainders listed per phase) plus the foundations of P6
and P8 needed to run as a real SaaS (integration catalog, outgoing webhooks, Beta connectors for
GitHub, Jira and Razorpay, plans, trial, platform admin). Test status at the time of writing: 194 API
unit tests, 212 API e2e tests in 15 suites (incl. tenant isolation, RLS coverage, route-permission
coverage, portal isolation) and 48 web tests — all green.

"Beta" means implemented and tested but with documented limits (e.g. token-based auth instead of
OAuth); Beta connectors are labelled as such in the marketplace.

```mermaid
gantt
  title Elqyra Business Suite — phase plan (indicative)
  dateFormat YYYY-MM-DD
  axisFormat %b %Y
  section Foundation
  P1 Core foundation            :done,    p1, 2026-11-15, 20d
  P2 Business management        :done,    p2, 2026-11-25, 10d
  section Money
  P3 Financial                  :done,    p3, 2026-12-05, 3d
  P3 remainder                  :         p3r, 2027-01-04, 28d
  section Delivery & customers
  P4 Team & engineering         :done,    p4, 2026-12-05, 3d
  P5 Customer experience        :done,    p5, 2026-12-05, 3d
  P4 and P5 remainders          :         p45r, 2027-02-01, 42d
  section Platform
  P6 Integration marketplace    :active,  p6, 2026-12-21, 75d
  P7 Intelligence               :         p7, 2027-03-15, 60d
  P8 Commercial launch          :         p8, 2027-01-04, 90d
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
| GST invoices (intra-state CGST+SGST, inter-state IGST, export/no-tax), drafts, issue, cancel, per-tenant fiscal-year numbering (`INV/2026-27/0001`) | ✅ |
| Manual payment recording with balance/status updates; refund **recording** | ✅ |
| Expenses with approval / rejection (reason) / mark paid | ✅ |
| Finance KPIs on dashboard (invoiced, collected, outstanding, expenses — labelled separately) | ✅ |
| Quotations & proposals: GST line items, fiscal-year numbering (`QT/2026-27/0001`), versions via **revise**, validity & automatic expiry | ✅ |
| Send quotation by email with PDF + public approval link `/q/:token` (HMAC-derived token, only SHA-256 stored, revocable, expiring); accept/reject publicly, via the client portal, or recorded by staff | ✅ |
| Convert accepted quotation → draft invoice and/or project (exactly once) | ✅ |
| Server-side PDFs (pdfmake) for invoices and quotations; email invoice with PDF | ✅ |
| **Razorpay (Beta):** per-company API keys + webhook secret (encrypted), public pay links `/pay/:token`, hosted Checkout, Checkout signature verification + server-side confirmation, signed webhooks (`payment.captured`, `order.paid`, `payment.failed`), idempotent recording (unique gateway payment id — verify + webhook + refresh reconcile exactly once), reconciliation refresh, overpayment / paid-after-cancel flags for review | ✅ Beta |
| Overdue detection (hourly sweep + `invoice.overdue` event & notifications) | ✅ |
| Financial reports (monthly invoiced vs collected vs expenses, by category/client, project profitability, receivables ageing, CSV export) — management figures | ✅ |
| Credit notes, recurring invoices, reminder emails | ⬜ |
| Cashfree / Stripe gateways; gateway refunds via API | ⬜ |
| Formal P&L / GST returns (GSTR-1/3B) exports; e-invoicing (IRN) | ⬜ |
| Professional GST compliance review | ⬜ |

**Exit criteria:** an issued invoice can be paid online and is reconciled automatically exactly
once even when webhooks are duplicated ✅ (e2e-tested); PDFs match totals to the paisa ✅;
compliance review signed off ⬜; finance reports reconcile with invoice/payment/expense tables ✅.

**Status:** ✅ delivered (Razorpay in Beta); credit notes, recurring invoices, additional gateways,
gateway refunds, e-invoicing and the compliance review remain.

---

## Phase 4 — Team & engineering

**Scope:** time tracking, workload, GitHub, Jira, bugs, sprints, releases, deployment tracking.

| Deliverable | Status |
|---|---|
| Bug tracking fields (type BUG, severity, repro steps, environment) | ✅ |
| Time tracking: timer, manual entries, billable vs non-billable, task actual hours computed from entries | ✅ |
| Weekly timesheets: submit / approve / reject / reopen, approver notifications | ✅ |
| Time reports by project / member / task / client; amounts only when rates are visible; utilization (labelled as an indicator) | ✅ |
| Workload view (open assigned work vs weekly capacity) | ✅ |
| Sprints: planning (scope from backlog), start / complete with carry-over, burndown & burnup, velocity | ✅ |
| Releases: scope, progress, generated changelog, release action (`release.released`) | ✅ |
| **GitHub connector (Beta):** fine-grained personal access token; repository ↔ project links; signed webhooks (`X-Hub-Signature-256`, de-duplicated); commits / PRs linked to tasks by key; workflow runs shown as CI status. Elqyra never triggers deployments | ✅ Beta |
| **Jira Cloud connector (Beta):** site + email + API token; import projects & issues with de-duplication via `external_links`; incremental re-sync; 429 retry with `Retry-After` | ✅ Beta |
| **Ideas:** directors' discussion board: markdown ideas with images in groups, Word-style comment threads on selected passages (reply, resolve, reopen), discussion, notifications and director email alerts | ✅ |
| **Attachments:** screenshots and PDFs on tickets (paste, drop or upload), receipts on expenses, shared per-company file storage limit | ✅ |
| **Assets:** directors' equipment register with tags, holders, handovers and returns, warranty alerts, value, photos and invoices | ✅ |
| GitHub App / OAuth and Jira OAuth 2.0 (3LO) | ⬜ |
| Two-way Jira sync; GitLab / Bitbucket | ⬜ |
| Deployment tracking (records only) | ⬜ |
| Configurable per-project workflows (replacing fixed enum) — see ADR 0006 | ⬜ |
| Attendance & leave | ⬜ |

**Exit criteria:** teams can run a two-week sprint end-to-end ✅; time logged rolls up to project
cost and billable value ✅; GitHub PRs referencing `SPL-42` appear on the task ✅; Jira import is
idempotent ✅.

**Status:** ✅ delivered (GitHub & Jira in Beta); OAuth-based connectors, two-way sync, GitLab /
Bitbucket, configurable workflows, deployments, attendance & leave remain.

---

## Phase 5 — Customer experience

**Scope:** client portal, approvals, progress, support, client notifications.

| Deliverable | Status |
|---|---|
| Client portal for users with the `client` role, linked to one client via `client_portal_access`; invite from the client page or *Settings → Client Portal* | ✅ |
| Strict scoping: only client-visible projects/tasks, non-internal comments, own invoices, payments and quotations (tenant + client scope; everything else 404) | ✅ |
| Project progress & milestones for clients | ✅ |
| Quotation approvals in the portal; "Pay now" via pay link (Razorpay, Beta) | ✅ |
| Support requests → `SUPPORT` tasks; two-way client-visible comments | ✅ |
| Client-safe in-app notifications; staff-only notifications never addressed to client users | ✅ |
| Client users don't consume paid seats and are excluded from the employee directory | ✅ |
| Documents: directors' library with folders, versions and links (files in Postgres) | ✅ |
| Sharing documents in the portal; object storage with signed URLs for large files | ⬜ |
| Client feedback / CSAT | ⬜ |
| Email notifications to clients for portal events | ⬜ (quotation/invoice emails exist) |

**Exit criteria:** a client contact can log in, see only their projects, approve a quotation, pay
an invoice and raise a ticket ✅; isolation tests extended to portal users ✅.

**Status:** ✅ delivered; document sharing in the portal and client feedback remain.

---

## Phase 6 — Integration marketplace

**Scope:** catalog, OAuth framework, credential management, connectors, webhook framework, sync
engine.

| Deliverable | Status |
|---|---|
| Marketplace catalog with honest availability (`available` / `beta` / `coming_soon`) | ✅ |
| Outgoing webhooks (signed, retried, delivery log, secret rotation) | ✅ |
| Connection storage with encrypted credentials; `ConnectorRegistry` (only non-`coming_soon` providers can register) | ✅ |
| Inbound webhook handling: per-provider signature verification, de-duplication (`inbound_webhook_events`), rejected-signature rate limiting | 🟡 (Razorpay, GitHub) |
| Duplicate-free entity mapping (`external_links`) and shared HTTP client (timeouts, 429 + `Retry-After`) | 🟡 |
| OAuth 2.0 framework (PKCE, state binding, refresh, revoke) | ⬜ |
| Generic sync engine (cursors, scheduling, conflict resolution, sync runs) | ⬜ |
| Connectors: GitHub, Jira, Razorpay | 🟡 Beta |
| Connectors: Slack, Google Calendar/Drive, Zapier, … | ⬜ |
| Public API keys & API management | ⬜ |

**Exit criteria:** at least 3 connectors `available` with health checks; disconnect revokes tokens
at the provider; credentials rotate without downtime.

**Status:** 🟡 3 Beta connectors and the inbound-webhook building blocks; OAuth and the generic sync
engine remain.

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
| SaaS billing (Razorpay subscriptions / Stripe), invoices for Elqyra itself (`saas_invoices`) | ⬜ |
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
| **S1 — Production hardening** | Make Phases 1–5 production-shaped | Paid-tier deployment with backups/PITR and restore drill; error monitoring + alerting; SMTP domain (SPF/DKIM/DMARC); axe accessibility pass on new screens (sprints, time, quotations, portal); load test public pay/quote links; Razorpay live-mode checklist with a pilot customer |
| **S2 — Finance completeness (P3 remainder)** | Close the invoicing gaps | Credit notes; recurring invoices; payment reminder emails; gateway refunds via Razorpay API (with `payment.refunded` reconciliation); `Idempotency-Key` on manual payments; kick off professional GST compliance review |
| **S3 — OAuth connectors (P6)** | Remove token-based Beta limits | OAuth 2.0 framework (PKCE, state bound to tenant+user, refresh under lock, revoke); GitHub App installation flow; Jira OAuth 2.0 (3LO) with dynamic webhooks; health checks surfaced in Connected Apps |
| **S4 — Portal & team remainders (P4/P5)** | Round out delivery & client experience | Document sharing in projects and the portal (object storage, signed URLs); client feedback/CSAT; client email notifications for portal events; attendance & leave groundwork; @mentions in comments |
