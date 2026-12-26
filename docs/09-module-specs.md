# 09 — Module Specifications

Every module uses the same template:

> **Status** · **Purpose** · **Frontend screens** · **Backend services** · **Database tables** ·
> **API endpoints** · **Permissions** · **Dependencies** · **External integrations** · **Tests**

Status values: **MVP** (implemented now), **MVP (partial)**, **Beta** (implemented with documented limits), **Planned (Pn)**. Endpoint paths are
relative to `/api/v1`; full catalog in [07-api-design.md](07-api-design.md).

## Module map

| # | Module | Status |
|---|---|---|
| 1 | Auth & Tenancy | MVP |
| 2 | Company | MVP |
| 3 | Employees & Teams | MVP (partial) |
| 4 | Roles & Permissions | MVP |
| 5 | Dashboard | MVP |
| 6 | CRM / Leads | MVP |
| 7 | Clients | MVP |
| 8 | Projects | MVP |
| 9 | Tasks / Tickets / Agile | MVP — incl. sprints & releases; configurable workflows P4 remainder |
| 10 | Time Tracking | MVP |
| 11 | Quotations & Proposals | MVP |
| 12 | Invoices | MVP — credit notes/recurring planned |
| 13 | Payments & Gateways | MVP (manual) + Razorpay **Beta** |
| 14 | Finance & Expenses | MVP |
| 15 | Documents | MVP (directors' library; sharing with clients planned) |
| 16 | Software Dev Integrations | **Beta** (GitHub, Jira) |
| 17 | Integrations Marketplace | MVP + Beta connectors — OAuth/sync engine P6 |
| 18 | Client Portal | MVP |
| 19 | Reports & Analytics | Planned (P7) |
| 20 | AI Assistant | Planned (P7) |
| 21 | Notifications & Automation | MVP (in-app) — automation P7 |
| 22 | SaaS Subscription & Billing | MVP (partial) — billing P8 |
| 23 | Platform Admin | MVP |
| 24 | Audit & Security | MVP |
| 25 | Ideas | MVP |
| 26 | Assets | MVP |

---

## 1. Auth & Tenancy

- **Status:** MVP (SSO, session management UI: Planned P8)
- **Purpose:** Global user identities, secure sign-in, tenant selection and per-request tenant context.
- **Frontend screens:** Login (+ MFA step), Register wizard, Forgot/Reset password, Verify email,
  Accept invitation, Profile & security (change password, MFA setup with QR), Company switcher.
- **Backend services:** `AuthService` (register, login, MFA login), `TokenService` (JWT sign/verify,
  refresh rotation, family revocation), `PasswordService` (Argon2id), `MfaService` (otplib, AES-GCM
  secret), `LockoutService` (`login_attempts`, `failed_login_count`, `locked_until`),
  `TenantContextGuard`, `Db.tenant`/`Db.system`.
- **Database tables:** `users`, `user_sessions`, `auth_tokens`, `login_attempts`, `tenants`,
  `memberships`, `roles` (read), `company_profiles`, `subscriptions` (created on register).
- **API endpoints:** `/auth/register|login|mfa/login|refresh|logout|me|switch-tenant|forgot-password|reset-password|verify-email|resend-verification|change-password|mfa/setup|mfa/enable|mfa/disable`, `POST /companies`.
- **Permissions:** Public / authenticated; no permission keys.
- **Dependencies:** core `config`, `db`, `mail`, `audit`, `events`; `@splec/shared` auth schemas, `SYSTEM_ROLE_TEMPLATES`, `DEFAULT_PIPELINE_STAGES`, `TRIAL_DAYS`.
- **External integrations:** SMTP (optional). Planned: Google / Microsoft SSO (OIDC).
- **Tests:** unit — token rotation & reuse detection, lockout thresholds, password policy; e2e —
  register→login→refresh→logout, CSRF header required, MFA flow, reset revokes sessions, switch
  tenant requires active membership, tampered/expired tokens rejected, enumeration-safe responses.

## 2. Company

- **Status:** MVP (branches UI Planned P2 remainder)
- **Purpose:** Company profile, legal/tax identity (GSTIN, PAN, state code), locale, fiscal year,
  invoice numbering, branding.
- **Frontend screens:** Company Settings (Profile, Tax & legal, Locale, Invoicing, Departments tabs).
- **Backend services:** `CompanyService` (profile get/update; validates GSTIN format and that the
  GSTIN state prefix matches `state_code`), `CompaniesService` (create additional company).
- **Database tables:** `tenants`, `company_profiles`, `branches`.
- **API endpoints:** `GET/PATCH /company/profile`, `POST /companies`.
- **Permissions:** `company.view`, `company.manage`, `departments.manage` (branches).
- **Dependencies:** Auth & Tenancy; Finance reads invoice prefix/number and seller state.
- **External integrations:** none (logo upload via Documents storage — Planned).
- **Tests:** e2e — profile update audited; invalid GSTIN rejected; `invoice_next_number` cannot be
  lowered below an issued number; non-manager gets 403.

## 3. Employees & Teams

- **Status:** MVP (directory, invitations, profiles, departments, deactivate). Attendance & leave:
  Planned (P4). Teams/groups beyond departments: Planned (P4).
- **Purpose:** People directory and employment data for each company.
- **Frontend screens:** Employees list, Employee profile, Invite dialog, Pending invitations,
  Departments.
- **Backend services:** `EmployeesService`, `InvitationsService` (hashed single-use tokens,
  7-day expiry, resend rotates token, accept creates/links user + membership + employee profile),
  `DepartmentsService`, plan-limit check on invite (employees).
- **Database tables:** `memberships`, `employee_profiles`, `invitations`, `departments`, `branches`;
  Planned `attendance`, `leave_requests`.
- **API endpoints:** `/employees`, `/employees/:membershipId`, `/employees/:membershipId/deactivate|reactivate`, `/invitations`, `/invitations/:id/revoke|resend`, `/invitations/token/:token[/accept]`, `/departments[/:id]`.
- **Permissions:** `employees.view|invite|update|deactivate|export`, `departments.manage`.
- **Dependencies:** Auth (accept flow), Roles (role assignment), Mail, Subscription (limits).
- **External integrations:** Planned: Google Workspace / Microsoft 365 directory sync.
- **Tests:** e2e — invite → accept (new and existing user); expired/revoked token rejected; accepted
  token cannot be reused; deactivated member's token rejected on next request; last owner cannot be
  deactivated; rates hidden without `employees.update`.

## 4. Roles & Permissions

- **Status:** MVP
- **Purpose:** RBAC with system and custom roles (see [05-roles-permissions.md](05-roles-permissions.md)).
- **Frontend screens:** Roles & Permissions matrix.
- **Backend services:** `RolesService` (CRUD; validates keys with `isPermissionKey`; prevents
  privilege escalation; owner role immutable), `PermissionsGuard`, `ProjectVisibilityService`.
- **Database tables:** `roles`, `memberships.role_id`.
- **API endpoints:** `GET/POST /roles`, `GET /roles/permissions`, `PATCH/DELETE /roles/:id`.
- **Permissions:** `roles.view`, `roles.manage`.
- **Dependencies:** `@splec/shared` permissions & roles.
- **External integrations:** none.
- **Tests:** unit — guard any-of semantics; e2e — every route declares a permission (metadata scan
  test), custom role restricts access immediately, cannot grant permissions you lack, cannot delete
  in-use role.

## 5. Dashboard

- **Status:** MVP
- **Purpose:** Real-time KPIs and charts aggregated from live records, customizable per user.
- **Frontend screens:** Dashboard with widget grid & customize mode; My businesses lists active
  memberships and opens each permitted dashboard. Platform admins can list all business accounts,
  but opening a dashboard still requires an active membership and that company's dashboard permission.
- **Backend services:** `DashboardService` (aggregate SQL per module inside tenant tx; only for
  modules the user may see; each KPI returns `{value, period, currency?, label}`), layout get/put.
- **Database tables:** reads leads, pipeline_stages, projects, tasks, milestones, invoices,
  payments, expenses; writes `memberships.dashboard_layout`.
- **API endpoints:** `GET /dashboard/summary`, `GET/PUT /dashboard/layout`.
- **Permissions:** `dashboard.view` + module view permissions per widget (`finance.reports` or
  `invoices.view` for finance widgets).
- **Dependencies:** CRM, Projects, Tasks, Finance (read-only).
- **External integrations:** Optional WHERE aggregate snapshot, visible with `dashboard.view` and
  `integrations.view`; setup requires `integrations.manage`. A separately configured owner-only
  people list displays linked sign-in methods, last sign-in, and recently active or unknown activity.
  See [WHERE setup](10-integrations-framework.md#where-aggregate-snapshot-beta).
- **Tests:** e2e — KPIs match seeded data; employee without finance permission receives no finance
  KPIs; invoiced vs collected vs expenses computed separately; numbers never include other tenants.

## 6. CRM / Leads

- **Status:** MVP (custom stages, website capture, imports: Planned P2/P6)
- **Purpose:** Sales pipeline from first contact to won client.
- **Frontend screens:** Pipeline Kanban, Leads list, Lead drawer with activity timeline, Convert dialog.
- **Backend services:** `PipelineService` (seed default stages), `LeadsService` (CRUD, move with
  fractional `position`, won/lost timestamps, lost reason), `CrmActivitiesService`,
  `LeadConversionService` (transaction: client + primary contact + lead WON + links + events).
- **Database tables:** `pipeline_stages`, `leads`, `crm_activities`, `clients`, `client_contacts`.
- **API endpoints:** `/pipeline/stages`, `/leads[/:id]`, `/leads/:id/move|convert|activities`.
- **Permissions:** `leads.view|create|update|delete|export`, `clients.create` (convert).
- **Dependencies:** Clients; Notifications (assignment, follow-ups); Events.
- **External integrations:** Planned: website form capture, Gmail logging, HubSpot/Zoho CRM sync.
- **Tests:** e2e — move persists order and logs STAGE_CHANGE; convert is idempotent (second call →
  409, `clients.converted_from_lead_id` unique); assignee from another tenant rejected.

## 7. Clients

- **Status:** MVP
- **Purpose:** Customer accounts and contacts; anchor for projects, invoices and payments.
- **Frontend screens:** Clients list, Client detail (Overview, Contacts, Projects, Invoices, Activity).
- **Backend services:** `ClientsService` (soft delete; blocked when issued invoices exist),
  `ClientContactsService` (single primary contact).
- **Database tables:** `clients`, `client_contacts`, `crm_activities`.
- **API endpoints:** `/clients[/:id]`, `/clients/:id/contacts`.
- **Permissions:** `clients.view|create|update|delete|export`.
- **Dependencies:** CRM (conversion), Finance (billing data: GSTIN, state code → tax mode).
- **External integrations:** Planned: CRM sync, accounting (Zoho Books) customer sync.
- **Tests:** e2e — GSTIN validation; delete rules; outstanding balance per client correct.

## 8. Projects

- **Status:** MVP
- **Purpose:** Delivery containers with status, health, members, milestones and financial context.
- **Frontend screens:** Projects list, Project detail tabs (Overview/health, Tasks, Milestones,
  Members, Finance, Activity), Create/Edit project sheet.
- **Backend services:** `ProjectsService` (visibility scoping, unique code per tenant, manager
  defaults), `ProjectMembersService`, `MilestonesService`, `ProjectHealthService` (schedule variance,
  overdue tasks %, missed milestones, budget vs expenses → green/amber/red with reasons).
- **Database tables:** `projects`, `project_members`, `milestones`; reads `tasks`, `expenses`,
  `invoices`.
- **API endpoints:** `/projects[/:id]`, `/projects/:id/health|members|milestones`, `/milestones/:id`.
- **Permissions:** `projects.view_all|view_assigned|create|update|delete|export`, `milestones.manage`.
- **Dependencies:** Clients, Employees, Tasks, Finance; Subscription (projects limit).
- **External integrations:** Planned: Google Calendar (milestones), Jira/Trello/Asana import.
- **Tests:** e2e — `view_assigned` sees only managed/member projects; PM can edit only managed
  projects; health computation fixtures; `milestone.completed` event emitted.

## 9. Tasks / Tickets / Agile

- **Status:** MVP — tasks (board, list, types incl. bugs, priorities, comments incl. edit/delete,
  activity, dependencies, keys, screenshots and files), backlog, tickets (`SUPPORT` tasks, incl. those
  raised from the client portal), **sprints** and **releases**. Configurable workflows: Planned (P4 remainder).
- **Purpose:** Jira-style work tracking with human-readable keys (`<PROJECT CODE>-<number>`) and
  Scrum planning.
- **Frontend screens:** Task board (7 status columns, the default view), Task list, Task drawer (incl. *Client
  visible* toggle, Development panel and *Attachments*: paste, drop or upload screenshots and PDFs, with an
  image viewer; the new-ticket dialog takes them too), Backlog, Tickets, Sprints list, Sprint detail (scope,
  board, burndown/burnup, completion dialog with carry-over), Releases list, Release detail
  (scope, progress, changelog, *Release* action), project velocity chart.
- **Backend services:** `TasksService` (number allocation from `projects.task_sequence`;
  `completed_at` on DONE; activity entries), comments/activity services; `SprintsService`
  (scope from backlog, one active sprint per project, start snapshots `committed_points`, complete
  moves open tasks to the backlog or the next sprint, burndown/burnup series, velocity);
  `ReleasesService` (scope, candidates, progress, generated changelog grouped by task type,
  release action — only when every task is done unless forced, then the version is locked);
  `AttachmentsService` (files on tickets, shared with expenses; see [07-api-design.md §2.11b](07-api-design.md#211b-attachments)). Reads follow project/task visibility; writes need `sprints.manage` /
  `releases.manage` on a visible project.
- **Database tables:** `tasks` (+ `sprint_id`, `release_id`, `client_visible`), `task_comments`,
  `task_activities`, `task_dependencies`, `sprints` (+ `started_at`, `completed_at`,
  `committed_points`), `releases`, `attachments` (bytes in Postgres).
- **API endpoints:** `/tasks[/:id]`, `/tasks/board`, `/tasks/:id/move|comments|activity|dependencies`,
  `/comments/:id`, `/sprints[/:id]`, `/sprints/backlog`, `/sprints/:id/tasks|start|complete|burndown`,
  `/projects/:id/velocity`, `/releases[/:id]`, `/releases/:id/candidates|tasks|release`,
  `/attachments[/:id]`.
- **Permissions:** `tasks.view_all|view_assigned|create|update|delete|comment`, `sprints.manage`,
  `releases.manage`.
- **Events:** `task.*`, `sprint.started`, `sprint.completed`, `release.released`.
- **Dependencies:** Projects (visibility), Employees (assignees), Notifications, Events, Client Portal
  (client-visible tasks), Software Dev Integrations (links).
- **External integrations:** GitHub (Beta) commit/PR/CI links, Jira (Beta) import; Planned:
  GitLab/Bitbucket, Sentry → bug.
- **Tests:** unit — `task-keys.spec`, `agile-math.spec` (burndown/velocity), `changelog.spec`; e2e —
  `delivery.e2e-spec` (numbers, moves, visibility, dependencies) and `agile.e2e-spec` (sprint
  lifecycle & carry-over, burndown, velocity, releases, permissions), `attachments.e2e-spec` (file types,
  visibility, pending uploads, delete rights, storage cap).

## 10. Time Tracking

- **Status:** MVP
- **Purpose:** Capture effort for costing, billing (T&M) and capacity planning.
- **Frontend screens:** Timer widget (topbar), Time Tracking page with tabs: entries, weekly
  timesheet grid (submit), approvals, reports.
- **Backend services:** `TimeEntriesService` (manual entries, one running timer per user, billable
  flag, edits locked once the week is submitted/approved, task `actual_hours` recomputed from
  entries), `TimesheetsService` (week grid in company timezone, submit / approve / reject with
  reason / reopen, approver notifications), `TimeReportsService` (totals by project / member /
  task / client; billable vs non-billable; amounts and costs only when the caller may see rates;
  utilization shown as an indicator against weekly capacity, not a performance score);
  `time-access` rules (see [05-roles-permissions.md](05-roles-permissions.md#time-tracking-rules)).
- **Database tables:** `time_entries`, `timesheets`; reads `employee_profiles` (rates, capacity).
- **API endpoints:** `/time/entries[/:id]`, `/time/timer`, `/time/timer/start|stop`,
  `/time/timesheets/:weekStart`, `/time/timesheets/:weekStart/submit`, `/time/approvals`,
  `/time/timesheets/:id/approve|reject|reopen`, `/time/reports`.
- **Permissions:** `time.track`, `time.view_all`, `time.approve`.
- **Events:** `timesheet.submitted`, `timesheet.approved`, `timesheet.rejected`.
- **Dependencies:** Tasks, Projects, Employees; Invoices (T&M billing input).
- **External integrations:** Planned: calendar import.
- **Rules worth knowing:** one running timer per user (starting another switches); forgotten
  timers are capped at 16 h with a warning; max 24 h logged per day; a submitted week is locked
  (members may withdraw a submitted week; approvers may reopen an approved one); no self-approval.
- **Tests:** unit — `time.utils.spec` (week boundaries, durations); e2e — `time.e2e-spec` (timer
  switching & caps, manual entry validation, task actual hours sync, week grid in company timezone,
  approval scope & self-approval ban, reject/resubmit/reopen, reports with/without rate access,
  own-vs-all visibility, tenant isolation).

## 11. Quotations & Proposals

- **Status:** MVP
- **Purpose:** Send priced, GST-ready proposals and convert accepted ones into invoices/projects
  without re-entering anything.
- **Frontend screens:** Proposals (CRM) / Quotations (Finance) list with stats, Quotation editor
  (same line-item/GST engine as invoices; payment terms, delivery timeline, introduction),
  Quotation detail (send, copy/revoke link, record decision, revise, convert, PDF), public
  quotation page `/q/:token` (view, PDF, accept/decline), portal quotation pages.
- **Backend services:** `QuotationsService` — numbering `{quote_prefix}/{FY}/{seq}` (e.g.
  `QT/2026-27/0001`) from `company_profiles.quote_next_number`; validity and automatic `EXPIRED`;
  versions via **revise** (`previous_version_id`; earlier links revoked); send (email with PDF +
  link); decisions via public link, client portal or staff (`mark`); convert → draft invoice
  (once, `converted_invoice_id` unique) and/or project. `QuoteShareLinks` — 256-bit tokens derived
  as HMAC(server key, link id) so the same link can be shown again, but only SHA-256(token) is
  stored; revocable, expiring, view counts. `PdfService` (pdfmake) for PDFs.
- **Database tables:** `quotations`, `quotation_items`, `share_links`; `company_profiles.quote_*`.
- **API endpoints:** `/quotations[/:id]`, `/quotations/stats|next-number`,
  `/quotations/:id/pdf|send|share-link|mark|revise|convert-to-invoice|convert-to-project`,
  `/public/quotes/:token[/pdf|/respond]`, `/portal/quotations[/:id][/pdf|/respond]`.
- **Permissions:** `quotations.view|create|update|delete|send` (+ `invoices.create` /
  `projects.create` for conversion); public endpoints use the share token; portal uses
  `portal.access`.
- **Events:** `quotation.created|sent|accepted|rejected|converted`.
- **Dependencies:** CRM, Clients, Invoices (tax engine), Projects, Mail, Client Portal.
- **External integrations:** e-signature (Planned, later).
- **Tests:** unit — `quotes.utils.spec`, `pdf-document.spec`, `amount-in-words.spec`; e2e —
  `quotes.e2e-spec` (numbering, totals parity with invoices, send/link lifecycle, revoke/expiry,
  public & portal responses, revise, convert exactly once, cross-tenant isolation).

## 12. Invoices

- **Status:** MVP (GST drafts, issue, cancel, fiscal-year numbering, PDF, email with PDF, overdue
  sweep). Credit notes, recurring invoices, e-invoicing: Planned (P3 remainder).
- **Purpose:** GST-compliant invoicing (see [ADR 0008](adr/0008-money-and-gst.md)).
- **Frontend screens:** Invoices list with summary strip, Invoice editor/viewer (Download PDF,
  Email, Create pay link), Record payment dialog.
- **Backend services:** `InvoicesService` (draft CRUD with `DRAFT-…` provisional numbers;
  server-side decimal totals; issue increments `company_profiles.invoice_next_number` atomically
  and formats `{invoice_prefix}/{FY}/{seq}` e.g. `INV/2026-27/0001`; seller/buyer snapshots;
  cancel emits `invoice.cancelled`), GST calculator (pure), overdue sweep (`invoice.overdue`),
  `InvoiceDocumentsService` (PDF + email).
- **Database tables:** `invoices`, `invoice_items`, `company_profiles` (numbering); Planned
  `credit_notes`, `recurring_invoice_schedules`.
- **API endpoints:** `/invoices[/:id]`, `/invoices/stats|next-number`,
  `/invoices/:id/issue|cancel|pdf|email|pay-link`, `DELETE /invoices/:id/pay-links`.
- **Permissions:** `invoices.view|create|update|delete|issue|export`.
- **Dependencies:** Clients, Projects, Company, Payments, Quotations (conversion), Mail.
- **External integrations:** Razorpay pay links (Beta); Planned: Zoho Books / Tally export,
  e-invoicing (IRN).
- **Tests:** unit — GST calculator tables, PDF document; e2e — `finance.e2e-spec` (numbering unique
  under concurrency, immutability after issue, cross-tenant client rejected, PDF/email).

## 13. Payments & Gateways

- **Status:** MVP for manual payments and refund recording. **Razorpay: Beta.** Cashfree/Stripe,
  gateway refunds via API: Planned.
- **Purpose:** Record money received against invoices and collect it online.
- **Frontend screens:** Payments list, Record payment / Record refund dialogs, Razorpay setup in
  Connected Apps (mode, masked key id, webhook URL to paste into Razorpay, last webhook, order
  list with *Refresh*), public pay page `/pay/:token` (Razorpay hosted Checkout), portal "Pay now".
- **Backend services:** `PaymentsService` (manual payments update `amount_paid`/`balance_due`/status
  in the same tx; refunds recorded as `REFUNDED`; `recordGatewayPayment` — idempotent on
  `(tenant_id, gateway, gateway_payment_id)` under an invoice row lock; money actually received is
  never rejected: overpayments and payments on cancelled/draft invoices are recorded, flagged in
  notes + audit for review, and the balance never goes negative), `RazorpayConnector` (validates
  keys against Razorpay, stores them encrypted), `PayLinksService` (random 256-bit tokens, SHA-256
  stored, revocable, expiring), `RazorpayPaymentsService` (order creation/reuse, Checkout
  signature verification + server-side fetch before recording, reconciliation refresh),
  `RazorpayWebhooksService` (HMAC verification of `X-Razorpay-Signature` over the raw body,
  de-duplication in `inbound_webhook_events`, rate-limited rejects).
- **Database tables:** `payments`, `payment_orders`, `share_links` (pay links),
  `inbound_webhook_events`, `integration_connections` (encrypted keys).
- **API endpoints:** `GET/POST /payments`, `POST /payments/:id/refund`, `/gateways/razorpay`,
  `/gateways/razorpay/orders[/:id/refresh]`, `/invoices/:id/pay-link`, `/public/pay/:token[/order|/verify]`,
  `/webhooks/razorpay/:connectionId`, `/portal/invoices/:id/pay-link`.
- **Permissions:** `payments.view|record|refund`; pay links `invoices.view` + (`payments.record` |
  `invoices.issue`); gateway status `integrations.view`; connect `integrations.manage`.
- **Events:** `payment.received`, `payment.failed`, `payment.refunded`.
- **Dependencies:** Invoices, Integrations framework, Notifications, Client Portal.
- **Flow (implemented, Beta):**
  ```mermaid
  sequenceDiagram
    participant C as Client (payer)
    participant S as Elqyra API
    participant G as Razorpay
    C->>S: GET /public/pay/:token (invoice summary)
    C->>S: POST /public/pay/:token/order
    S->>G: create order (balance due in paise, notes = tenant and invoice ids)
    G-->>S: order_id (stored in payment_orders, reused for a short time)
    C->>G: hosted Checkout (UPI / card / net banking) — card data never touches Elqyra
    C->>S: POST /public/pay/:token/verify (order id, payment id, signature)
    S->>S: verify Checkout signature, fetch payment from Razorpay, record once
    G->>S: POST /webhooks/razorpay/:connectionId (X-Razorpay-Signature)
    S->>S: verify HMAC over raw body, dedupe event id, record once (unique gateway payment id)
    S->>S: update invoice balance and status, receipt number, payment.received
    S-->>G: 200
  ```
  Staff can also *Refresh* an order (reconciliation) — all three paths converge on the same
  idempotent recording. Per-company keys (encrypted, never returned); no card data stored.
- **Operational details:** orders for the same amount are reused for 15 minutes; only the newest 5
  pay links per invoice stay active; reconnecting replaces keys in place (same webhook URL); if
  Razorpay rejects the stored keys the connection is flagged; after disconnect, pay pages fall back
  to offline payment instructions.
- **Tests:** unit — `razorpay.utils.spec` (signatures, mode detection); e2e — `gateways.e2e-spec`
  (keys encrypted and never returned, exact-paise orders, tampered signatures rejected, concurrent
  verify + webhook record exactly one payment, duplicate event ids ignored, overpayment/cancelled
  flags, `payment.failed` never records money, reconciliation refresh, revoked/expired links,
  permissions, tenant isolation).

## 14. Finance & Expenses

- **Status:** MVP (expenses with receipts and approve / reject with reason / mark paid; finance KPIs; financial
  reports & receivables ageing as management figures). Formal P&L / GST returns: Planned.
- **Purpose:** Track spend and give an honest operating picture.
- **Frontend screens:** Expenses list & sheet (receipts: images or PDFs added in the sheet, a paperclip
  count in the list and a receipts viewer), approvals, Financial Reports.
- **Backend services:** `ExpensesService` (SUBMITTED→APPROVED/REJECTED→PAID; `rejection_reason`;
  emits `expense.approved` / `expense.rejected`), finance summary/reports. Receipts go through
  `AttachmentsService`: the expense team adds them, submitters only to their own expenses until approved,
  and once an expense is approved or paid only the company owner can remove them.
- **Database tables:** `expenses` (+ `rejection_reason`), `attachments` (receipts); reads `invoices`,
  `payments`.
- **API endpoints:** `/expenses[/:id]`, `/expenses/summary`, `/expenses/:id/approve|reject|mark-paid`,
  `/finance/summary`, `/attachments[/:id]`.
- **Permissions:** `expenses.view|create|update|delete|approve`, `finance.reports`.
- **Dependencies:** Projects (cost allocation), Dashboard, Time Tracking (costs).
- **External integrations:** Planned: accounting export, receipt OCR (later).
- **Reporting rules:** *Invoiced revenue* (issued invoices by issue date), *Collected* (successful
  payments by received date) and *Expenses* (approved/paid by expense date) are always shown
  separately with their period; derived "profit" figures are labelled **estimates — not audited
  accounting figures**.
- **Tests:** `finance.e2e-spec` — approval permissions, rejection reason, report totals reconcile;
  `attachments.e2e-spec` — receipts and their locking.

## 15. Documents

- **Status:** MVP (the directors' document library). Planned: sharing documents with clients in the
  portal, object storage for large files (signed URLs, malware scan), Google Drive / OneDrive / Dropbox
  pickers (P6).
- **Purpose:** One place for contracts, policies, templates and other company files, with every version
  kept, so nothing lives only in someone's inbox.
- **Frontend screens:** Documents (left menu, under Resources): breadcrumb folders, folder cards (rename,
  delete when empty), search across all folders, document table (type, client / project, last change,
  size); upload by button, drag-and-drop or paste anywhere on the page; add link; document drawer
  (`?doc=<id>`): image preview, open (PDFs, images) or download, details, description, versions (upload a
  new one with a note, download or delete older ones), edit (rename, move, client, project, link address).
- **Backend services:** `DocumentsService` (folders up to 6 levels with unique names per folder; file type
  from the bytes, see `core/files/file-types.ts`; versions numbered under a row lock; storage limit;
  audit entries for every change).
- **Database tables:** `document_folders`, `documents` (the latest version's name, type and size are
  copied onto the row for lists), `document_versions` (bytes in Postgres).
- **API endpoints:** `/document-folders[/:id]`, `/documents[/:id]`, `/documents/links`,
  `/documents/:id/versions[/:number]`, `/documents/:id/file` (see
  [07-api-design.md §2.11d](07-api-design.md#211d-documents)).
- **Permissions:** `documents.view`, `documents.manage`; Owner and Admin by default
  (see [05-roles-permissions.md](05-roles-permissions.md#documents)).
- **Dependencies:** Clients and Projects (optional links), Subscription (file storage), Audit.
- **External integrations:** links to documents in any web drive; pickers planned (P6).
- **Tests:** unit — `file-types.spec` (office files, archives, text; markup and programs refused); e2e —
  `documents.e2e-spec` (folders, types, downloads and caching, versions, links, moves, client links,
  permissions, tenant isolation, storage limit).

## 16. Software Dev Integrations

- **Status:** **Beta** — GitHub and Jira Cloud connectors. Planned: GitHub App / OAuth, Jira
  OAuth 2.0 (3LO), two-way Jira sync, GitLab/Bitbucket, deployment tracking.
- **Purpose:** Connect engineering tools so tasks reflect code reality.
- **Frontend screens:** Connected Apps setup for GitHub/Jira, project *Repositories* & CI runs,
  task Development panel (commits, PRs, Jira issue link), Jira import wizard (pick projects) and
  import history / re-sync.
- **Backend services:**
  - `GithubConnector` — one connection per company using a **fine-grained personal access token**
    (validated against `GET /user`, stored encrypted). `DevLinksService` links repositories to
    projects (`repository_links`) and creates a repo webhook with a per-link secret
    (encrypted); if GitHub refuses the hook, manual setup is offered (secret shown once).
  - `GithubWebhooksService` — verifies `X-Hub-Signature-256` over the raw body, de-duplicates by
    `X-GitHub-Delivery`, links commits and pull requests to tasks by key (regex on branch names,
    commit messages, PR titles/bodies, resolved within the tenant by project code + number), and
    records workflow runs as the project's CI status. Every write is an idempotent upsert on
    `external_links`. **Elqyra never triggers deployments.**
  - `JiraConnector` — Jira Cloud site URL + account email + **API token** (passwords never
    accepted; validated against `/rest/api/3/myself`; encrypted). `JiraService` imports selected
    projects and issues (type/status/priority/due date mapping, epics/parents within the project,
    assignee by matching email), tracks each issue in `external_links` (jira · issue → task) so
    re-imports and syncs update instead of duplicating, and runs incremental syncs from a
    watermark with a small overlap. Jira is the source of truth for mapped fields.
  - Shared `http.ts` client — timeouts, 429 retries honouring `Retry-After`, safe error mapping
    (never returns 401, which would sign the user out of Elqyra).
- **Database tables:** `integration_connections`, `repository_links`, `external_links`,
  `inbound_webhook_events`; Planned `deployments`.
- **API endpoints:** `/integrations/:provider/connect`, `/integrations/connections/:id`,
  `/integrations/github/status|repos|links|events`, `/webhooks/github/:repositoryLinkId`,
  `/projects/:id/repositories[/:linkId]`, `/projects/:id/ci-runs`, `/tasks/:id/external-links`,
  `/integrations/jira/status|projects|imports|import|sync`.
- **Permissions:** `integrations.manage` (connect, link repos, import/sync), `integrations.view`
  (status), project/task view keys (links, CI runs).
- **Dependencies:** Integrations framework, Tasks, Projects, Releases.
- **External integrations:** GitHub, Jira Cloud (Beta); Planned GitLab, Bitbucket, Sentry.
- **Tests:** unit — `github-signature.spec`, `task-keys.spec`, `jira-mapping.spec`, `http.spec`;
  e2e — `connectors.e2e-spec` (token never stored/returned in clear, signed webhook creation and
  manual fallback, idempotent commit/PR linking, bad signatures 401, workflow runs ordering, Jira
  API-token-only connect, paged 429-tolerant import, re-import without duplicates, incremental &
  resumable sync, error recording, employee permissions, disconnect wipes credentials but keeps
  history).

## 17. Integrations Marketplace

- **Status:** MVP (catalog, connections, outgoing webhooks incl. secret rotation) with **Beta**
  connectors GitHub, Jira, Razorpay. OAuth framework and generic sync engine: Planned (P6).
- **Purpose:** Let companies use native modules or connect existing tools.
- **Frontend screens:** Marketplace (Available / Beta / Soon badges), Connected Apps (per-connector
  setup & status), Webhooks (endpoints + deliveries); Planned: API Management.
- **Backend services:** `IntegrationsService` (catalog + connections; connect/disconnect via the
  registry), `ConnectorRegistry` (connectors register in their module's `onModuleInit`; providers
  marked `coming_soon` cannot register), `CryptoService` (AES-256-GCM), webhook endpoints &
  dispatcher (outbox consumer; HMAC signing; retries; delivery log; SSRF guard).
- **Database tables:** `integration_connections`, `webhook_endpoints`, `webhook_deliveries`,
  `external_links`, `repository_links`, `inbound_webhook_events`; Planned `integration_sync_runs`,
  `api_keys`.
- **API endpoints:** `/integrations/catalog`, `/integrations/connections[/:id]`,
  `/integrations/:provider/connect`, `/webhooks[/:id]`, `/webhooks/:id/test|deliveries|rotate-secret`.
- **Permissions:** `integrations.view|manage`, `webhooks.manage`.
- **Dependencies:** Events (outbox), Subscription (integrations limit).
- **External integrations:** customer webhook receivers; GitHub, Jira, Razorpay (Beta).
- **Tests:** signature format matches docs example; retry/backoff; unique delivery per endpoint+event;
  secrets never returned; private-network URLs rejected; registry refuses `coming_soon` providers.

## 18. Client Portal

- **Status:** MVP. Planned (P5 remainder): documents in the portal, client feedback/CSAT, email
  notifications for portal events.
- **Purpose:** Give clients a secure window into their projects, quotations, invoices and support.
- **Frontend screens:** Portal (`/portal/*`, own layout): Home/activity, Projects & project detail
  (progress, milestones, client-visible tasks), Task detail with conversation, Quotes (accept /
  decline), Invoices (PDF, *Pay now*), Payments, Support (raise & track requests), Account.
  Staff: client page *Portal users* panel, *Settings → Client Portal* (clients, project & task
  visibility), portal conversation in the task drawer. Staff opening `/portal` see a "this is the
  client view" notice.
- **Backend services:** `PortalAdminService` (invite client users — `invitations.client_id`;
  accepting creates a `client`-role membership + `client_portal_access`; revoke suspends the
  membership; resend/revoke invitations; set `client_portal_visible` / `client_visible`; staff
  replies), `PortalService` (every query scoped to tenant **and** the caller's client resolved
  from `client_portal_access`; out-of-scope → 404; allow-listed DTOs), `PortalEventsService`
  (client-safe notifications; guard removes staff notifications addressed to client users),
  support requests → `SUPPORT` tasks.
- **Database tables:** `client_portal_access`, `invitations.client_id`; reads `projects`
  (`client_portal_visible`), `milestones`, `tasks` (`client_visible`), `task_comments`
  (`is_internal = false`), `invoices`, `payments`, `quotations`.
- **API endpoints:** `/portal/*` (client), `/clients/:clientId/portal-users|portal-invitations`,
  `/portal-admin/*` (staff).
- **Permissions:** `portal.access` (Client role), `portal.manage` (staff), plus `projects.update` /
  `tasks.update` / `tasks.comment` for visibility toggles and replies.
- **Events:** `portal.support_requested`, `portal.comment_added`, `member.invited` (with `clientId`).
- **Seats:** client users don't consume paid seats and are excluded from the employee directory and
  staff pickers.
- **Dependencies:** Clients, Projects, Tasks, Invoices, Payments, Quotations, Notifications.
- **External integrations:** Razorpay pay links (Beta).
- **Tests:** unit — `portal.scope.spec`; e2e — `portal.e2e-spec` (client A never sees client B or
  other tenants, hidden projects/tasks and internal comments are 404/absent, portal users can't call
  internal endpoints, notifications guard, seats) and `route-permissions.e2e-spec`.

## 19. Reports & Analytics

- **Status:** Planned (P7) (dashboard KPIs are MVP)
- **Purpose:** Saved reports and analysis across sales, delivery, people and finance.
- **Frontend screens:** Reports library (pipeline conversion, win rate, project profitability,
  utilisation, receivables ageing, expense breakdown), report builder (filters, group-by, period),
  exports (CSV/XLSX/PDF).
- **Backend services:** `ReportsService` (parameterised SQL in tenant tx; read replica when
  available), `ExportService` (background job → signed URL).
- **Database tables:** existing tables; Planned summary tables / materialised views per tenant.
- **API endpoints:** `/reports`, `/reports/:key/run`, `/reports/:key/export`.
- **Permissions:** `reports.view|export`, plus module permissions for underlying data.
- **Dependencies:** all data modules.
- **External integrations:** Google Analytics (client website traffic) (P6/P7).
- **Tests:** report figures reconcile with source tables; permission filtering applied.

## 20. AI Assistant

- **Status:** Planned (P7)
- **Purpose:** Ask questions about the business and draft work, safely.
- **Frontend screens:** Assistant panel (chat, citations with links, period chips, "Draft created —
  review" cards with Confirm/Discard).
- **Backend services:** `AiOrchestrator` (LLM provider abstraction), `AiToolRegistry` (read-only
  tools wrapping existing services with the caller's context), `AiDraftService` (proposals requiring
  human confirmation), usage metering.
- **Database tables:** `ai_conversations`; reads via services only.
- **API endpoints:** `POST /ai/conversations`, `POST /ai/conversations/:id/messages` (streaming),
  `POST /ai/drafts/:id/confirm`.
- **Permissions:** `ai.use` + the underlying permission of every tool invoked.
- **Dependencies:** all modules' services; Audit.
- **External integrations:** LLM provider (contract: no training on customer data, regional
  processing where required).
- **Tests:** prompt-injection red-team suite; cross-tenant and cross-permission leakage tests;
  citations present; destructive/financial actions never executed without confirmation.

## 21. Notifications & Automation

- **Status:** MVP (in-app notifications from outbox events). Email notifications for business
  events, user preferences, web push: Planned (P5). Automation rules: Planned (P7).
- **Purpose:** Tell the right people at the right time; automate routine reactions.
- **Frontend screens:** Bell popover, Notifications page; Planned: notification preferences,
  Automation rules builder (trigger → conditions → actions).
- **Backend services:** `OutboxService`, `OutboxDispatcher`, `NotificationsConsumer` (maps events to
  recipients: assignee, project manager, finance role holders; idempotent by `event.id` +
  recipient), `NotificationsService`; Planned `AutomationEngine`.
- **Database tables:** `outbox_events`, `notifications`; Planned `automation_rules`,
  `notification_preferences`, `device_tokens`.
- **API endpoints:** `/notifications`, `/notifications/unread-count`, `/notifications/:id/read`, `/notifications/read-all`.
- **Permissions:** own notifications only; automation rules will require `company.manage` (or new
  `automation.manage`).
- **Dependencies:** Events, Mail.
- **External integrations:** Planned: Slack, Microsoft Teams, Google Chat channel notifications.
- **Tests:** event → exactly one notification per recipient even when dispatched twice; recipients
  respect visibility (no notification about a project the user can't see).

## 22. SaaS Subscription & Billing

- **Status:** MVP (plans, 14-day Professional trial, subscription page, plan change recorded,
  employee/project limits, file storage used vs limit: the smaller of the plan's `storageGb` and
  `FILE_STORAGE_LIMIT_MB`, 500 MB by default, for idea images, ticket screenshots, expense
  receipts and asset files).
  Payment collection, invoices for Elqyra, dunning, usage metering for integrations: Planned (P8).
- **Purpose:** Commercialise Elqyra itself — separate from each company's own invoicing.
- **Frontend screens:** Subscription page (plan, trial countdown, usage vs limits incl. file storage,
  a *File storage* panel: what is left of the one allowance the whole company shares, by area and by
  person, plan cards). Documents shows the storage left above its list; the platform overview shows the
  whole database's size against `DATABASE_STORAGE_LIMIT_MB`.
- **Backend services:** `SubscriptionService`, `PlanLimitsService` (checks before create),
  `TrialJob` (trial end → status update + notifications); Planned `SaaSBillingService`
  (Razorpay Subscriptions / Stripe Billing), dunning.
- **Database tables:** `plans` (global), `subscriptions`; Planned `saas_invoices`, `usage_counters`.
- **API endpoints:** `GET /subscription`, `GET /plans`, `POST /subscription/change-plan`.
- **Permissions:** `subscription.view`, `subscription.manage` (owner).
- **Dependencies:** Platform Admin (plan editing), Employees/Projects (limits).
- **External integrations:** Planned payment provider for SaaS billing.
- **Tests:** limit enforcement messages (`409 PLAN_LIMIT_REACHED`); trial expiry transitions;
  downgrade blocked when usage exceeds target plan limits.

## 23. Platform Admin

- **Status:** MVP
- **Purpose:** Operate the SaaS without accessing tenants' private business data.
- **Frontend screens:** Platform overview, Tenants table, Tenant status dialog, Plans editor.
- **Backend services:** `PlatformService` (system-context aggregate queries only), `PlatformAdminGuard`,
  `PlatformAuditService`.
- **Database tables:** `tenants`, `plans`, `subscriptions`, `platform_audit_logs`; counts from tenant tables.
- **API endpoints:** `/platform/overview`, `/platform/tenants`, `PATCH /platform/tenants/:id`, `GET/PATCH /platform/plans/:id`.
- **Permissions:** `users.platform_role = SUPER_ADMIN`.
- **Dependencies:** Subscription, Auth.
- **External integrations:** Planned: status page, billing provider dashboard links.
- **Tests:** non-admin 403; responses contain no business records; mutations audited; suspended
  tenant blocked at guard.

## 24. Audit & Security

- **Status:** MVP (audit log, platform audit log, login monitoring, lockout, MFA, headers, rate
  limits). Audit export, SIEM, anomaly alerts: Planned (P8).
- **Purpose:** Accountability and security controls (see [11-security.md](11-security.md)).
- **Frontend screens:** Audit Logs viewer, Profile → Security (MFA, password); Planned: active
  sessions, security alerts.
- **Backend services:** `AuditService` (in-tx writes: actor, action, entity, summary, `changes`
  diff with secrets redacted, IP, UA, request ID), `LoginMonitorService`, exception filter,
  Helmet/CORS/Throttler configuration, `CryptoService` (AES-256-GCM, key versioning).
- **Database tables:** `audit_logs`, `platform_audit_logs`, `login_attempts`, `user_sessions`.
- **API endpoints:** `GET /audit-logs`.
- **Permissions:** `audit.view`.
- **Dependencies:** every module writes audit entries for important operations.
- **External integrations:** Planned: Sentry, log management, SIEM export.
- **Audited actions (minimum):** login success/failure (login_attempts), MFA enable/disable,
  password change/reset, role create/update/delete, member invite/accept/role change/deactivate,
  company profile changes, invoice issue/cancel, payment record/refund, expense approve/reject,
  integration connect/disconnect, webhook create/update/delete, subscription change, platform
  tenant status/plan edits, exports and deletions.
- **Tests:** audit row written in same tx (rolled back with failures); secrets redacted; viewer
  scoped to tenant.

## 25. Ideas

- **Status:** MVP.
- **Purpose:** A shared space where the directors write up ideas, question any passage of them and
  discuss them until they decide.
- **Frontend screens:** Ideas (left menu, under Overview): groups as folders with idea counts,
  search, sort and idea cards (excerpt, author, open text comments, comment count); Idea page:
  the rendered markdown on the left; *Comments on the text* on the right, Word-style: select any
  passage, click **Comment**, and a thread opens next to the highlighted text, with replies and
  resolve/reopen; *Discussion* below for general comments; Idea editor (title, group, markdown
  with formatting toolbar, preview, images by button, paste or drag-and-drop; warns before
  overwriting someone else's newer save and before leaving with unsaved changes).
- **Backend services:** `IdeasService` (groups, ideas, comments, images; optimistic concurrency
  on `ideas.updated_at`; image type sniffed from the file's bytes, never SVG; unused uploads
  removed after 7 days; images count toward the company's file storage, see §22). Notifications and
  director email alerts for `idea.created` / `idea.commented` through the outbox.
- **Database tables:** `idea_groups`, `ideas`, `idea_comments` (a thread on a passage stores the
  quoted text plus up to 64 characters around it, so it is found again after edits; replies point
  to the thread's first comment), `idea_images` (bytes in Postgres, deleted with their idea).
- **API endpoints:** `/idea-groups`, `/ideas`, `/ideas/:id/comments`, `/idea-comments/:id`
  (+ `/resolve`, `/reopen`), `/idea-images` (see [07-api-design.md §2.11a](07-api-design.md#211a-ideas)).
- **Permissions:** `ideas.view`, `ideas.contribute`, `ideas.manage`; Owner and Admin by default
  (see [05-roles-permissions.md](05-roles-permissions.md#ideas)).
- **Dependencies:** Events, Notifications, Mail (director alerts).
- **External integrations:** none.
- **Tests:** `apps/api/test/ideas.e2e-spec.ts` (groups, filters, threads and replies,
  resolve/reopen, edit/delete rules, permissions, 409 on stale edits, image sniffing and limits,
  notifications and director email, tenant isolation); web unit tests for anchoring passages and
  markdown editing.

## 26. Assets

- **Status:** MVP.
- **Purpose:** Know what equipment the company owns, who has each item and since when, what it cost and
  when warranties end, so nothing goes missing when people join, move or leave.
- **Frontend screens:** Assets (left menu, under Resources): cards for total assets, what is with people,
  warranties ending in 30 days and purchase value; filters (search, category, status, holder, warranty);
  table with tag, asset, holder, status, warranty and cost; CSV export. Asset drawer (`?asset=<id>`): who
  has it and for how long, *Give to someone* / *Hand over* / *Take back* (where it goes: stock, repair,
  retired, lost), details, notes, photos and documents (paste, drop or upload), handover history; add and
  edit dialog (can give it to someone straight away and attach files).
- **Backend services:** `AssetsService` (tags from `company_profiles.asset_next_number`, never reused;
  assignment history; dates in the company's timezone; audit entries for every change). Files go through
  `AttachmentsService` and count toward the company's file storage (§22).
- **Database tables:** `assets`, `asset_assignments` (one open row per handed-out asset),
  `attachments.asset_id`.
- **API endpoints:** `/assets[/:id]`, `/assets/summary`, `/assets/:id/assign|return`, `/attachments?assetId=`
  (see [07-api-design.md §2.11c](07-api-design.md#211c-assets)).
- **Permissions:** `assets.view`, `assets.manage`; Owner and Admin by default
  (see [05-roles-permissions.md](05-roles-permissions.md#assets)).
- **Dependencies:** Employees (holders), Attachments, Audit.
- **External integrations:** none. Planned: reminders before warranties end, an asset section on
  employee profiles and offboarding checklists.
- **Tests:** `apps/api/test/assets.e2e-spec.ts` (tags never reused, search and filters, summary, directors
  only, tenant isolation, handover and return rules and dates, files and their permissions).
