# 01 — Product Architecture

## 1. Vision

Service businesses (software houses, IT consultancies, agencies) typically run on 6–12
disconnected tools: a CRM, a Jira-like tracker, spreadsheets for invoices, an accounting package,
HR sheets, chat and email. Data is re-typed between them, nobody sees profitability per project,
and clients get status updates by email.

**Elqyra Business Suite** is a single, multi-tenant business operating system that connects the
lead → client → project → task → invoice → payment chain in one data model, while letting
companies **keep the tools they already love** through an integrations marketplace (e.g. use
native tasks *or* connect Jira).

Principles:

1. **One connected data model** — a won lead becomes a client; a client owns projects; projects own
   tasks, milestones, invoices and expenses. Reports come from real records, not re-keyed numbers.
2. **Commercial-grade SaaS from day one** — strict tenant isolation, RBAC, audit logs, secure auth.
3. **Native module *or* connected tool** — every module is usable standalone; connectors are optional.
4. **Honesty** — features that are not built are labelled "Soon"; financial figures are clearly
   labelled as invoiced, collected or spent; GST output needs professional compliance review.
5. **India first, global ready** — GST, INR, Indian states and UPI are first-class; currency,
   timezone, locale and country are per-company settings.

## 2. Personas

| Persona | Typical role key | Primary jobs | Key screens |
|---|---|---|---|
| Founder / CEO | `owner` | See pipeline, revenue, cash, delivery health; manage subscription | Dashboard, Reports, Subscription |
| Operations / Admin | `admin` | Set up company, invite people, manage roles, departments | Company Settings, Employees, Roles |
| Sales manager | `sales_manager` | Capture & progress leads, convert to clients | CRM pipeline, Leads, Clients |
| Project manager | `project_manager` | Plan projects, milestones, assign & track tasks | Projects, Task board, Milestones |
| Team lead | `team_lead` | Coordinate a team's tasks on assigned projects | Task board, Project detail |
| Engineer / designer | `employee` | Work on assigned tasks, comment, update status | My tasks, Task drawer, Notifications |
| Finance manager | `finance_manager` | Issue GST invoices, record payments, approve expenses | Invoices, Payments, Expenses |
| Client | `client` | See progress of shared projects, approve quotations, pay invoices, raise support requests | Client portal (`/portal`) |
| Platform super admin | `users.platform_role = SUPER_ADMIN` | Operate the SaaS: tenants, plans, subscriptions | Platform admin |

## 3. System context

```mermaid
flowchart LR
  subgraph Users
    U1[Company users<br/>owner, admin, PM, employee...]
    U2[Platform super admin]
    U3[Client contacts<br/>client portal]
  end

  ELQYRA[[Elqyra Business Suite<br/>SPA + REST API]]

  DB[(PostgreSQL<br/>shared schema + RLS)]
  SMTP[SMTP provider<br/>Brevo / Resend - optional]
  HOOKS[Customer systems<br/>outgoing webhooks]
  JIRA[Jira / GitHub / Slack<br/>Planned]
  PAY[Razorpay / Cashfree / Stripe<br/>Planned]
  LLM[LLM provider<br/>Planned P7]
  OBJ[Object storage<br/>Planned]

  U1 -->|HTTPS| ELQYRA
  U2 -->|HTTPS| ELQYRA
  U3 -.->|HTTPS| ELQYRA
  ELQYRA --> DB
  ELQYRA -->|verification, reset, invites| SMTP
  ELQYRA -->|signed HTTP POST| HOOKS
  ELQYRA -.->|OAuth, REST, webhooks| JIRA
  ELQYRA -.->|orders, signed webhooks| PAY
  ELQYRA -.->|tool calls, prompts| LLM
  ELQYRA -.->|signed URLs| OBJ
```

Dashed arrows are Planned.

## 4. Containers

