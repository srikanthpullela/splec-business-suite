# 09 — Module Specifications

Every module uses the same template:

> **Status** · **Purpose** · **Frontend screens** · **Backend services** · **Database tables** ·
> **API endpoints** · **Permissions** · **Dependencies** · **External integrations** · **Tests**

Status values: **MVP** (implemented now), **MVP (partial)**, **Planned (Pn)**. Endpoint paths are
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
| 9 | Tasks / Tickets / Agile | MVP (partial) — sprints, tickets P4/P5 |
| 10 | Time Tracking | Planned (P4) |
| 11 | Quotations & Proposals | Planned (P3) |
| 12 | Invoices | MVP (partial) — PDF/email P3 |
| 13 | Payments & Gateways | MVP (manual) — gateways P3 |
| 14 | Finance & Expenses | MVP (partial) — reports P3 |
| 15 | Documents | Planned (P5) |
| 16 | Software Dev Integrations | Planned (P4) |
| 17 | Integrations Marketplace | MVP (partial) — webhooks only |
| 18 | Client Portal | Planned (P5) |
| 19 | Reports & Analytics | Planned (P7) |
| 20 | AI Assistant | Planned (P7) |
| 21 | Notifications & Automation | MVP (in-app) — automation P7 |
| 22 | SaaS Subscription & Billing | MVP (partial) — billing P8 |
| 23 | Platform Admin | MVP |
| 24 | Audit & Security | MVP |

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
- **Frontend screens:** Dashboard with widget grid & customize mode.
- **Backend services:** `DashboardService` (aggregate SQL per module inside tenant tx; only for
  modules the user may see; each KPI returns `{value, period, currency?, label}`), layout get/put.
- **Database tables:** reads leads, pipeline_stages, projects, tasks, milestones, invoices,
  payments, expenses; writes `memberships.dashboard_layout`.
- **API endpoints:** `GET /dashboard/summary`, `GET/PUT /dashboard/layout`.
- **Permissions:** `dashboard.view` + module view permissions per widget (`finance.reports` or
  `invoices.view` for finance widgets).
- **Dependencies:** CRM, Projects, Tasks, Finance (read-only).
- **External integrations:** none.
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

- **Status:** MVP for tasks (board, list, types incl. bugs, priorities, comments, activity, keys).
  Backlog view: P2 remainder. Sprints, dependencies UI, configurable workflows: Planned (P4).
  Client tickets: Planned (P5).
- **Purpose:** Jira-style work tracking with human-readable keys (`<PROJECT CODE>-<number>`).
- **Frontend screens:** Task board (7 status columns), Task list, Task drawer, My tasks
  (dashboard widget); Planned: Backlog, Sprint board, Burndown.
- **Backend services:** `TasksService` (number allocation via `UPDATE projects SET task_sequence =
  task_sequence + 1 … RETURNING` in the same tx; `completed_at` on DONE; activity entries on each
  change), `TaskCommentsService`, `TaskActivityService`; Planned `SprintsService`, `WorkflowService`.
- **Database tables:** `tasks`, `task_comments`, `task_activities`, `task_dependencies`, `sprints`.
- **API endpoints:** `/tasks[/:id]`, `/tasks/:id/move|comments|activity`.
- **Permissions:** `tasks.view_all|view_assigned|create|update|delete|comment`.
- **Dependencies:** Projects (visibility), Employees (assignees), Notifications, Events.
- **External integrations:** Planned: GitHub/GitLab (commit/PR links), Jira sync, Sentry → bug.
- **Tests:** unit — key formatting/parsing; e2e — concurrent creates produce unique numbers; move
  reorders; `tasks.view_assigned` limits; cross-project milestone rejected; comment visibility.

## 10. Time Tracking

- **Status:** Planned (P4)
- **Purpose:** Capture effort for costing, billing (T&M) and capacity planning.
- **Frontend screens:** Timer widget (topbar), My timesheet (week grid), Timesheet approvals,
  Project time report.
- **Backend services:** `TimeEntriesService` (one running timer per user, overlap checks),
  `TimesheetsService` (submit/approve/lock), rollups to `tasks.actual_hours`.
- **Database tables:** `time_entries`, `timesheets`; reads `employee_profiles` rates.
- **API endpoints:** `/time-entries[/:id]`, `/time-entries/timer/start|stop`, `/timesheets[/:id]/submit|approve|reject`.
- **Permissions:** new keys `time.track`, `time.approve`, `time.view_all` (added to catalog in P4).
- **Dependencies:** Tasks, Projects, Employees; Invoices (bill T&M time).
- **External integrations:** Planned: calendar import.
- **Tests:** overlap rules, approval locks edits, cost/billable rollups.

## 11. Quotations & Proposals

- **Status:** Planned (P3)
- **Purpose:** Send priced proposals from a lead/client and convert accepted ones to projects/invoices.
- **Frontend screens:** Quotations list, Quotation editor (same line-item/GST engine as invoices),
  Proposal preview, public accept link.
- **Backend services:** `QuotationsService` (numbering via `company_profiles.quote_prefix`,
  validity, accept/reject, convert → invoice and optionally project + milestones).
