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
| `Idempotency-Key: <uuid>` | **Planned (P3)** on payment-creating endpoints (gateway orders, manual payment recording). Same key + same body within 24 h returns the original response; same key + different body → `409 IDEMPOTENCY_KEY_REUSED`. |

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
| 409 | `CONFLICT`, `DUPLICATE` (unique constraint), `EMAIL_TAKEN`, module-specific state conflicts |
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

## 2. Endpoint catalog

Status: **MVP** = implemented now; **Planned (Pn)** = designed only. Permission column lists the
required key(s) (*any of*); "Auth" = any authenticated user; "Public" = no token;
"Super admin" = `users.platform_role = SUPER_ADMIN`.

### 2.1 Auth & session

| Method | Path | Permission | Status | Notes |
|---|---|---|---|---|
| POST | `/auth/register` | Public | MVP | Creates user + company (tenant, profile, system roles, owner membership, pipeline stages, 14-day trial). Returns access token + sets refresh cookie |
| POST | `/auth/login` | Public | MVP | `LoginResponse`: `{mfaRequired:false, accessToken, expiresIn}` or `{mfaRequired:true, mfaToken}` (5-min, single purpose) |
| POST | `/auth/mfa/login` | Public (mfaToken) | MVP | `{mfaToken, code}` → tokens |
| POST | `/auth/refresh` | Cookie + `X-Splec-CSRF` | MVP | Rotates refresh token; reuse of a rotated token revokes the family |
| POST | `/auth/logout` | Cookie + `X-Splec-CSRF` | MVP | Revokes session, clears cookie |
| GET | `/auth/me` | Auth | MVP | `AuthSession`: user, tenant, membership, permissions, memberships, subscription |
| PATCH | `/auth/me` | Auth | MVP | Update own first/last name |
| POST | `/auth/switch-tenant` | Auth | MVP | `{tenantId}` → new access token for that membership |
| POST | `/auth/forgot-password` | Public | MVP | Always `202` (no account enumeration) |
| POST | `/auth/reset-password` | Public (token) | MVP | Single-use hashed token; revokes all sessions |
| POST | `/auth/verify-email` | Public (token) | MVP | |
| POST | `/auth/resend-verification` | Auth | MVP | |
| POST | `/auth/change-password` | Auth | MVP | Requires current password; revokes other sessions |
| POST | `/auth/mfa/setup` | Auth | MVP | Returns otpauth URI + QR data URL; secret stored encrypted, not yet enabled |
| POST | `/auth/mfa/enable` | Auth | MVP | `{code}` confirms setup |
| POST | `/auth/mfa/disable` | Auth | MVP | `{code}` required |
| GET | `/auth/config` | Public | MVP | `{demoLoginEnabled, registrationEnabled, emailEnabled}` runtime flags for the web app |
| POST | `/auth/demo-login` | Public | MVP | Signs in to the seeded demo company (`tenants.is_demo`) — only when `DEMO_LOGIN_ENABLED=true` |
| POST | `/companies` | Auth (no company required) | MVP | Create an additional company owned by the caller → `{tenantId}`; then `/auth/switch-tenant` |
| GET | `/auth/sessions` | Auth | Planned (P8) | Active sessions list |
| DELETE | `/auth/sessions/:id` | Auth | Planned (P8) | Revoke a device |
| GET | `/auth/sso/:provider` | Public | Planned (P8) | Google/Microsoft SSO |

### 2.2 Company, departments, employees, invitations