```mermaid
flowchart TB
  Browser[Browser / installed PWA<br/>React 19 SPA]
  subgraph WebService[Single Docker web service - Render]
    Static[Static SPA assets<br/>served by NestJS]
    API[NestJS 11 API<br/>/api/v1 + /api/docs]
    Disp[Outbox dispatcher<br/>in-process poller]
  end
  PG[(PostgreSQL 16/17<br/>Neon / Supabase)]
  SMTP[SMTP]
  Ext[Webhook endpoints]

  Browser -->|GET /*| Static
  Browser -->|Bearer JWT + refresh cookie| API
  API -->|Prisma, tenant-scoped tx| PG
  Disp -->|FOR UPDATE SKIP LOCKED| PG
  Disp --> SMTP
  Disp -->|HMAC-signed POST| Ext
```

- **One deployable**: NestJS serves `/api/*` and the built SPA (`apps/web/dist`) for every other
  route (history-API fallback). See [ADR 0007](adr/0007-free-tier-single-service-deployment.md).
- **Background work** runs inside the same process in the MVP (outbox dispatcher). It can be
  moved into a separate worker process from the same image without code changes to modules.

## 5. Modular monolith — modules & boundaries

The API is one NestJS application split into **core** (cross-cutting infrastructure) and
**feature modules**. See [ADR 0001](adr/0001-modular-monolith.md).

```mermaid
flowchart TB
  subgraph Core[src/core]
    config[config]
    db[db<br/>PrismaService, Db.tenant / Db.system]
    auth[auth<br/>JWT guard, sessions, MFA]
    tenancy[tenancy<br/>TenantContext]
    rbac[rbac<br/>PermissionsGuard, @RequirePermissions]
    audit[audit<br/>AuditService]
    events[events<br/>Outbox, dispatcher, JobQueue]
    mail[mail<br/>MailService]
  end

  subgraph Features[src/modules]
    authm[auth-api]
    company[company]
    people[departments / employees / invitations]
    roles[roles]
    dashboard[dashboard]
    crm[crm: pipeline, leads, activities]
    clients[clients & contacts]
    projects[projects, members, milestones]
    tasks[tasks, comments, activity]
    finance[invoices, payments, expenses]
    notifications[notifications]
    auditm[audit-logs]
    integrations[integrations & webhooks]
    subscription[subscription & plans]
    search[search]
    platform[platform admin]
    health[health]
  end

  Features --> Core
  crm -->|convert lead| clients
  finance -->|validate client/project| clients
  finance --> projects
  tasks --> projects
  dashboard -->|read-only aggregates| crm & projects & tasks & finance
  search -->|read-only| crm & clients & projects & tasks & finance
  events -->|consumers| notifications & integrations
```

Boundary rules:

| Rule | Why |
|---|---|
| A module owns its tables; other modules read them via the owning module's exported service (or read-only queries for dashboard/search). | Keeps future extraction possible. |
| Cross-module side effects go through **domain events** (outbox), not direct calls, when they are not needed for the response (notifications, webhooks, automation). | Loose coupling, retries, at-least-once. |
| All tenant data access goes through `Db.tenant(ctx, fn)` — never the raw Prisma client. | RLS context is always set. |
| Input/output contracts live in `@splec/shared` (Zod schemas + types). | Single source for web and API. |
| No module may accept a `tenantId` from the client. | Tenant comes only from the verified token. |

## 6. Request lifecycle

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser (SPA)
  participant H as Helmet / CORS / Throttler
  participant G as JwtAuthGuard
  participant T as TenantContext
  participant P as PermissionsGuard
  participant V as ZodValidationPipe
  participant S as Feature service
  participant D as Db.tenant (Prisma tx)
  participant PG as PostgreSQL (RLS)

  B->>H: PATCH /api/v1/tasks/:id (Bearer JWT, X-Request-Id?)
  H->>G: security headers, CORS allow-list, rate limit
  G->>G: verify HS256 signature, exp (15 min), claims sub/tid/mid
  G->>T: load ACTIVE membership (mid, tid, sub) + role permissions
  T-->>G: 401/403 if membership missing, suspended or tenant suspended
  G->>P: request.ctx = {userId, tenantId, membershipId, permissions, isOwner}
  P->>P: check @RequirePermissions('tasks.update')
  P->>V: parse body with shared Zod schema (updateTaskSchema)
  V->>S: typed DTO
  S->>D: Db.tenant(ctx, async tx => ...)
  D->>PG: BEGIN, set_config('app.current_tenant_id', tid, true), set_config('app.current_user_id', uid, true)
  S->>PG: SELECT/UPDATE via tx (RLS filters to tenant)
  S->>PG: validate foreign IDs (assigneeId, milestoneId) through same tx
  S->>PG: INSERT task_activities, audit_logs, outbox_events (same tx)
  D->>PG: COMMIT
  S-->>B: 200 JSON (camelCase, money as strings) + X-Request-Id
