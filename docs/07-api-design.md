# 07 — API Design

## 1. Conventions

| Topic | Convention |
|---|---|
| Base URL | `https://<host>/api/v1` — URL versioning; breaking changes → `/api/v2` with a deprecation window (`Deprecation` + `Sunset` headers on v1) |
| Style | Resource-oriented REST; non-CRUD transitions are sub-resource actions: `POST /invoices/:id/issue`, `POST /leads/:id/convert` |
| Format | JSON (`application/json; charset=utf-8`) both ways; UTF-8 |
| Naming | camelCase JSON fields; kebab-case/plural nouns in paths; IDs are UUIDv7 strings |
| Dates | ISO-8601. Datetimes in UTC with `Z` (`2026-12-07T05:32:00.000Z`); calendar dates as `YYYY-MM-DD` (`issueDate`, `dueDate`). The web formats in the company timezone. |
| Money | **Decimal strings** with 2 decimals (`"11800.00"`), plus an explicit `currency` (ISO-4217). Inputs accept a number or decimal string (`moneySchema`). Never floats in storage. |
| Enums | UPPER_SNAKE values identical to Prisma/`@splec/shared` enums |
| Nulls | Absent optional values are `null` in responses; in PATCH bodies, omitted = unchanged, `null` = clear |
| Validation | Zod schemas from `@splec/shared` for params, query and body; unknown body keys are stripped |
| Pagination | `?page=1&pageSize=20&q=…&sort=-createdAt` (`pageSize ≤ 100`; `sort` field with optional `-` for descending, whitelisted per endpoint). Response `{ items, total, page, pageSize }` (`Paginated<T>`). Module-specific filters as extra query params (`status`, `projectId`, `assigneeId`, `from`, `to`). |
| Partial updates | `PATCH` with partial body |
| Deletes | `DELETE` returns `204`; soft delete where the table has `deleted_at` |
| Request ID | Optional incoming `X-Request-Id` (validated) or generated; echoed in response header and error body |
| OpenAPI | Swagger UI at `/api/docs`, JSON at `/api/docs-json` (disable or protect in production if desired) |

### Authentication headers