- **Database tables:** `quotations`, `quotation_items`.
- **API endpoints:** `/quotations[/:id]`, `/quotations/:id/send|accept|reject|convert`.
- **Permissions:** `invoices.create|update|issue` (or dedicated `quotations.*` keys added in P3).
- **Dependencies:** CRM, Clients, Invoices (tax engine), Documents (PDF).
- **External integrations:** e-signature (Planned, later).
- **Tests:** totals parity with invoices; conversion copies lines exactly once.

## 12. Invoices

- **Status:** MVP (GST drafts, issue, cancel, numbering). PDF, email, credit notes, recurring:
  Planned (P3).
- **Purpose:** GST-compliant invoicing (see [ADR 0008](adr/0008-money-and-gst.md)).
- **Frontend screens:** Invoices list with summary strip, Invoice editor/viewer, Record payment dialog.
- **Backend services:** `InvoicesService` (draft CRUD; server-side totals using decimal math;
  issue → `SELECT … FOR UPDATE` on `company_profiles` to allocate `{invoice_prefix}-{invoice_next_number}`
  and increment; seller/buyer snapshots; cancel rules), `GstCalculator` (pure), overdue job
  (marks `OVERDUE`, emits `invoice.overdue`).
- **Database tables:** `invoices`, `invoice_items`, `company_profiles` (numbering); Planned
  `credit_notes`, `recurring_invoice_schedules`.
- **API endpoints:** `/invoices[/:id]`, `/invoices/:id/issue|cancel`.
- **Permissions:** `invoices.view|create|update|delete|issue|export`.
- **Dependencies:** Clients, Projects, Company, Payments.
- **External integrations:** Planned: Zoho Books / Tally export, e-invoicing (IRN) evaluation.
- **Tests:** unit — GST calculator tables (intra/inter/export/no-tax, discounts, rounding to paisa,
  mixed rates); e2e — numbering gapless and unique under concurrency; issued invoices immutable;
  cross-tenant client rejected.

## 13. Payments & Gateways

- **Status:** MVP for manual payment recording. Gateways (Razorpay → Cashfree → Stripe): Planned (P3).
- **Purpose:** Record money received against invoices; later collect online.
- **Frontend screens:** Payments list, Record payment dialog; Planned: gateway settings, "Pay now"
  link for clients, receipts.
- **Backend services:** `PaymentsService` (amount ≤ balance; updates invoice `amount_paid`,
  `balance_due`, status in same tx; emits `payment.received`); Planned `GatewayService` per
  connector.
- **Database tables:** `payments`; Planned `payment_gateway_accounts`, `payment_orders`.
- **API endpoints:** `GET/POST /payments`; Planned refunds, gateway webhooks, payment links.
- **Permissions:** `payments.view|record|refund`.
- **Dependencies:** Invoices, Integrations framework, Notifications.
- **External integrations (Planned flow):**
  ```mermaid
  sequenceDiagram
    participant C as Client (payer)
    participant S as Splec API
    participant G as Gateway (Razorpay)
    S->>G: create order (amount = balance_due, receipt = invoice number, notes = tenant/invoice ids)
    G-->>S: order_id (stored in payment_orders)
    C->>G: checkout (UPI / card / net banking) — card data never touches Splec
    G->>S: POST /payments/webhooks/razorpay/:connectionToken (signed)
    S->>S: verify HMAC with tenant's webhook secret, reject stale/invalid
    S->>S: tenant tx: upsert payment UNIQUE(tenant_id, gateway, gateway_payment_id) — duplicates ignored
    S->>S: update invoice amount_paid / balance_due / status, receipt number
    S->>S: outbox payment.received → notify finance + email receipt
    S-->>G: 200
  ```
  Per-tenant gateway credentials (encrypted); never store card data (PCI scope stays with gateway).
- **Tests:** overpayment rejected; webhook replay produces one payment; invalid signature → 401;
  partial payments transition statuses correctly.

## 14. Finance & Expenses

- **Status:** MVP (expenses with approval; finance KPIs on dashboard). Financial reports & ageing:
  Planned (P3).
- **Purpose:** Track spend and give an honest operating picture.
- **Frontend screens:** Expenses list & sheet, approvals; Planned: Financial Reports (monthly
  invoiced/collected/expenses, by project/client, receivables ageing).
- **Backend services:** `ExpensesService` (status transitions SUBMITTED→APPROVED/REJECTED→PAID;
  creator cannot approve own expense), `FinanceReportsService` (Planned).
- **Database tables:** `expenses`; reads `invoices`, `payments`.
- **API endpoints:** `/expenses[/:id]`, `/expenses/:id/approve|reject`.
- **Permissions:** `expenses.view|create|update|delete|approve`, `finance.reports`.
- **Dependencies:** Projects (cost allocation), Dashboard.
- **External integrations:** Planned: accounting export, receipt OCR (later).
- **Reporting rules:** *Invoiced revenue* (issued invoices by issue date), *Collected* (successful
  payments by received date) and *Expenses* (approved/paid by expense date) are always shown
  separately with their period; derived "profit" figures are labelled **estimates — not audited
  accounting figures**.