| Method | Path | Permission | Status |
|---|---|---|---|
| POST | `/companies` | Auth | MVP — create additional company; caller becomes owner |
| GET | `/company/profile` | `company.view` | MVP |
| PATCH | `/company/profile` | `company.manage` | MVP |
| GET | `/departments` | `employees.view`, `departments.manage` | MVP |
| POST | `/departments` | `departments.manage` | MVP |
| PATCH | `/departments/:id` | `departments.manage` | MVP |
| DELETE | `/departments/:id` | `departments.manage` | MVP |
| GET/POST/PATCH/DELETE | `/branches[/:id]` | `departments.manage` | Planned (P2 remainder) |
| GET | `/employees` | `employees.view` | MVP — filters: `departmentId`, `status`, `roleId`, `q` |
| GET | `/employees/:membershipId` | `employees.view` | MVP — rates only with `employees.update` |
| PATCH | `/employees/:membershipId` | `employees.update` | MVP — profile, department, designation, role (owner protections) |
| POST | `/employees/:membershipId/deactivate` | `employees.deactivate` | MVP — membership `SUSPENDED`, sessions for tenant invalidated |
| POST | `/employees/:membershipId/reactivate` | `employees.deactivate` | MVP |
| GET | `/employees/export` | `employees.export` | Planned (P8) |
| GET | `/invitations` | `employees.invite` | MVP |
| POST | `/invitations` | `employees.invite` | MVP — returns `inviteUrl` once (copyable when SMTP is off) |
| POST | `/invitations/:id/revoke` | `employees.invite` | MVP |
| POST | `/invitations/:id/resend` | `employees.invite` | MVP — rotates token |
| GET | `/invitations/token/:token` | Public | MVP — minimal invite info (system-context lookup by hash) |
| POST | `/invitations/token/:token/accept` | Public or Auth | MVP — new user sets name/password; existing user must be signed in as the invited email |

### 2.3 Roles

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/roles` | `roles.view` | MVP |
| GET | `/roles/permissions` | `roles.view` | MVP — catalog (`PERMISSION_GROUPS`) |
| POST | `/roles` | `roles.manage` | MVP |
| PATCH | `/roles/:id` | `roles.manage` | MVP — owner role immutable |
| DELETE | `/roles/:id` | `roles.manage` | MVP — custom & unused only |

### 2.4 CRM & clients

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/pipeline/stages` | `leads.view` | MVP |
| POST/PATCH/DELETE | `/pipeline/stages[/:id]` | `leads.update` + `company.manage` | Planned (P2 remainder) — custom stages |
| GET | `/leads` | `leads.view` | MVP — filters `stageId`, `assignedToId`, `source`, `q` |
| POST | `/leads` | `leads.create` | MVP |
| GET | `/leads/:id` | `leads.view` | MVP |
| PATCH | `/leads/:id` | `leads.update` | MVP |
| DELETE | `/leads/:id` | `leads.delete` | MVP (soft) |
| POST | `/leads/:id/move` | `leads.update` | MVP — `{stageId, position, lostReason?}`; logs `STAGE_CHANGE` activity |
| POST | `/leads/:id/convert` | `leads.update` + `clients.create` | MVP — creates client (+ primary contact), marks lead won, links both ways |
| GET | `/leads/:id/activities` | `leads.view` | MVP |
| POST | `/leads/:id/activities` | `leads.update` | MVP |
| POST | `/leads/capture` | Public (form key) | Planned (P6) — website form capture |
| GET | `/clients` | `clients.view` | MVP |
| POST | `/clients` | `clients.create` | MVP |
| GET | `/clients/:id` | `clients.view` | MVP |
| PATCH | `/clients/:id` | `clients.update` | MVP |
| DELETE | `/clients/:id` | `clients.delete` | MVP (soft; blocked if issued invoices exist) |
| GET | `/clients/:id/contacts` | `clients.view` | MVP |
| POST | `/clients/:id/contacts` | `clients.update` | MVP |
| PATCH/DELETE | `/clients/:id/contacts/:contactId` | `clients.update` | Planned (P2 remainder) |