```

Details:

1. **Edge middleware** — Helmet headers, strict CORS (configured origins only), request-id
   (accept a safe incoming `X-Request-Id` or generate one), throttling.
2. **Authentication** — `JwtAuthGuard` verifies the access token (HS256, 15 minutes). Routes marked
   `@Public()` skip it (login, register, refresh, health, invitation lookup).
3. **Tenant context** — claims give `sub` (user), `tid` (tenant), `mid` (membership). The guard
   re-loads the membership on **every request** and requires: membership `ACTIVE`, user `ACTIVE`,
   tenant not `SUSPENDED`/`CANCELLED`. Permissions come from the membership's role in the DB, not
   from the token, so role changes and deactivation take effect immediately.
4. **Authorization** — `PermissionsGuard` checks `@RequirePermissions(...)`; services enforce
   row-level rules (e.g. project visibility for `projects.view_assigned`).
5. **Validation** — a Zod pipe parses params/query/body with schemas from `@splec/shared`;
   failures return `400` with `code: "VALIDATION_FAILED"` and field `details`.
6. **Service** — business logic runs inside `Db.tenant(ctx, fn)`, an interactive Prisma transaction
   whose first statements set the transaction-local RLS settings.
7. **Side effects** — audit log rows and outbox events are inserted in the **same transaction**.
8. **Response** — serialized DTO; Decimal → string; errors normalized by the global exception
   filter into `{statusCode, error, message, code, details, requestId}`.

## 7. Background processing

| Mechanism | Status | Description |
|---|---|---|
| Transactional outbox (`outbox_events`) | MVP | Business change + event row committed atomically. |
| In-process dispatcher | MVP | Polls every few seconds: `SELECT … WHERE status='PENDING' AND available_at <= now() ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT n` under system context; marks `PROCESSING`, runs consumers, then `PROCESSED`; on error increments `attempts`, sets `available_at = now() + backoff(attempts)` (exponential with jitter), and `FAILED` after N attempts. |
| Consumers | MVP | Notifications (in-app), outgoing webhooks (one `webhook_deliveries` row per endpoint+event — unique constraint makes it idempotent), audit enrichment. Automation rules are Planned (P7). |
| `JobQueue` abstraction | MVP interface | Modules enqueue via an interface; MVP implementation is the Postgres outbox. |
| Redis + BullMQ | Planned | Scale-out path: same `JobQueue` interface backed by BullMQ, separate worker service, scheduled jobs (overdue invoices, trial expiry, sync). See [ADR 0003](adr/0003-postgres-outbox-before-redis-bullmq.md). |
| Scheduled jobs | Partially planned | Invoice overdue marking, trial expiry, digest emails — run by the dispatcher's timer in MVP where implemented; cron-style scheduler arrives with BullMQ. |

Delivery semantics: **at-least-once**. Every consumer is idempotent by `event.id`.

## 8. Integration framework (overview)

Full design: [10-integrations-framework.md](10-integrations-framework.md).

- **Connector interface** — `key`, metadata, `authType` (`oauth2` / `api_key` / `webhook` / `none`),
  `connect()`, `disconnect()`/revoke, `sync()`, `handleWebhook()`, `healthCheck()`.
- **Per-tenant connections** — `integration_connections` with AES-256-GCM encrypted
  `credentials_enc`; credentials are **never** returned by the API.
- **Marketplace honesty** — catalog in `packages/shared/src/integrations.ts`: **Outgoing
  Webhooks** is `available`; **GitHub**, **Jira Cloud** and **Razorpay** are `beta` (token / API-key
  auth today, OAuth planned); Slack and the rest are `coming_soon`.
- **Native or connected** — a company can use native Tasks or import from Jira (Beta, one-way);
  connected-tool data is mirrored through `external_links` to prevent duplicates.

## 9. AI assistant architecture (Planned P7)

```mermaid
flowchart LR
  User -->|question| Chat[AI chat endpoint<br/>requires ai.use]
  Chat --> Orchestrator
  Orchestrator -->|tool call| Tools[Read-only tools<br/>listProjects, revenueSummary,<br/>overdueInvoices, tasksAtRisk...]
  Tools -->|same services, Db.tenant ctx| Services[Feature services]
  Services --> PG[(Postgres + RLS)]
  Orchestrator <-->|prompt + tool results| LLM[LLM provider]
  Orchestrator -->|answer + citations| Chat
  Orchestrator -.->|proposed action| Confirm[Human confirmation UI]
  Confirm -.->|user approves| Services