- **Tests:** approval permissions; self-approval blocked; report totals reconcile.

## 15. Documents

- **Status:** Planned (P5)
- **Purpose:** Files for projects/clients with versions and client sharing.
- **Frontend screens:** Documents browser (folders), upload, version history, share with client.
- **Backend services:** `DocumentsService` (signed upload/download URLs, tenant-prefixed keys,
  size/MIME limits, malware-scan status), `StorageProvider` abstraction (S3-compatible: Cloudflare
  R2 / Supabase Storage).
- **Database tables:** `folders`, `documents`, `document_versions`.
- **API endpoints:** `/documents[/:id]`, `/documents/upload-url`, `/documents/:id/download-url`, `/folders[/:id]`.
- **Permissions:** new `documents.view|manage` keys (P5).
- **Dependencies:** Projects, Clients, Client Portal, Subscription (storage limit).
- **External integrations:** Google Drive, OneDrive, Dropbox pickers (P6).
- **Tests:** cross-tenant key access impossible; expired URLs rejected; storage quota enforced.

## 16. Software Dev Integrations

- **Status:** Planned (P4)
- **Purpose:** Connect engineering tools so tasks reflect code reality.
- **Frontend screens:** Task drawer "Development" panel (branches, commits, PRs, deployments),
  project Releases & Deployments tabs, connector settings.
- **Backend services:** `GitHubConnector` (GitHub App: installation per tenant, repository
  selection, webhooks `push`, `pull_request`, `release`, `deployment_status`; links by task key regex
  `\b[A-Z][A-Z0-9]{1,9}-\d+\b` in branch names, commit messages, PR titles), `JiraConnector`
  (see [10-integrations-framework.md](10-integrations-framework.md)), `ReleasesService`,
  `DeploymentsService`.
- **Database tables:** `releases`, `deployments`, `integration_entity_links`, `integration_connections`.
- **API endpoints:** `/projects/:id/releases`, `/projects/:id/deployments`, `/tasks/:id/dev-links`, connector endpoints.
- **Permissions:** `integrations.manage` (connect), `tasks.view_*` (view links), `projects.update` (releases).
- **Dependencies:** Integrations framework, Tasks, Projects.
- **External integrations:** GitHub, GitLab, Bitbucket, Jira, Sentry.
- **Tests:** webhook signature verification fixtures; key extraction unit tests; idempotent link creation.

## 17. Integrations Marketplace

- **Status:** MVP (catalog, connections list, outgoing webhooks). OAuth framework, connectors:
  Planned (P6).
- **Purpose:** Let companies use native modules or connect existing tools.
- **Frontend screens:** Marketplace, Connected Apps, Webhooks (endpoints + deliveries), Planned:
  API Management, connector setup wizards.
- **Backend services:** `IntegrationsCatalogService` (`INTEGRATION_PROVIDERS`), `ConnectorRegistry`,
  `CredentialVault` (AES-256-GCM), `WebhookEndpointsService`, `WebhookDispatcher` (consumer of
  outbox; HMAC signing; retries; delivery log; SSRF guard).
- **Database tables:** `integration_connections`, `webhook_endpoints`, `webhook_deliveries`;
  Planned `integration_entity_links`, `integration_sync_runs`, `api_keys`.
- **API endpoints:** `/integrations/catalog`, `/integrations/connections`, `/webhooks[/:id]`, `/webhooks/:id/test|deliveries`.
- **Permissions:** `integrations.view|manage`, `webhooks.manage`.
- **Dependencies:** Events (outbox), Subscription (integrations limit).
- **External integrations:** customer webhook receivers (MVP); catalog providers (Planned).
- **Tests:** signature format matches docs example; retry/backoff; unique delivery per endpoint+event;
  secrets never returned after creation; private-network URLs rejected.

## 18. Client Portal

- **Status:** Planned (P5)
- **Purpose:** Give clients a secure window into their projects, approvals, invoices and support.
- **Frontend screens:** Portal login, Projects overview & progress, Milestone approvals, Invoices
  (view/pay), Tickets, Shared documents.
- **Backend services:** `PortalAuthService` (client users via `client_portal_users`, invite from
  client contacts), `PortalService` (client-scoped queries on top of tenant RLS).
- **Database tables:** `client_portal_users`; reads projects (`client_portal_visible`), milestones,
  tasks (SUPPORT tickets), non-internal comments, invoices, documents.
- **API endpoints:** `/portal/*`.
- **Permissions:** `portal.access` (Client role).
- **Dependencies:** Clients, Projects, Tasks, Invoices, Payments, Documents, Notifications.
- **External integrations:** payment gateways (pay invoice).
- **Tests:** client sees only own client's data; internal comments never exposed; portal tokens
  can't call internal endpoints.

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
  employee/project limits). Payment collection, invoices for Splec, dunning, usage metering for
  storage/integrations: Planned (P8).
- **Purpose:** Commercialise Splec itself — separate from each company's own invoicing.
- **Frontend screens:** Subscription page (plan, trial countdown, usage vs limits, plan cards).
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