| Header | When |
|---|---|
| `Authorization: Bearer <accessToken>` | All non-public endpoints. JWT HS256, 15 min, claims `sub` (userId), `tid` (tenantId), `mid` (membershipId), `iat`, `exp`, `jti`. |
| Cookie `splec_rt` | Opaque refresh token; `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth; Max-Age=30d`. Sent automatically only to `/api/v1/auth/*`. |
| `X-Splec-CSRF: 1` | **Required** on `POST /auth/refresh` and `POST /auth/logout` (custom header can't be sent cross-site without a CORS preflight, which strict CORS rejects). Missing → `403 CSRF`. |
| `Idempotency-Key: <uuid>` | **Planned** on manual payment recording. Online (Razorpay) payments don't need it: recording is idempotent on `payments (tenant_id, gateway, gateway_payment_id)` and order creation reuses a recent `CREATED` order for the same amount. |
| Share / pay tokens | Public quotation (`/public/quotes/:token`) and invoice pay links (`/public/pay/:token`) carry a 256-bit token in the path; only its SHA-256 hash is stored. Invalid, revoked and expired links all return `404`. |

### Error body

All errors pass through the global exception filter (`ApiErrorBody`):

```json
{
  "statusCode": 400,
  "error": "Bad Request",
  "message": "Company name is too short",
  "code": "VALIDATION_ERROR",
  "details": [{ "path": "company.name", "message": "Company name is too short" }],
  "requestId": "0b7c9d0e-…"
}
```

`message` is the first validation issue (human readable); `details` lists every issue with a dot-separated `path` so forms can
highlight fields. Every response carries an `X-Request-Id` header matching `requestId`.

| Status | `code` values emitted by the MVP |
|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_REFERENCE` (foreign id not found in the tenant), `TOKEN_INVALID` (expired/used email or reset link), `NOT_A_MEMBER`, `MFA_ALREADY_ENABLED`, `MFA_NOT_SETUP`, `MFA_INVALID` (setup/disable), `INVALID_PASSWORD`, `DEMO_DISABLED`, `REGISTRATION_DISABLED`, plus module-specific codes (e.g. `NOT_AVAILABLE` for coming-soon connectors) |
| 401 | `UNAUTHENTICATED`, `TOKEN_INVALID` (expired/forged access token), `INVALID_CREDENTIALS`, `MFA_INVALID`, `MFA_TOKEN_INVALID`, `REFRESH_MISSING`, `REFRESH_INVALID` (expired, revoked or reused refresh token — reuse revokes the whole session family), `USER_INACTIVE`, `MEMBERSHIP_INACTIVE` (removed/suspended from the company — the client refreshes and lands in another company or the no-company screen) |
| 402 | `PAYMENT_REQUIRED` (paid SaaS plan changes until online plan billing ships) |
| 403 | `FORBIDDEN` (missing permission; `details.required` / `details.requiredAny`), `CSRF` (missing `X-Splec-CSRF` on refresh/logout), `NO_ACTIVE_TENANT`, `TENANT_SUSPENDED`, `PLAN_LIMIT` |
| 404 | `NOT_FOUND` (also returned for other tenants' ids — never 403, to avoid existence leaks) |
| 404 (links) | `LINK_EXPIRED` for expired public quotation/pay links |
| 409 | `CONFLICT`, `DUPLICATE` (unique constraint), `EMAIL_TAKEN`, `INVOICE_NUMBER_TAKEN`, `QUOTATION_EXPIRED`, `PAYMENT_NOT_REFUNDABLE`, other module-specific state conflicts |
| 429 | `ACCOUNT_LOCKED` (5 failed logins → 15 min lock) and throttler rejections |
| 500 | `INTERNAL` (no stack traces or SQL in the body; logged server-side with the request id) |

### Rate limits (`@nestjs/throttler`)

| Scope | Limit (default, configurable) |
|---|---|
| Global per IP | 600 requests / minute |
| `POST /auth/login`, `/auth/register`, `/auth/mfa/login`, `/auth/demo-login`, `/auth/reset-password`, `/auth/verify-email`, MFA enable/disable | 10 / minute per IP, plus account lockout: 5 consecutive failed logins → locked 15 min (`users.locked_until`); every attempt recorded in `login_attempts` |
| `POST /auth/forgot-password` | 5 / minute per IP |
| `POST /auth/resend-verification` | 3 / minute |
| `POST /auth/refresh` | 30 / minute per IP |
| Public invitation endpoints | 10 / minute per IP |
| `GET/POST /public/quotes/:token*` | 20 / minute per IP |
| `GET /public/pay/:token` · `POST …/order` · `POST …/verify` | 60 · 10 · 20 / minute per IP |
| Client portal write endpoints (comments, support, pay link, quote response, PDFs) | 30 / minute |
| Provider webhooks with invalid signatures | Rejected deliveries are counted per endpoint; repeated failures → `429` |

## 2. Endpoint catalog

Status: **MVP** = implemented now; **Beta** = implemented, marked Beta in the product (GitHub,
Jira, Razorpay); **Planned (Pn)** = designed only.

Permission column notation (matches `apps/api/src/core/auth/auth.decorators.ts`):
`a` + `b` = **all** required (`@RequirePermissions`); `a` | `b` = **any of** (`@RequireAnyPermission`);
"Member" = any member of the active company, only for the reviewed allow-list in
`apps/api/test/route-permissions.e2e-spec.ts`; "Auth (no company)" = `@AllowNoTenant`;
"Public" = no token; "Super admin" = `users.platform_role = SUPER_ADMIN`.

### 2.1 Auth & session

| Method | Path | Permission | Status | Notes |
|---|---|---|---|---|
| POST | `/auth/register` | Public | MVP | Creates user + company (tenant, profile, system roles, owner membership, pipeline stages, 14-day trial). Returns access token + sets refresh cookie |
| POST | `/auth/login` | Public | MVP | `LoginResponse`: `{mfaRequired:false, accessToken, expiresIn}` or `{mfaRequired:true, mfaToken}` (5-min, single purpose) |
| POST | `/auth/mfa/login` | Public (mfaToken) | MVP | `{mfaToken, code}` → tokens |
| POST | `/auth/refresh` | Cookie + `X-Splec-CSRF` | MVP | Rotates refresh token; reuse of a rotated token revokes the family |
| POST | `/auth/logout` | Cookie + `X-Splec-CSRF` | MVP | Revokes session, clears cookie |
| GET | `/auth/me` | Auth (no company) | MVP | `AuthSession`: user, tenant, membership, permissions, memberships, subscription |
| PATCH | `/auth/me` | Auth (no company) | MVP | Update own first/last name and optional `secondaryEmail` (null removes it) |
| POST | `/auth/secondary-email/test` | Auth (no company) | MVP | Sends a test message to the caller's saved secondary email (5 per 10 min). `400 NO_SECONDARY_EMAIL` when none is saved; `424` `EMAIL_NOT_CONFIGURED` / `EMAIL_DELIVERY_FAILED` (with a credential-free reason) when SMTP is off or fails |
| POST | `/auth/switch-tenant` | Auth (no company) | MVP | `{tenantId}` → new access token for that membership |
| POST | `/auth/forgot-password` | Public | MVP | Always `202` (no account enumeration) |
| POST | `/auth/reset-password` | Public (token) | MVP | Single-use hashed token; revokes all sessions |
| POST | `/auth/verify-email` | Public (token) | MVP | |
| POST | `/auth/resend-verification` | Auth (no company) | MVP | |
| POST | `/auth/change-password` | Auth (no company) | MVP | Requires current password; revokes other sessions |
| POST | `/auth/mfa/setup` | Auth (no company) | MVP | Returns otpauth URI + QR data URL; secret stored encrypted, not yet enabled |
| POST | `/auth/mfa/enable` | Auth (no company) | MVP | `{code}` confirms setup |
| POST | `/auth/mfa/disable` | Auth (no company) | MVP | `{code}` required |
| GET | `/auth/config` | Public | MVP | `{demoLoginEnabled, registrationEnabled, emailEnabled}` runtime flags for the web app |
| POST | `/auth/demo-login` | Public | MVP | Signs in to the seeded demo company — only when `DEMO_LOGIN_ENABLED=true` |
| POST | `/companies` | Auth (no company) | MVP | Create an additional company owned by the caller → `{tenantId}`; then `/auth/switch-tenant` |
| GET | `/auth/sessions` | Auth | Planned (P8) | Active sessions list |
| DELETE | `/auth/sessions/:id` | Auth | Planned (P8) | Revoke a device |
| GET | `/auth/sso/:provider` | Public | Planned (P8) | Google/Microsoft SSO |

### 2.2 Company, departments, branches, employees, invitations

| Method | Path | Permission | Status / notes |
|---|---|---|---|
| GET | `/company/profile` | `company.view` | MVP |
| PATCH | `/company/profile` | `company.manage` | MVP — includes invoice/quote prefixes and next numbers |
| GET | `/departments` | `employees.view` | MVP |
| POST | `/departments` | `departments.manage` | MVP |
| PATCH / DELETE | `/departments/:id` | `departments.manage` | MVP |
| GET | `/branches` | `company.view` | MVP |
| POST | `/branches` | `departments.manage` | MVP |
| PATCH / DELETE | `/branches/:id` | `departments.manage` | MVP |
| GET | `/employees` | `employees.view` | MVP — staff only (client portal users are excluded); filters `departmentId`, `status`, `roleId`, `q` |
| GET | `/employees/options` | any staff permission (`dashboard.view` \| `employees.view` \| `projects.view_*` \| `tasks.view_*` \| `leads.view` \| `clients.view` \| `time.track`) | MVP — active staff for pickers; never available to portal-only users |
| GET | `/employees/:membershipId` | `employees.view` | MVP — rates only with `employees.update` |
| GET | `/employees/:membershipId/workload` | `employees.view` | MVP — assigned open work vs weekly capacity |
| PATCH | `/employees/:membershipId` | `employees.update` | MVP — profile, department, designation, role (owner protections) |
| POST | `/employees/:membershipId/deactivate` | `employees.deactivate` | MVP — membership `SUSPENDED`, effective on next request |
| POST | `/employees/:membershipId/reactivate` | `employees.deactivate` | MVP |
| GET | `/employees/export` | `employees.export` | Planned (P8) |
| GET | `/invitations` | `employees.view` | MVP |
| POST | `/invitations` | `employees.invite` | MVP — returns `inviteUrl` once (copyable when SMTP is off) |
| POST | `/invitations/:id/revoke` | `employees.invite` | MVP |
| POST | `/invitations/:id/resend` | `employees.invite` | MVP — rotates token |
| GET | `/invitations/token/:token` | Public | MVP — minimal invite info (system-context lookup by hash) |
| POST | `/invitations/token/:token/accept` | Public | MVP — new user sets name/password; existing user must be signed in as the invited email. Client-portal invitations also create the `client_portal_access` link |

### 2.3 Roles

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/roles` | `roles.view` | MVP |
| GET | `/roles/permissions` | `roles.view` | MVP — catalog (`PERMISSION_GROUPS`, 77 keys) |
| POST | `/roles` | `roles.manage` | MVP |
| PATCH | `/roles/:id` | `roles.manage` | MVP — owner role immutable |
| DELETE | `/roles/:id` | `roles.manage` | MVP — custom & unused only |

### 2.4 CRM & clients

| Method | Path | Permission | Status / notes |
|---|---|---|---|
| GET | `/pipeline/stages` | `leads.view` | MVP |
| POST | `/pipeline/stages` | `leads.update` | MVP — custom stages |
| POST | `/pipeline/stages/reorder` | `leads.update` | MVP |
| PATCH / DELETE | `/pipeline/stages/:id` | `leads.update` | MVP |
| GET | `/leads` | `leads.view` | MVP — filters `stageId`, `assignedToId`, `source`, `q` |
| GET | `/leads/board` | `leads.view` | MVP — stages with their leads (max 200 per stage) |
| POST | `/leads` | `leads.create` | MVP |
| GET | `/leads/:id` | `leads.view` | MVP |
| PATCH | `/leads/:id` | `leads.update` | MVP |
| DELETE | `/leads/:id` | `leads.delete` | MVP (soft) |
| POST | `/leads/:id/move` | `leads.update` | MVP — stage/position; logs `STAGE_CHANGE` activity |
| POST | `/leads/:id/convert` | `leads.update` | MVP — new client or link to existing one; marks lead won |
| GET | `/leads/:id/duplicates` | `leads.view` | MVP — possible duplicate leads/clients |
| GET / POST | `/leads/:id/activities` | `leads.view` / `leads.update` | MVP |
| GET | `/crm/analytics` | `leads.view` | MVP — pipeline/conversion analytics |
| POST | `/leads/capture` | Public (form key) | Planned (P6) — website form capture |
| GET | `/clients` | `clients.view` | MVP |
| POST | `/clients` | `clients.create` | MVP |
| GET | `/clients/:id` | `clients.view` | MVP |
| PATCH | `/clients/:id` | `clients.update` | MVP |
| DELETE | `/clients/:id` | `clients.delete` | MVP (soft) |
| GET / POST | `/clients/:id/contacts` | `clients.view` / `clients.update` | MVP |
| PATCH / DELETE | `/clients/:id/contacts/:contactId` | `clients.update` | MVP |
| GET / POST | `/clients/:id/activities` | `clients.view` / `clients.update` | MVP |

### 2.5 Projects, milestones & development links

| Method | Path | Permission | Status / notes |
|---|---|---|---|
| GET | `/projects` | `projects.view_all` \| `projects.view_assigned` | MVP — visibility-scoped |
| GET | `/projects/summary` | `projects.view_all` \| `projects.view_assigned` | MVP |
| POST | `/projects` | `projects.create` | MVP |
| GET | `/projects/:id` | `projects.view_all` \| `projects.view_assigned` | MVP |
| PATCH | `/projects/:id` | `projects.update` (all or managed) | MVP |
| DELETE | `/projects/:id` | `projects.delete` | MVP (soft) |
| GET | `/projects/:id/health` | project view | MVP |
| GET | `/projects/:id/members` | project view | MVP |
| POST | `/projects/:id/members` | `projects.update` | MVP |
| PATCH / DELETE | `/projects/:id/members/:membershipId` | `projects.update` | MVP |
| GET | `/milestones` | project view | MVP — across visible projects |
| GET | `/projects/:id/milestones` | project view | MVP |
| POST | `/projects/:id/milestones` | `milestones.manage` | MVP |
| PATCH / DELETE | `/milestones/:id` | `milestones.manage` | MVP |
| GET | `/projects/:id/repositories` | project view | Beta — linked GitHub repositories |
| POST | `/projects/:id/repositories` | `integrations.manage` | Beta — link a repository (creates a signed GitHub webhook) |
| DELETE | `/projects/:id/repositories/:linkId` | `integrations.manage` | Beta |
| GET | `/projects/:id/ci-runs` | project view | Beta — GitHub Actions workflow runs (read-only status) |
| GET | `/projects/:id/velocity` | `tasks.view_all` \| `tasks.view_assigned` | MVP — completed points of recent sprints |

### 2.6 Tasks, sprints & releases

| Method | Path | Permission | Status / notes |
|---|---|---|---|
| GET | `/tasks` | `tasks.view_all` \| `tasks.view_assigned` | MVP — filters incl. `type` (e.g. `SUPPORT` tickets), `sprintId`, `releaseId`, key search |
| GET | `/tasks/board` | `tasks.view_all` \| `tasks.view_assigned` | MVP |
| POST | `/tasks` | `tasks.create` | MVP — number allocated from `projects.task_sequence`; optional `sprintId` also requires `sprints.manage` and creates the task in that open sprint; optional `attachmentIds` links screenshots uploaded while writing it ([§2.11b](#211b-attachments)) |
| GET | `/tasks/:id` | task view | MVP — `:id` is the task's UUID (find one by key with `GET /tasks?q=`); includes `attachments` |
| PATCH | `/tasks/:id` | `tasks.update` | MVP — incl. `clientVisible` |
| DELETE | `/tasks/:id` | `tasks.delete` | MVP (soft) |
| POST | `/tasks/:id/move` | `tasks.update` | MVP |
| GET / POST | `/tasks/:id/comments` | task view / `tasks.comment` | MVP |
| PATCH / DELETE | `/comments/:id` | `tasks.comment` | MVP — own comments |
| GET | `/tasks/:id/activity` | task view | MVP |
| POST | `/tasks/:id/dependencies` | `tasks.update` | MVP |
| DELETE | `/tasks/:id/dependencies/:dependsOnTaskId` | `tasks.update` | MVP |
| GET | `/tasks/:id/external-links` | task view | Beta — GitHub commits/PRs and Jira issue linked to the task |
| GET | `/sprints` | task view | MVP |
| GET | `/sprints/backlog` | task view | MVP — unscheduled backlog for planning |
| POST | `/sprints` | `sprints.manage` | MVP |
| GET | `/sprints/:id` | task view | MVP — board data |
| PATCH / DELETE | `/sprints/:id` | `sprints.manage` | MVP |
| POST | `/sprints/:id/tasks` | `sprints.manage` | MVP — add tasks to scope |
| DELETE | `/sprints/:id/tasks/:taskId` | `sprints.manage` | MVP |
| POST | `/sprints/:id/start` | `sprints.manage` | MVP — snapshots `committedPoints`; one active sprint per project |
| POST | `/sprints/:id/complete` | `sprints.manage` | MVP — open tasks carried over to backlog or next sprint |
| GET | `/sprints/:id/burndown` | task view | MVP — burndown & burnup series |
| GET | `/releases` | task view | MVP |
| POST | `/releases` | `releases.manage` | MVP |
| GET | `/releases/:id` | task view | MVP — tasks + generated changelog |
| PATCH / DELETE | `/releases/:id` | `releases.manage` | MVP — delete only unreleased versions |
| GET | `/releases/:id/candidates` | task view | MVP |
| POST | `/releases/:id/tasks` | `releases.manage` | MVP |
| DELETE | `/releases/:id/tasks/:taskId` | `releases.manage` | MVP |
| POST | `/releases/:id/release` | `releases.manage` | MVP — marks released, stores changelog, emits `release.released` |

### 2.7 Time tracking

| Method | Path | Permission | Status / notes |
|---|---|---|---|
| GET | `/time/entries` | `time.track` \| `time.view_all` | MVP — own entries, or everyone's with `time.view_all` |
| POST | `/time/entries` | `time.track` | MVP — manual entry (billable flag) |
| PATCH / DELETE | `/time/entries/:id` | `time.track` \| `time.view_all` | MVP — locked once the week's timesheet is submitted/approved |
| GET | `/time/timer` | `time.track` | MVP — running timer |
| POST | `/time/timer/start` | `time.track` | MVP — one running timer per user |
| POST | `/time/timer/stop` | `time.track` | MVP |
| GET | `/time/timesheets/:weekStart` | `time.track` \| `time.view_all` \| `time.approve` | MVP — week grid |
| POST | `/time/timesheets/:weekStart/submit` | `time.track` | MVP |
| GET | `/time/approvals` | `time.approve` | MVP |
| POST | `/time/timesheets/:id/approve` | `time.approve` | MVP |
| POST | `/time/timesheets/:id/reject` | `time.approve` | MVP — reason required |
| POST | `/time/timesheets/:id/reopen` | `time.track` \| `time.approve` | MVP |
| GET | `/time/reports` | `time.track` \| `time.view_all` | MVP — by project/member/task/client; amounts only when rates are visible to the caller |

### 2.8 Quotations & proposals

| Method | Path | Permission | Status / notes |
|---|---|---|---|
| GET | `/quotations` | `quotations.view` | MVP |
| GET | `/quotations/stats` | `quotations.view` | MVP — pipeline value, win rate |
| GET | `/quotations/next-number` | `quotations.create` | MVP — preview of `QT/<FY>/<seq>` |
| POST | `/quotations` | `quotations.create` | MVP — draft; server-side GST totals (same engine as invoices) |
| GET | `/quotations/:id` | `quotations.view` | MVP |
| PATCH | `/quotations/:id` | `quotations.update` | MVP — drafts only |
| DELETE | `/quotations/:id` | `quotations.delete` | MVP — drafts only (soft) |
| GET | `/quotations/:id/pdf` | `quotations.view` | MVP — server-rendered PDF (pdfmake) |
| POST | `/quotations/:id/send` | `quotations.send` | MVP — email with PDF + public approval link; status `SENT` |
| POST / DELETE | `/quotations/:id/share-link` | `quotations.send` | MVP — create/re-show or revoke the public link |
| POST | `/quotations/:id/mark` | `quotations.send` | MVP — record the client's accept/reject given offline |
| POST | `/quotations/:id/revise` | `quotations.create` | MVP — new version (`previousVersionId`), old links revoked |
| POST | `/quotations/:id/convert-to-invoice` | `quotations.send` + `invoices.create` | MVP — accepted quote → draft invoice (exactly once) |
| POST | `/quotations/:id/convert-to-project` | `quotations.send` + `projects.create` | MVP |
| GET | `/public/quotes/:token` | Public (share token) | MVP — client-safe quotation view (`/q/:token` in the SPA); 20 req/min |
| GET | `/public/quotes/:token/pdf` | Public (share token) | MVP |
| POST | `/public/quotes/:token/respond` | Public (share token) | MVP — accept/decline with name (+ reason) |

### 2.9 Invoices, payments, expenses & finance

| Method | Path | Permission | Status / notes |
|---|---|---|---|
| GET | `/invoices` | `invoices.view` | MVP |
| GET | `/invoices/stats` | `invoices.view` | MVP |
| GET | `/invoices/next-number` | `invoices.view` | MVP — preview of `<prefix>/<FY>/<seq>` |
| POST | `/invoices` | `invoices.create` | MVP — draft; server computes all totals |
| GET | `/invoices/:id` | `invoices.view` | MVP |
| PATCH / DELETE | `/invoices/:id` | `invoices.update` / `invoices.delete` | MVP — drafts only |
| POST | `/invoices/:id/issue` | `invoices.issue` | MVP — assigns `INV/2026-27/0001`-style number, snapshots seller/buyer |
| POST | `/invoices/:id/cancel` | `invoices.issue` | MVP — emits `invoice.cancelled` |
| GET | `/invoices/:id/pdf` | `invoices.view` | MVP — server-rendered PDF |
| POST | `/invoices/:id/email` | `invoices.issue` | MVP — email to client with PDF attached (requires SMTP) |
| POST | `/invoices/:id/pay-link` | `invoices.view` + (`payments.record` \| `invoices.issue`) | Beta — public Razorpay pay link `/pay/:token` |
| DELETE | `/invoices/:id/pay-links` | `invoices.view` + (`payments.record` \| `invoices.issue`) | Beta — revoke active pay links |
| GET | `/payments` | `payments.view` | MVP |
| POST | `/payments` | `payments.record` | MVP — manual payment; updates balance/status in the same tx |
| POST | `/payments/:id/refund` | `payments.refund` | MVP — **records** a refund (status `REFUNDED`); gateway refund via API is Planned |
| GET | `/expenses`, `/expenses/summary`, `/expenses/:id` | `expenses.view` | MVP — each expense includes its `attachments` (receipts) |
| POST | `/expenses` | `expenses.create` | MVP — optional `attachmentIds` links receipts uploaded first ([§2.11b](#211b-attachments)) |
| PATCH / DELETE | `/expenses/:id` | `expenses.update` / `expenses.delete` | MVP |
| POST | `/expenses/:id/approve` | `expenses.approve` | MVP |
| POST | `/expenses/:id/reject` | `expenses.approve` | MVP — `rejectionReason` |
| POST | `/expenses/:id/mark-paid` | `expenses.approve` | MVP |
| GET | `/finance/summary` | `finance.reports` | MVP — invoiced vs collected vs expenses, receivables |
| GET | `/gateways/razorpay` | `integrations.view` | Beta — mode, masked key id, webhook URL, last webhook, counts (never secrets) |
| GET | `/gateways/razorpay/orders` | `payments.view` | Beta |
| POST | `/gateways/razorpay/orders/:id/refresh` | `payments.record` | Beta — reconciliation: fetch order payments from Razorpay and record any missed capture |
| GET | `/public/pay/:token` | Public (pay token) | Beta — invoice summary for the payer; 60 req/min |
| POST | `/public/pay/:token/order` | Public (pay token) | Beta — creates/reuses a Razorpay order for the balance due; 10 req/min |
| POST | `/public/pay/:token/verify` | Public (pay token) | Beta — verifies the Checkout signature, confirms with Razorpay API, records the payment; 20 req/min |
| POST | `/webhooks/razorpay/:connectionId` | Public (Razorpay signature) | Beta — `payment.captured`, `order.paid`, `payment.failed` |
| POST | `/invoices/:id/credit-notes` | `invoices.issue` | Planned (P3 remainder) |
| — | Recurring invoices, Cashfree/Stripe, gateway refunds, e-invoicing (IRN) | — | Planned |

### 2.10 Client portal

Staff side (`portal.manage` unless noted):

| Method | Path | Permission | Status / notes |
|---|---|---|---|
| GET | `/clients/:clientId/portal-users` | `portal.manage` | MVP — portal users + pending invitations |
| POST | `/clients/:clientId/portal-users` | `portal.manage` | MVP — invite a client contact (role `client`, linked to the client) |
| DELETE | `/clients/:clientId/portal-users/:membershipId` | `portal.manage` | MVP — removes access and suspends the membership |
| POST | `/clients/:clientId/portal-invitations/:invitationId/resend` | `portal.manage` | MVP |
| DELETE | `/clients/:clientId/portal-invitations/:invitationId` | `portal.manage` | MVP |
| GET | `/portal-admin/clients` | `portal.manage` | MVP — portal settings overview |
| GET | `/portal-admin/projects` | `portal.manage` \| `projects.update` | MVP |
| PATCH | `/portal-admin/projects/:id` | `projects.update` | MVP — `clientPortalVisible` |
| GET | `/portal-admin/tasks/:id` | `tasks.update` \| `portal.manage` | MVP |
| PATCH | `/portal-admin/tasks/:id` | `tasks.update` | MVP — `clientVisible` |
| GET | `/portal-admin/tasks/:id/comments` | task view | MVP — client-visible conversation |
| POST | `/portal-admin/tasks/:id/comments` | `tasks.comment` | MVP — reply visible to the client |

Client side (all `portal.access`, scoped to the caller's client; write endpoints 30 req/min):

| Method | Path | Notes |
|---|---|---|
| GET | `/portal/me` | Client, company and contact info |
| GET | `/portal/activity` | Client-safe activity feed |
| GET | `/portal/projects`, `/portal/projects/:id` | Client-visible projects, milestones, progress |
| GET | `/portal/tasks/:id` | Client-visible task with non-internal comments |
| POST | `/portal/tasks/:id/comments` | Client comment (emits `portal.comment_added`) |
| GET / POST | `/portal/support` | List / raise support requests (created as `SUPPORT` tasks; `portal.support_requested`) |
| GET | `/portal/invoices`, `/portal/invoices/:id`, `/portal/invoices/:id/pdf` | Own issued invoices |
| POST | `/portal/invoices/:id/pay-link` | "Pay now" → pay link (Razorpay, Beta) |
| GET | `/portal/payments` | Own payments |
| GET | `/portal/quotations`, `/portal/quotations/:id`, `/portal/quotations/:id/pdf` | Own sent quotations |
| POST | `/portal/quotations/:id/respond` | Accept / decline |

Planned (P5 remainder): portal documents, client feedback/CSAT.

### 2.11 Dashboard, notifications, audit, search

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/dashboard/summary` | `dashboard.view` | MVP — KPI groups only for permitted modules; each KPI carries its period |
| GET / PUT | `/dashboard/layout` | `dashboard.view` | MVP — stored on `memberships.dashboard_layout` |
| GET | `/notifications` | Member | MVP — own only |
| GET | `/notifications/unread-count` | Member | MVP |
| POST | `/notifications/:id/read` | Member | MVP |
| POST | `/notifications/read-all` | Member | MVP |
| DELETE | `/notifications/:id` | Member | MVP |
| GET | `/audit-logs` | `audit.view` | MVP |
| GET | `/audit-logs/filters` | `audit.view` | MVP |
| GET | `/search?q=` | Member (results permission-filtered) | MVP |

### 2.11a Ideas

The directors' discussion board ([09-module-specs.md §25](09-module-specs.md#25-ideas)). Where the
notes say "author", others need `ideas.manage` (`403 IDEA_EDIT_FORBIDDEN` / `IDEA_GROUP_FORBIDDEN`).

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/idea-groups` | `ideas.view` | MVP — groups with idea counts, plus `totalIdeas` and `ungroupedIdeas` |
| POST | `/idea-groups` | `ideas.contribute` | MVP — name unique per company, ignoring case (`409 IDEA_GROUP_EXISTS`) |
| PATCH / DELETE | `/idea-groups/:id` | `ideas.contribute` | MVP — creator; deleting keeps the ideas, without a group |
| GET | `/ideas?q=&groupId=&sort=` | `ideas.view` | MVP — most recent activity first; `groupId=none` for ideas without a group; `q` searches title and text |
| POST | `/ideas` | `ideas.contribute` | MVP — `{ title, body (markdown, ≤ 100,000 chars), groupId? }`; publishes `idea.created` |
| GET | `/ideas/:id` | `ideas.view` | MVP |
| PATCH | `/ideas/:id` | `ideas.contribute` | MVP — author; send `baseUpdatedAt` (the `updatedAt` you started from): `409 IDEA_CHANGED` if someone saved since |
| DELETE | `/ideas/:id` | `ideas.contribute` | MVP — author; deletes its comments and images |
| GET | `/ideas/:id/comments` | `ideas.view` | MVP — oldest first; `anchor` marks a thread on a passage, `parentId` a reply |
| POST | `/ideas/:id/comments` | `ideas.contribute` | MVP — `{ body }`, `{ body, anchor: { quote, prefix, suffix, start? } }` or `{ body, parentId }` (a reply reopens a resolved thread); publishes `idea.commented` |
| PATCH | `/idea-comments/:id` | `ideas.contribute` | MVP — the comment's author only (`403 COMMENT_EDIT_FORBIDDEN`) |
| DELETE | `/idea-comments/:id` | `ideas.contribute` | MVP — author or `ideas.manage`; a thread's first comment takes its replies |
| POST | `/idea-comments/:id/resolve` · `/idea-comments/:id/reopen` | `ideas.contribute` | MVP — threads on a passage only (`400 NOT_A_THREAD`) |
| POST | `/idea-images` | `ideas.contribute` | MVP — multipart `file`; PNG, JPEG, WebP or GIF judged by the bytes (never SVG; `400 UNSUPPORTED_IMAGE`), ≤ 5 MB (`413`), counted in the company's file storage (`413 STORAGE_FULL`, [§2.11b](#211b-attachments)); returns `{ id, url }` for the markdown |
| GET | `/idea-images/:id` | `ideas.view` | MVP — `Cache-Control: private, max-age=31536000, immutable`; the web app fetches it with the bearer token |

### 2.11b Attachments

Screenshots on tickets, receipts on expenses, and photos, invoices and warranty cards on assets (staff only; the
client portal never shows them). Files are stored in PostgreSQL with the company's data (`attachments`, forced RLS). Together with idea images and documents
they count toward the company's **file storage**: the smaller of `FILE_STORAGE_LIMIT_MB` (500 MB by default) and the plan's
`storageGb`. An upload that would go over it gets `413 STORAGE_FULL`.

| Method | Path | Permission | Status |
|---|---|---|---|
| POST | `/attachments?taskId=` · `?expenseId=` · `?assetId=` | any of `tasks.create`, `tasks.update`, `tasks.comment`, `expenses.create`, `expenses.update`, `assets.manage` | MVP — multipart `file`; PNG, JPEG, WebP, GIF or PDF judged by the bytes (`400 UNSUPPORTED_FILE`), ≤ 10 MB (`413`), up to 30 per item (`409 TOO_MANY_ATTACHMENTS`). A ticket needs `tasks.update` or `tasks.comment` and must be visible to the uploader; an expense needs `expenses.update`, or `expenses.create` for one's own expense until it is approved; an asset needs `assets.manage`. Without an id the file waits (visible only to its uploader, removed after 24 h) for the new item's `attachmentIds` (`400 INVALID_ATTACHMENT` for anyone else's). Tickets record `ATTACHMENT_ADDED` in their activity; expenses and assets write `expense.attachment_added` / `asset.attachment_added` to the audit log |
| GET | `/attachments/:id` | any of `tasks.view_all`, `tasks.view_assigned`, `expenses.view`, `assets.view` | MVP — the file, for anyone who can see its ticket, expense or asset (`404` otherwise); `Content-Disposition: inline` with the original name, `Cache-Control: private, max-age=31536000, immutable`; the web app fetches it with the bearer token |
| DELETE | `/attachments/:id` | as for upload | MVP — the uploader or a ticket editor (`403 ATTACHMENT_DELETE_FORBIDDEN`) or expense editor; receipts on approved or paid expenses only by the company owner (`409 EXPENSE_LOCKED`). Deleting a ticket, an expense or an asset deletes its files |

### 2.11c Assets

Company equipment for the directors ([09-module-specs.md §26](09-module-specs.md#26-assets)). Tags
(`AST-0001`) come from a per-company counter, so a deleted asset's tag is never reused. Assets go to
active staff members only (`400 INVALID_MEMBER` for client-portal users and other companies' members).

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/assets?q=&category=&status=&assignedToId=&warranty=&sort=` | `assets.view` | MVP — newest first; `q` searches name, tag (`AST-0002` or `2`), brand, model, serial number, location, vendor and the holder's name; `assignedToId=none` for assets nobody has; `warranty=expiring` (ends within 30 days) or `expired`, counting only assets still owned |
| GET | `/assets/summary` | `assets.view` | MVP — counts by status and category, purchase value of assets still owned (not retired or lost, company currency), warranties ending within 30 days or over |
| POST | `/assets` | `assets.manage` | MVP — `{ name, category, status?, brand?, model?, serialNumber?, location?, purchaseDate?, purchaseCost?, currency?, vendor?, warrantyUntil?, notes?, assignedToId?, attachmentIds? }`; with `assignedToId` it starts with that person (history row from today); `status` is `IN_STOCK`, `IN_REPAIR`, `RETIRED` or `LOST` |
| GET | `/assets/:id` | `assets.view` | MVP — with `assignments` (newest first) and `attachments` |
| PATCH | `/assets/:id` | `assets.manage` | MVP — any field above except the holder and files; changing `status` while someone has it: `409 ASSET_ASSIGNED` |
| DELETE | `/assets/:id` | `assets.manage` | MVP — deletes its history and files (retire it to keep the record) |
| POST | `/assets/:id/assign` | `assets.manage` | MVP — `{ membershipId, assignedOn?, note? }`; ends the current holder's assignment on that date (a handover); `409 ALREADY_ASSIGNED`, `409 ASSET_UNAVAILABLE` (retired or lost), `400 INVALID_DATE` (before the current holder got it) |
| POST | `/assets/:id/return` | `assets.manage` | MVP — `{ status = IN_STOCK, returnedOn?, note? }`; `409 NOT_ASSIGNED` |

Every change is in the audit log (`asset.created`, `asset.updated`, `asset.deleted`, `asset.assigned`,
`asset.returned`, `asset.attachment_added`, `asset.attachment_removed`).

### 2.11d Documents

The company's document library for the directors ([09-module-specs.md §15](09-module-specs.md#15-documents)):
files with every version kept, and links to documents kept elsewhere, in nested folders. Files are stored in
PostgreSQL and count toward the company's file storage ([§2.11b](#211b-attachments)).

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/document-folders` | `documents.view` | MVP — every folder (flat, with `parentId`, `documentCount`, `folderCount`) |
| POST | `/document-folders` | `documents.manage` | MVP — `{ name, parentId? }`; names unique in their folder, ignoring case (`409 FOLDER_EXISTS`); up to 6 levels (`400 FOLDER_TOO_DEEP`) |
| PATCH / DELETE | `/document-folders/:id` | `documents.manage` | MVP — rename `{ name }`; delete only when empty (`409 FOLDER_NOT_EMPTY`) |
| GET | `/documents?folderId=&q=&clientId=&projectId=&kind=&sort=` | `documents.view` | MVP — `folderId=root` for the top level; without `folderId` it searches every folder; `q` matches name, description, file name and link address |
| POST | `/documents?folderId=&clientId=&projectId=` | `documents.manage` | MVP — multipart `file`, ≤ 10 MB (`413`): PDF, images, Word/Excel/PowerPoint (also legacy .doc/.xls/.ppt), OpenDocument, ZIP, TXT/CSV/MD, judged by the bytes (`400 UNSUPPORTED_FILE`); `413 STORAGE_FULL`; the name comes from the file name |
| POST | `/documents/links` | `documents.manage` | MVP — `{ name, url (http/https), description?, folderId?, clientId?, projectId? }` |
| GET | `/documents/:id` | `documents.view` | MVP — with `versions` (newest first) |
| PATCH | `/documents/:id` | `documents.manage` | MVP — `{ name?, description?, folderId?, clientId?, projectId?, url? }` (moving: `folderId`, `null` for the top level; `url` for links only, `400 NOT_A_LINK`) |
| DELETE | `/documents/:id` | `documents.manage` | MVP — with every version |
| POST | `/documents/:id/versions?note=` | `documents.manage` | MVP — multipart `file`, same rules as an upload; links: `409 NOT_A_FILE` |
| DELETE | `/documents/:id/versions/:number` | `documents.manage` | MVP — an older version, to free space; the latest: `409 CURRENT_VERSION` |
| GET | `/documents/:id/file?version=` | `documents.view` | MVP — the latest version unless `version` is given; PDFs and images `inline`, everything else `attachment`; `Cache-Control: private, max-age=31536000, immutable` with a version number, `private, no-cache` without |

Every change is in the audit log (`document.uploaded`, `document.link_added`, `document.updated`,
`document.version_added`, `document.version_deleted`, `document.deleted`, `document_folder.created`,
`document_folder.renamed`, `document_folder.deleted`).

### 2.12 Integrations & webhooks

| Method | Path | Permission | Status / notes |
|---|---|---|---|
| GET | `/integrations/catalog` | `integrations.view` | MVP — `INTEGRATION_PROVIDERS` + connection state |
| GET | `/integrations/connections` | `integrations.view` | MVP — never includes credentials |
| POST | `/integrations/:provider/connect` | `integrations.manage` | MVP — token/API-key connectors: `github` (fine-grained PAT), `jira` (site + email + API token), `razorpay` (key id/secret + webhook secret); credentials validated then encrypted |
| DELETE | `/integrations/connections/:id` | `integrations.manage` | MVP — disconnect, wipe credentials (provider-side webhooks removed best-effort) |
| GET | `/integrations/github/status`, `/repos`, `/links`, `/events` | `integrations.view` | Beta |
| POST | `/webhooks/github/:repositoryLinkId` | Public (`X-Hub-Signature-256`) | Beta — push, pull_request, workflow_run |
| GET | `/integrations/jira/status`, `/projects`, `/imports` | `integrations.view` | Beta |
| POST | `/integrations/jira/import` | `integrations.manage` | Beta — import selected Jira projects/issues |
| POST | `/integrations/jira/sync` | `integrations.manage` | Beta — incremental re-sync of imported projects |
| GET | `/integrations/:provider/authorize`, `/integrations/oauth/callback` | `integrations.manage` / Public (state) | Planned (P6) — OAuth 2.0 |
| GET/POST/DELETE | `/api-keys[/:id]` | `integrations.manage` | Planned (P6) |
| GET | `/webhooks` | `webhooks.manage` | MVP |
| POST | `/webhooks` | `webhooks.manage` | MVP — secret returned once |
| PATCH / DELETE | `/webhooks/:id` | `webhooks.manage` | MVP |
| POST | `/webhooks/:id/rotate-secret` | `webhooks.manage` | MVP |
| POST | `/webhooks/:id/test` | `webhooks.manage` | MVP |
| GET | `/webhooks/:id/deliveries` | `webhooks.manage` | MVP |

### 2.13 Subscription, plans, platform admin & health

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/subscription/storage` | `subscription.view` \| `documents.view` | MVP — the company's file storage (one allowance shared by everyone): `used`, `left`, `limit`, `limitSource` (`plan` or `server`), `planLimit`, `byArea` (documents, ideas, tickets, expenses, assets, unsaved uploads) and `byPerson` (top 10 uploaders) |
| GET | `/subscription` | `subscription.view` | MVP — plan, status, trial end, usage vs limits (client portal users don't count as seats); `usage.storage` is file storage in bytes |
| GET | `/plans` | Auth (no company) | MVP — public plans |
| POST | `/subscription/change-plan` | `subscription.manage` | MVP — records the plan change; paid plans return `402 PAYMENT_REQUIRED` until SaaS billing ships (P8) |
| POST | `/subscription/checkout`, `/billing/webhooks/:provider` | — | Planned (P8) |
| GET | `/platform/overview` | Super admin | MVP — aggregate counts only |
| GET | `/platform/tenants` | Super admin | MVP — metadata + counts |
| PATCH | `/platform/tenants/:id` | Super admin | MVP — status; audited in `platform_audit_logs` |
| GET | `/platform/plans` | Super admin | MVP |
| PATCH | `/platform/plans/:id` | Super admin | MVP |
| GET | `/platform/audit-logs` | Super admin | MVP |
| GET | `/health` | Public | MVP |

## 3. Example

```http
POST /api/v1/invoices HTTP/1.1
Authorization: Bearer eyJhbGciOiJIUzI1NiJ9...
Content-Type: application/json

{
  "clientId": "0193a5d8-…",
  "projectId": "0193a5e1-…",
  "issueDate": "2026-12-07",
  "dueDate": "2026-12-22",
  "taxMode": "INTRA_STATE",
  "items": [
    { "description": "Website development – Phase 1", "hsnSac": "998314",
      "quantity": 1, "unitPrice": "100000.00", "discountPercent": 0, "taxRate": 18 }
  ]
}
```

```json
{
  "id": "0193a6…",
  "number": null,
  "status": "DRAFT",
  "currency": "INR",
  "taxMode": "INTRA_STATE",
  "subtotal": "100000.00",
  "discountTotal": "0.00",
  "taxableAmount": "100000.00",
  "cgstTotal": "9000.00",
  "sgstTotal": "9000.00",
  "igstTotal": "0.00",
  "taxTotal": "18000.00",
  "total": "118000.00",
  "amountPaid": "0.00",
  "balanceDue": "118000.00"
}
```

(Drafts carry a provisional `DRAFT-…` number; the final number — `{invoice_prefix}/{fiscal year}/{seq}`,
e.g. `INV/2026-27/0001` — is assigned on issue so numbering has no gaps from deleted drafts.
Quotations use the same scheme with `quote_prefix` / `quote_next_number`, e.g. `QT/2026-27/0001`.)

## 4. Domain events

Published through the transactional outbox (`outbox_events`); delivered to internal consumers and
to outgoing webhooks subscribed to the event type. Envelope (`DomainEventEnvelope`):

```ts
interface DomainEventEnvelope<T> {
  id: string;            // UUIDv7 = outbox_events.id; idempotency key for consumers
  type: DomainEventType; // e.g. "task.status_changed"
  tenantId: string;
  occurredAt: string;    // ISO-8601 UTC
  actorUserId?: string | null;
  data: T;
}
```

Payload (`data`) — main fields (indicative; the publishing service is authoritative). IDs are UUIDs,
money is decimal strings. Events carry identifiers and the fields needed to react, not full
records; consumers fetch more within the tenant if needed.

| Event | `data` shape |
|---|---|
| `tenant.created` | `{ tenantId, name, slug, ownerUserId, planKey }` |
| `member.invited` | `{ invitationId, email, roleKey, clientId? }` (`clientId` for client-portal invites) |
| `member.joined` | `{ membershipId, userId, roleKey, invitationId? }` |
| `member.removed` | `{ membershipId, userId, reason: "deactivated" \| "removed" }` |
| `lead.created` | `{ leadId, title, stageId, assignedToId?, source, budget?, currency }` |
| `lead.stage_changed` | `{ leadId, fromStageId, toStageId, toStageType: "OPEN" \| "WON" \| "LOST" }` |
| `lead.converted` | `{ leadId, clientId }` |
| `client.created` | `{ clientId, name, type, convertedFromLeadId? }` |
| `project.created` | `{ projectId, code, name, clientId?, managerId? }` |
| `project.updated` | `{ projectId, changedFields: string[] }` |
| `project.status_changed` | `{ projectId, from: ProjectStatus, to: ProjectStatus }` |
| `project.completed` | `{ projectId, completedAt }` |
| `milestone.completed` | `{ milestoneId, projectId, name, amount? }` |
| `task.created` | `{ taskId, key, projectId, type, priority, assigneeId?, reporterId? }` |
| `task.updated` | `{ taskId, key, title, type, projectId, assigneeMembershipId?, reporterMembershipId?, changes: { [field]: { from, to } \| { changed: true } } }`. One event per task save or board move that changed something (`status` and `assignee` appear in `changes` next to the edited fields), published alongside `task.status_changed` / `task.assigned`. Drives the ticket email. Endpoints subscribed to `*` receive it. |
| `task.assigned` | `{ taskId, key, projectId, fromAssigneeId?, toAssigneeId? }` |
| `task.status_changed` | `{ taskId, key, projectId, from: TaskStatus, to: TaskStatus }` |
| `task.completed` | `{ taskId, key, projectId, completedAt }` |
| `task.commented` | `{ taskId, key, commentId, authorId, mentions: string[] }` |
| `invoice.created` | `{ invoiceId, clientId, projectId?, total, currency }` |
| `invoice.issued` | `{ invoiceId, invoiceNumber, clientId, total, currency, … }` |
| `invoice.cancelled` | `{ invoiceId, invoiceNumber, clientId, total, … }` |
| `invoice.overdue` | `{ invoiceId, number, clientId, balanceDue, dueDate, daysOverdue }` |
| `payment.received` | `{ paymentId, invoiceId, invoiceNumber, amount, currency, clientId, gateway }` |
| `payment.failed` | `{ gateway, paymentOrderId, gatewayOrderId, gatewayPaymentId?, invoiceId, invoiceNumber, clientId, amount, currency, method?, errorCode?, reason? }` (Razorpay `payment.failed` webhook) |
| `payment.refunded` | `{ paymentId, receiptNumber, invoiceId?, invoiceNumber?, clientId?, amount, currency, reason?, refundedById, refundedByName }` |
| `expense.created` | `{ expenseId, category, amount, currency, projectId? }` |
| `expense.approved` / `expense.rejected` | `{ expenseId, description, category, amount, currency, projectId?, submittedById, decidedById, decidedByName, reason? }` |
| `quotation.created` | `{ quotationId, number, title, clientId, … }` (also on revise) |
| `quotation.sent` | `{ quotationId, number, clientId, total, … }` |
| `quotation.accepted` / `quotation.rejected` | `{ quotationId, number, clientId, total, currency, respondedByName, reason?, via: "link" \| "portal" \| "staff", actorMembershipId? }` |
| `quotation.converted` | `{ quotationId, number, clientId, target: "invoice" \| "project", invoiceId? / projectId? }` |
| `timesheet.submitted` | `{ timesheetId, membershipId, weekStart, totalMinutes, … }` |
| `timesheet.approved` / `timesheet.rejected` | `{ timesheetId, membershipId, weekStart, totalMinutes, reason? }` |
| `sprint.started` | `{ sprintId, name, projectId, projectCode, startDate, endDate, committedPoints, taskCount, actorMembershipId }` |
| `sprint.completed` | `{ sprintId, name, projectId, projectCode, …completion summary, movedToSprintId?, actorMembershipId }` |
| `release.released` | `{ releaseId, name, version, projectId, … }` |
| `portal.support_requested` | `{ taskId, key, title, projectId, clientId, priority }` |
| `portal.comment_added` | `{ taskId, key, title, projectId, clientId, commentId }` |
| `idea.created` | `{ ideaId, title, group?, description (excerpt), authorMembershipId, actorMembershipId }` |
| `idea.commented` | `{ ideaId, commentId, threadId?, kind: "comment" \| "text" \| "reply", title, group?, quote?, comment (excerpt), authorMembershipId (the idea's author), actorMembershipId }` |
| `integration.connected` | `{ connectionId, provider }` |
| `integration.error` | `{ connectionId, provider, error }` |
| `integration.disconnected` | `{ connectionId, provider, revoked: boolean }` |

## 5. Outgoing webhooks

Each delivery is an HTTP `POST` of the event envelope as JSON with headers:

| Header | Value |
|---|---|
| `Content-Type` | `application/json` |
| `User-Agent` | `Elqyra-Webhooks/1.0` |
| `X-Elqyra-Event` | event type, e.g. `invoice.issued` |
| `X-Elqyra-Delivery` | `webhook_deliveries.id` (unique per endpoint + event) |
| `X-Elqyra-Signature` | `t=<unix seconds>,v1=<hex(HMAC_SHA256(secret, t + "." + rawBody))>` |

Delivery rules: 10-s timeout; 2xx = success; otherwise retried with exponential backoff
(≈ 1 min, 5 min, 30 min, 2 h, 6 h …) up to N attempts, then `FAILED`. Redirects are not followed.
Target URLs resolving to private/loopback/link-local ranges are rejected (SSRF protection) outside
development. The same event is never delivered twice to an endpoint as a *new* delivery
(`UNIQUE(endpoint_id, event_id)`); retries reuse the same `X-Elqyra-Delivery` id — receivers should
de-duplicate on it.

### Verifying a signature (Node.js)

```js
import crypto from 'node:crypto';
import express from 'express';

const app = express();
const SECRET = process.env.ELQYRA_WEBHOOK_SECRET; // shown once when the endpoint was created
const TOLERANCE_SECONDS = 300;

app.post('/elqyra-webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const header = req.get('X-Elqyra-Signature') ?? '';
  const parts = Object.fromEntries(header.split(',').map((kv) => kv.split('=', 2)));
  const t = Number(parts.t);
  const received = parts.v1 ?? '';

  if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > TOLERANCE_SECONDS) {
    return res.status(400).send('stale or missing timestamp'); // replay protection
  }

  const expected = crypto
    .createHmac('sha256', SECRET)
    .update(`${t}.${req.body.toString('utf8')}`) // raw body bytes, not re-serialized JSON
    .digest('hex');

  const ok =
    received.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(received, 'hex'), Buffer.from(expected, 'hex'));
  if (!ok) return res.status(401).send('invalid signature');

  const deliveryId = req.get('X-Elqyra-Delivery');
  // if (alreadyProcessed(deliveryId)) return res.sendStatus(200);  // idempotency
  const event = JSON.parse(req.body.toString('utf8'));
  console.log('Elqyra event', event.type, event.id, deliveryId);
  res.sendStatus(200); // respond fast; do heavy work asynchronously
});

app.listen(4000);
```