```

Rules:

1. **Permission-aware retrieval** — the assistant has no privileged data path. Every tool call
   executes the **same tenant-scoped service methods** as the UI, with the caller's request
   context, so RLS and RBAC apply (an employee without `invoices.view` cannot get invoice data).
2. **Citations** — answers list the data sources used (entity type + id/link) and the
   **reporting period** (e.g. "Invoices issued 1 Apr – 30 Jun 2026, INR, invoiced revenue").
3. **No autonomous financial or destructive actions** — the assistant may *draft* (task, invoice
   draft, email) but issuing invoices, recording payments, deleting records or changing roles
   requires explicit human confirmation through the normal UI/API with normal permissions.
4. **Data minimisation** — only tool results needed for the answer are sent to the LLM; no
   credentials, password hashes or secrets; provider must not train on tenant data (contractual).
5. **Auditability** — `ai_conversations` (Planned) stores prompts, tool calls and answers per
   tenant; AI-initiated drafts are audited with `actor = user`, `via = ai`.
6. **Honest numbers** — the assistant distinguishes invoiced revenue, collected payments and
   expenses, and labels estimates as estimates.

## 10. Observability

| Signal | MVP | Planned |
|---|---|---|
| Structured logs | JSON logs with `requestId`, `tenantId`, `userId`, route, status, latency; no secrets/PII bodies | Log shipping (Better Stack / Grafana Loki) |
| Request IDs | `X-Request-Id` echoed in responses and error bodies | Trace propagation (W3C `traceparent`) |
| Health | `GET /api/v1/health` (process + DB connectivity) | Readiness vs liveness split |
| Audit | `audit_logs` per tenant, `platform_audit_logs` for platform admin | Audit export, SIEM forwarding |
| Security monitoring | `login_attempts`, lockouts | Alerts on brute force / refresh-token reuse |
| Outbox | `status`, `attempts`, `last_error` queryable | Metrics: queue depth, age of oldest pending, failure rate |
| Errors | Global exception filter; 5xx logged with stack | Sentry (or similar) with PII scrubbing |
| Metrics/tracing | — | OpenTelemetry (HTTP, Prisma, dispatcher spans) |

## 11. Scalability path

The design defers complexity until measurements justify it:

| Stage | Trigger | Change |
|---|---|---|
| 0 — MVP | Demo / first customers | One service, one Postgres, in-process dispatcher |
| 1 | Sustained CPU or latency on the web service | Horizontal scale of the stateless web service (JWT + DB sessions = no sticky sessions); dispatcher already safe with `SKIP LOCKED` |
| 2 | Background work affects request latency | Run the dispatcher as a separate worker process (same image, different command) |
| 3 | Need for scheduled/delayed jobs, high event volume | Redis + BullMQ behind `JobQueue`; outbox remains the source of truth (outbox → BullMQ relay) |
| 4 | Read-heavy dashboards/reports | Read replicas for reporting queries (RLS applies on replicas too); materialised summary tables refreshed from events |
| 5 | Large search needs | Postgres full-text → dedicated search (OpenSearch/Meilisearch) indexed from events, documents tagged with `tenant_id` |
| 6 | Enterprise isolation requirements | Dedicated database per enterprise tenant (see [04-multi-tenancy.md](04-multi-tenancy.md#14-future-isolation-options)) |
| 7 | A module with a distinct scaling/release profile (e.g. integrations sync, AI) | Extract that module into a service — **only when justified**; its contracts are already events + `@splec/shared` types |