### 2.5 Projects & milestones

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/projects` | `projects.view_all`, `projects.view_assigned` | MVP — visibility-scoped |
| POST | `/projects` | `projects.create` | MVP |
| GET | `/projects/:id` | `projects.view_all`, `projects.view_assigned` | MVP |
| PATCH | `/projects/:id` | `projects.update` (all or managed) | MVP |
| DELETE | `/projects/:id` | `projects.delete` | MVP (soft) |
| GET | `/projects/:id/health` | view (as above) | MVP — schedule, overdue tasks, milestone slippage, budget vs expenses |
| GET | `/projects/:id/members` | view | MVP |
| POST | `/projects/:id/members` | `projects.update` (managed) | MVP |
| DELETE | `/projects/:id/members/:membershipId` | `projects.update` (managed) | MVP |
| GET | `/projects/:id/milestones` | view | MVP |
| POST | `/projects/:id/milestones` | `milestones.manage` | MVP |
| PATCH | `/milestones/:id` | `milestones.manage` | MVP |
| DELETE | `/milestones/:id` | `milestones.manage` | MVP |
| GET/POST/PATCH | `/projects/:id/sprints`, `/sprints/:id` | `tasks.update` | Planned (P4) |

### 2.6 Tasks

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/tasks` | `tasks.view_all`, `tasks.view_assigned` | MVP — filters `projectId`, `status`, `assigneeId`, `type`, `priority`, `milestoneId`, `q` (incl. key `SPL-42`) |
| POST | `/tasks` | `tasks.create` | MVP — allocates `number` from `projects.task_sequence` atomically |
| GET | `/tasks/:id` | view | MVP — `:id` accepts UUID or key |
| PATCH | `/tasks/:id` | `tasks.update` | MVP |
| DELETE | `/tasks/:id` | `tasks.delete` | MVP (soft) |
| POST | `/tasks/:id/move` | `tasks.update` | MVP — `{status, position}` (board drag) |
| GET | `/tasks/:id/comments` | view | MVP |
| POST | `/tasks/:id/comments` | `tasks.comment` | MVP |
| GET | `/tasks/:id/activity` | view | MVP |
| POST/DELETE | `/tasks/:id/dependencies` | `tasks.update` | Planned (P4) |
| POST | `/tasks/:id/time-entries` | `tasks.update` | Planned (P4) |

### 2.7 Finance

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/invoices` | `invoices.view` | MVP — filters `status`, `clientId`, `projectId`, `from`, `to` |
| POST | `/invoices` | `invoices.create` | MVP — draft; server computes all totals |
| GET | `/invoices/:id` | `invoices.view` | MVP |
| PATCH | `/invoices/:id` | `invoices.update` | MVP — drafts only (`409 INVOICE_NOT_DRAFT`) |
| DELETE | `/invoices/:id` | `invoices.delete` | MVP — drafts only |
| POST | `/invoices/:id/issue` | `invoices.issue` | MVP — assigns number `{prefix}-{next}` atomically, snapshots seller/buyer |
| POST | `/invoices/:id/cancel` | `invoices.issue` | MVP — only if no payments recorded |
| GET | `/invoices/:id/pdf` | `invoices.view` | Planned (P3) |
| POST | `/invoices/:id/send` | `invoices.issue` | Planned (P3) — email to client |
| POST | `/invoices/:id/payment-link` | `invoices.issue` | Planned (P3) — gateway order |
| GET | `/payments` | `payments.view` | MVP |
| POST | `/payments` | `payments.record` | MVP — manual payment; updates `amount_paid`, `balance_due`, status (`PARTIALLY_PAID`/`PAID`) in the same tx |
| POST | `/payments/:id/refund` | `payments.refund` | Planned (P3) |
| POST | `/payments/webhooks/:gateway/:connectionToken` | Public (signature) | Planned (P3) |
| GET | `/expenses` | `expenses.view` | MVP |
| POST | `/expenses` | `expenses.create` | MVP |
| PATCH | `/expenses/:id` | `expenses.update` | MVP (not after approval) |
| DELETE | `/expenses/:id` | `expenses.delete` | MVP |
| POST | `/expenses/:id/approve` | `expenses.approve` | MVP |
| POST | `/expenses/:id/reject` | `expenses.approve` | MVP |
| GET/POST/PATCH | `/quotations[/:id]`, `POST /quotations/:id/convert` | `invoices.*` | Planned (P3) |
| GET | `/finance/reports/*` | `finance.reports` | Planned (P3) |

### 2.8 Dashboard, notifications, audit, search

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/dashboard/summary` | `dashboard.view` | MVP — KPI groups returned only for permitted modules; each KPI carries `period` |
| GET | `/dashboard/layout` | `dashboard.view` | MVP |
| PUT | `/dashboard/layout` | `dashboard.view` | MVP — stored on `memberships.dashboard_layout` |
| GET | `/notifications` | Auth | MVP — own only |
| GET | `/notifications/unread-count` | Auth | MVP |
| POST | `/notifications/:id/read` | Auth | MVP |
| POST | `/notifications/read-all` | Auth | MVP |
| GET | `/audit-logs` | `audit.view` | MVP — filters `actorUserId`, `entityType`, `entityId`, `action`, `from`, `to` |
| GET | `/search?q=` | Auth (results permission-filtered) | MVP |

### 2.9 Integrations & webhooks

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/integrations/catalog` | `integrations.view` | MVP — `INTEGRATION_PROVIDERS` + connection state |
| GET | `/integrations/connections` | `integrations.view` | MVP — never includes credentials |
| GET | `/integrations/:provider/authorize` | `integrations.manage` | Planned (P6) — OAuth start |
| GET | `/integrations/oauth/callback` | Public (state) | Planned (P6) |
| POST | `/integrations/:provider/connect` | `integrations.manage` | Planned (P6) — API-key connectors |
| POST | `/integrations/connections/:id/sync` | `integrations.manage` | Planned (P6) |
| DELETE | `/integrations/connections/:id` | `integrations.manage` | Planned (P6) — disconnect + revoke |
| POST | `/integrations/hooks/:connectionToken` | Public (signature) | Planned (P6) — inbound webhooks |
| GET | `/webhooks` | `webhooks.manage` | MVP |
| POST | `/webhooks` | `webhooks.manage` | MVP — https URL (http allowed only for localhost in dev); secret returned once |
| PATCH | `/webhooks/:id` | `webhooks.manage` | MVP |
| DELETE | `/webhooks/:id` | `webhooks.manage` | MVP |
| POST | `/webhooks/:id/test` | `webhooks.manage` | MVP — sends `ping`-style test delivery |
| GET | `/webhooks/:id/deliveries` | `webhooks.manage` | MVP |
| POST | `/webhooks/:id/rotate-secret` | `webhooks.manage` | Planned (P6) |
| GET/POST/DELETE | `/api-keys[/:id]` | `integrations.manage` | Planned (P6) |

### 2.10 Subscription & plans

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/subscription` | `subscription.view` | MVP — plan, status, trial end, usage vs limits |
| GET | `/plans` | Auth | MVP — public plans |
| POST | `/subscription/change-plan` | `subscription.manage` | MVP — **records** the plan change (`{planKey, billingCycle}`); real SaaS payment collection is Planned (P8) |
| POST | `/subscription/checkout` | `subscription.manage` | Planned (P8) |
| POST | `/billing/webhooks/:provider` | Public (signature) | Planned (P8) |

### 2.11 Platform admin & health

| Method | Path | Permission | Status |
|---|---|---|---|
| GET | `/platform/overview` | Super admin | MVP — aggregate counts only |
| GET | `/platform/tenants` | Super admin | MVP — metadata + counts |
| PATCH | `/platform/tenants/:id` | Super admin | MVP — `{status}`; audited in `platform_audit_logs` |
| GET | `/platform/plans/:id` | Super admin | MVP (list via `/plans` or `/platform/plans`) |
| PATCH | `/platform/plans/:id` | Super admin | MVP — price, limits, highlights, visibility |
| GET | `/health` | Public | MVP — `{status:"ok", db:"ok", version}` |

### 2.12 Client portal (Planned P5)

`/portal/projects`, `/portal/projects/:id`, `/portal/invoices`, `/portal/approvals`,
`/portal/tickets` — guarded by `portal.access`, scoped to the portal user's client.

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

(Drafts may show a provisional number such as `DRAFT-…` in the UI; the final number is assigned on
issue so numbering has no gaps from deleted drafts.)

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

Payload (`data`) shapes — IDs are UUIDs, money is decimal strings. Events carry identifiers and
the fields needed to react, not full records; consumers fetch more within the tenant if needed.

| Event | `data` shape |
|---|---|
| `tenant.created` | `{ tenantId, name, slug, ownerUserId, planKey }` |
| `member.invited` | `{ invitationId, email, roleKey, invitedByMembershipId, expiresAt }` |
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
| `task.assigned` | `{ taskId, key, projectId, fromAssigneeId?, toAssigneeId? }` |
| `task.status_changed` | `{ taskId, key, projectId, from: TaskStatus, to: TaskStatus }` |
| `task.completed` | `{ taskId, key, projectId, completedAt }` |
| `task.commented` | `{ taskId, key, commentId, authorId, mentions: string[] }` |
| `invoice.created` | `{ invoiceId, clientId, projectId?, total, currency }` |
| `invoice.issued` | `{ invoiceId, number, clientId, total, balanceDue, dueDate, currency }` |
| `invoice.overdue` | `{ invoiceId, number, clientId, balanceDue, dueDate, daysOverdue }` |
| `payment.received` | `{ paymentId, invoiceId?, clientId?, amount, currency, method, gateway, invoiceStatus? }` |
| `payment.failed` | `{ paymentId?, invoiceId?, gateway, gatewayPaymentId?, reason }` (Planned with gateways) |
| `expense.created` | `{ expenseId, category, amount, currency, projectId? }` |
| `integration.connected` | `{ connectionId, provider }` |
| `integration.error` | `{ connectionId, provider, error }` |
| `integration.disconnected` | `{ connectionId, provider, revoked: boolean }` |

## 5. Outgoing webhooks

Each delivery is an HTTP `POST` of the event envelope as JSON with headers:

| Header | Value |
|---|---|
| `Content-Type` | `application/json` |
| `User-Agent` | `Splec-Webhooks/1.0` |
| `X-Splec-Event` | event type, e.g. `invoice.issued` |
| `X-Splec-Delivery` | `webhook_deliveries.id` (unique per endpoint + event) |
| `X-Splec-Signature` | `t=<unix seconds>,v1=<hex(HMAC_SHA256(secret, t + "." + rawBody))>` |

Delivery rules: 10-s timeout; 2xx = success; otherwise retried with exponential backoff
(≈ 1 min, 5 min, 30 min, 2 h, 6 h …) up to N attempts, then `FAILED`. Redirects are not followed.
Target URLs resolving to private/loopback/link-local ranges are rejected (SSRF protection) outside
development. The same event is never delivered twice to an endpoint as a *new* delivery
(`UNIQUE(endpoint_id, event_id)`); retries reuse the same `X-Splec-Delivery` id — receivers should
de-duplicate on it.

### Verifying a signature (Node.js)

```js
import crypto from 'node:crypto';
import express from 'express';

const app = express();
const SECRET = process.env.SPLEC_WEBHOOK_SECRET; // shown once when the endpoint was created
const TOLERANCE_SECONDS = 300;

app.post('/splec-webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const header = req.get('X-Splec-Signature') ?? '';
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

  const deliveryId = req.get('X-Splec-Delivery');
  // if (alreadyProcessed(deliveryId)) return res.sendStatus(200);  // idempotency
  const event = JSON.parse(req.body.toString('utf8'));
  console.log('Splec event', event.type, event.id, deliveryId);
  res.sendStatus(200); // respond fast; do heavy work asynchronously
});

app.listen(4000);
```
