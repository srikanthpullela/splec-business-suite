# 04 — Multi-Tenancy & Data Isolation

Elqyra is a **shared database, shared schema** multi-tenant system. Isolation is enforced in
**three independent layers** so that a bug in one layer does not leak data:

1. **Identity layer** — the tenant comes only from a verified access token and is re-validated
   against an active membership on every request.
2. **Application layer** — services always run inside a tenant-scoped transaction, always write
   `tenant_id` from the context, and validate every client-supplied foreign ID.
3. **Database layer** — PostgreSQL Row-Level Security (`FORCE ROW LEVEL SECURITY`) on every table
   with `tenant_id`; the application connects as a role that cannot bypass RLS.

See [ADR 0002](adr/0002-shared-schema-multitenancy-with-rls.md) for the decision.

## 1. Terminology

| Term | Meaning |
|---|---|
| Tenant | A company (`tenants` row). All business data belongs to exactly one tenant. |
| User | A global identity (`users`), unique by email. Not tenant-scoped. |
| Membership | A user's participation in a tenant, with one role (`memberships`, unique `(tenant_id, user_id)`). |
| Owner | `memberships.is_owner = true`; at least one per tenant. |
| Platform super admin | `users.platform_role = SUPER_ADMIN`; operates the SaaS, not a tenant member by virtue of that role. |
| Tenant context | `{tenantId, userId, membershipId, permissions, isOwner}` attached to a request. |
| System context | `app.system_context = 'on'` for audited platform jobs only. |

## 2. Isolation invariants

These must always hold; tests and code review enforce them.

| # | Invariant |
|---|---|
| I1 | Every tenant-owned table has `tenant_id uuid NOT NULL` with FK → `tenants(id) ON DELETE CASCADE`. |
| I2 | Every table with a `tenant_id` column has RLS **enabled and forced** with policy `tenant_isolation`. |
| I3 | The runtime DB role is `NOSUPERUSER NOBYPASSRLS` and does not own policies' bypass (FORCE makes RLS apply to the table owner too). |
| I4 | The tenant of a request is derived only from the verified JWT `tid` claim, re-checked against an `ACTIVE` membership. Never from body, query, path, header or subdomain. |
| I5 | All tenant data access happens inside `Db.tenant(ctx, fn)`, which sets `app.current_tenant_id` / `app.current_user_id` transaction-locally before any query. |
| I6 | Without tenant context, tenant tables return zero rows and reject writes (fail closed). |
| I7 | Every client-supplied foreign ID is resolved through the tenant-scoped transaction before use. |
| I8 | System context is used only for a fixed set of labelled lookups — outbox dispatcher, platform-admin aggregates, invitation-token / share-link / pay-link lookups by token hash, provider-webhook and connector connection resolution, scheduled per-tenant sweeps (see §5); each call carries a reason label, and none returns another tenant's business records to a tenant user. |
| I9 | Secondary indexes on tenant tables start with `tenant_id`; uniqueness for business keys is per tenant (e.g. `(tenant_id, number)`). |
| I10 | Files, caches, search indexes and external connections are tenant-prefixed / tenant-keyed. |

## 3. The RLS policy (`apps/api/prisma/sql/rls.sql`)

```sql
-- Helpers: missing settings resolve to NULL (or false) → fail closed.
CREATE OR REPLACE FUNCTION app_current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.current_tenant_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION app_current_user_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION app_is_system_context() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT COALESCE(current_setting('app.system_context', true), '') = 'on' $$;

-- For every BASE TABLE in schema public that has a tenant_id column:
ALTER TABLE <t> ENABLE ROW LEVEL SECURITY;
ALTER TABLE <t> FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON <t>
  USING      (tenant_id = app_current_tenant_id() OR app_is_system_context())
  WITH CHECK (tenant_id = app_current_tenant_id() OR app_is_system_context());

-- Company switcher: a signed-in user may read their own memberships in any company…
CREATE POLICY membership_self_read ON memberships FOR SELECT
  USING (user_id = app_current_user_id());
-- …and the roles attached to those memberships.
CREATE POLICY role_member_read ON roles FOR SELECT USING (
  EXISTS (SELECT 1 FROM memberships m WHERE m.role_id = roles.id AND m.user_id = app_current_user_id()));
```

How it works:

- `current_setting(name, true)` returns `NULL` when the setting is absent (no error). `NULLIF(…,'')`
  handles the empty string a pooled connection may carry after a transaction-local setting ends.
  `tenant_id = NULL` is never true → **no rows**.
- `USING` filters reads/updates/deletes; `WITH CHECK` rejects inserts/updates that would write a
  row for another tenant — so even a bug that sets the wrong `tenantId` in `data` fails.
- Policies are **permissive** and OR-ed: `memberships` rows are visible if they belong to the
  current tenant **or** to the current user (switcher). The second policy is `SELECT`-only.
- The loop is **automatic**: any new table with a `tenant_id` column gets the policy when
  `rls.sql` is re-applied (it runs as a migration `…_rls` and via `npm run db:rls`). A test
  (see §11) fails if a table was added without re-applying.
- `tenants` has no `tenant_id` column and is global; tenant users read their own tenant row via
  services that filter `id = ctx.tenantId`. It is never exposed in lists to tenant users.

## 4. Request context

```mermaid
sequenceDiagram
  participant C as Client
  participant G as JwtAuthGuard
  participant DB as PostgreSQL
  C->>G: Authorization: Bearer JWT {sub, tid, mid, exp}
  G->>G: verify HS256 signature + expiry
  G->>DB: tx: set app.current_tenant_id = tid, app.current_user_id = sub<br/>SELECT membership m JOIN role JOIN user JOIN tenant WHERE m.id = mid
  DB-->>G: row (RLS-filtered)
  alt not found / m.status != ACTIVE / user DISABLED / tenant SUSPENDED|CANCELLED|deleted
    G-->>C: 401 (or 403 TENANT_SUSPENDED)
  else ok
    G->>G: ctx = {userId: sub, tenantId: tid, membershipId: mid, permissions: role.permissions (owner → all), isOwner}
  end
```

- The JWT carries **no permissions**; they are loaded from the DB each request, so revoking a role
  or deactivating an employee is effective immediately (not after token expiry).
- `Db.tenant(ctx, fn)`:
  ```ts
  async tenant<T>(ctx: RequestContext, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${ctx.tenantId}, true),
                                  set_config('app.current_user_id', ${ctx.userId}, true)`;
      return fn(tx);
    });
  }
  ```
  `is_local = true` scopes the settings to the transaction → safe with PgBouncer/Neon/Supabase
  poolers in transaction mode; nothing leaks to the next borrower of the connection.
- **Company switching**: `POST /auth/switch-tenant {tenantId}` verifies an `ACTIVE` membership of
  the current user in the target tenant, updates the session's `active_tenant_id` and
  `users.last_tenant_id`, and issues a **new access token** with the new `tid`/`mid`. Old tokens
  for the previous tenant expire naturally (≤ 15 min) but are still re-validated per request.

## 5. System context rules

`Db.system(reason, fn)` sets `app.system_context = 'on'` (transaction-local) and is allowed only for:

| Use | Why system context | Guardrails |
|---|---|---|
| Outbox dispatcher | Claims pending events across tenants (`FOR UPDATE SKIP LOCKED`). | After claiming, each event is processed in a **tenant** transaction for `event.tenant_id`; consumers never use system context. |
| Platform admin (`/platform/*`) | Tenant list with aggregate counts (members, projects, invoices count), plan management. | Returns tenant metadata and counts only — never business records; super admin check; `platform_audit_logs` entry per call that mutates, and for sensitive reads. |
| Invitation token lookup | `GET /invitations/token/:token` is called before the invitee has a tenant context. | Lookup is by SHA-256 hash of the token only; returns minimal info (company name, inviter name, email, role name); accept runs in a tenant transaction for the invitation's tenant. |
| Public share / pay links | `GET /public/quotes/:token`, `/public/pay/:token` arrive without a session. | Lookup by SHA-256 hash of the token only (`share_links`); revoked/expired → 404; all further work runs in a tenant transaction for the link's tenant and only for the linked quotation/invoice. |
| Provider webhooks & connectors | `POST /webhooks/razorpay/:connectionId`, `POST /webhooks/github/:repositoryLinkId`, and connector jobs resolving a connection's tenant. | Resolve only the connection / repository link row; the signature is verified with that tenant's secret **before** processing, which then runs in the tenant's transaction. |
| Scheduled sweeps | e.g. invoice overdue sweep. | Iterates tenants, does each tenant's work in its own tenant transaction. |
| Registration / create company | Creating a new tenant + its first rows. | Runs as tenant context of the **new** tenant id once the `tenants` row exists (no system context needed for seeding). |
| Migrations / seed | Run by the deployment pipeline with the migration role. | Not available to request handlers. |

Any new use of system context requires an ADR or security review sign-off.

## 6. Cross-tenant foreign-key validation

PostgreSQL FKs only check that the referenced row **exists**, not that it belongs to the same
tenant. A malicious client could send another tenant's `clientId`. Rule:

> **Every foreign ID received from a client is looked up through the RLS-scoped transaction before
> it is written.** Cross-tenant IDs are simply not found → `400 INVALID_REFERENCE` / `404`.

```ts
const client = await tx.client.findFirst({ where: { id: dto.clientId, deletedAt: null }, select: { id: true } });
if (!client) throw new BadRequestException({ code: 'INVALID_REFERENCE', message: 'Client not found' });
```

Additional checks beyond existence: assignee must be an `ACTIVE` membership (and, for tasks,
a project member when the project restricts membership); milestone/sprint must belong to the same
project; parent/epic task must belong to the same project; invoice payments must reference an
invoice of the same client.

Future hardening (Planned): composite FKs `(tenant_id, id)` on hot relations so the DB itself
rejects cross-tenant references.

## 7. Background jobs

- Outbox rows carry `tenant_id`. The dispatcher claims under system context, then runs each
  consumer inside `Db.tenant({tenantId: event.tenantId, userId: event.actorUserId ?? SYSTEM})`.
- Outgoing webhooks load endpoints for that tenant only; payloads contain only that tenant's data.
- Planned BullMQ jobs must include `tenantId` in the job data and rebuild a tenant context; a job
  without `tenantId` may only touch global tables.

## 8. File storage

**MVP: files are stored in PostgreSQL.** Images pasted into **Ideas** (`idea_images`), screenshots,
receipts and asset photos or invoices on tickets, expenses and assets (`attachments`), and **Documents**
(`document_versions`) are tenant tables with forced RLS like every other.
They are served only through `GET /idea-images/:id`, `GET /attachments/:id` and `GET /documents/:id/file`, after
a tenant-scoped lookup and a permission check on the idea, ticket, expense, asset or document; other companies get `404`. The API judges a
file's type by its bytes (images and PDF; never SVG or HTML), and each company's files share one storage
limit: the smaller of `FILE_STORAGE_LIMIT_MB` (500 MB by default) and the plan's `storageGb`
(`413 STORAGE_FULL`).

**Planned (P5 remainder): object storage** for larger files:

- Object keys: `tenants/{tenantId}/{module}/{entityId}/{uuid}-{sanitisedName}`. Keys are generated
  server-side; client-supplied paths are never used.
- Bucket is private. Downloads use **short-lived signed URLs** (≤ 5 min) generated only after an
  RLS-scoped lookup of the `documents` row and a permission check.
- Uploads: signed PUT URL with content-length limit and allowed MIME types; server verifies size,
  SHA-256 and (Planned) malware scan before marking `scan_status = CLEAN`.
- Deletion of a tenant deletes the `tenants/{tenantId}/` prefix.

## 9. Integrations per tenant

- `integration_connections`, `webhook_endpoints` are tenant tables (RLS).
- OAuth `state` is bound to `{tenantId, userId, connectorKey, nonce}` and verified on callback.
- Inbound webhooks (Razorpay, GitHub — Beta) are routed by the connection / repository-link id in
  the path (`/api/v1/webhooks/razorpay/:connectionId`, `/api/v1/webhooks/github/:repositoryLinkId`)
  → resolve that row → verify the signature with that tenant's secret → process in that tenant's
  context. Provider payloads are never trusted to name the tenant.
- Synced data is linked through `external_links` (tenant-scoped, RLS), so an external id can only
  ever resolve to the same tenant's entity.
- Client portal users are tenant members (role `client`) additionally scoped to one client via
  `client_portal_access`; portal queries filter by tenant (RLS) **and** client.
- Credentials encrypted with AES-256-GCM; never returned by the API.

## 10. Caching & search

- MVP has no shared cache. Any future cache key must start with `t:{tenantId}:`.
- Global search (`GET /search?q=`) runs Postgres queries inside the tenant transaction; results are
  additionally filtered by permissions (e.g. projects by visibility).
- Planned external search index stores `tenant_id` on each document and always filters by it
  server-side.

## 11. Testing strategy

| Test | Type | Asserts |
|---|---|---|
| RLS coverage | e2e (DB) | Query `pg_class`/`information_schema`: every `public` base table with a `tenant_id` column has `relrowsecurity = true` **and** `relforcerowsecurity = true` and a `tenant_isolation` policy. Fails the build on new unprotected tables. |
| App role cannot bypass | e2e (DB) | `SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user` → both false. |
| Fail-closed | e2e (DB) | Without `set_config`, `SELECT count(*) FROM projects` returns 0 and an insert raises an RLS violation. |
| Two-tenant API isolation | e2e (HTTP) | Seed tenants A and B. With A's token: list endpoints never include B's rows; `GET/PATCH/DELETE` of B's IDs → 404; creating a task with B's `projectId`/`assigneeId`, invoice with B's `clientId` → 400/404; search never returns B's data. |
| Token tampering | e2e | Modified `tid` → 401 (signature). Valid token for a removed/suspended membership → 401. |
| Switcher policy | e2e | A user with memberships in A and B can list both memberships; cannot read B's projects while acting in A. |
| Platform admin | e2e | `/platform/tenants` returns counts only; non-super-admin → 403. |
| Outbox | e2e | Event for tenant A creates notifications/webhook deliveries only in A. |

`apps/api` e2e tests run against the real `splec_test` database as `splec_app` (via
`scripts/dev-db.mjs` locally, a Postgres service container in CI), never as a superuser.

## 12. Tenant lifecycle

### Onboarding (MVP)
`POST /auth/register` in one transaction: create `users` (or reuse if the email belongs to the
caller — additional companies use `POST /companies`), `tenants` (`status = TRIAL`, unique slug),
`company_profiles`, 8 system `roles` from `SYSTEM_ROLE_TEMPLATES`, owner `memberships`
(`is_owner = true`, role `owner`), `employee_profiles`, `DEFAULT_PIPELINE_STAGES`,
`subscriptions` (plan `professional`, `TRIALING`, `trial_ends_at = now + 14 days`), audit entry
and `tenant.created` event. Then email verification is sent (or the link logged when SMTP is not
configured).

### Data export (Planned P8; plan highlight "Data export always included")
Owner-only `POST /company/export` → background job builds a ZIP of JSON/CSV per module (tenant
context only), stored under `tenants/{id}/exports/`, downloadable via signed URL for 24 h, audited.

### Offboarding & secure deletion (Planned P8)
1. Owner requests deletion (re-auth + MFA if enabled) → tenant `CANCELLED`, `deleted_at` set,
   all sessions for tenant memberships revoked, integrations disconnected and tokens revoked at
   providers, webhooks disabled.
2. Grace period (30 days) for restore/export.
3. Hard delete: `DELETE FROM tenants WHERE id = …` cascades all tenant tables (`ON DELETE CASCADE`);
   object-storage prefix deleted; users without other memberships are anonymised/deleted.
4. Backups age out per retention policy (documented to customers); a deletion record is kept in
   `platform_audit_logs` (no business data).

### Suspension (MVP)
Platform admin sets `tenants.status = SUSPENDED` → every request in that tenant fails at the guard
(`403 TENANT_SUSPENDED`); data untouched.

## 13. Noisy-neighbour & limits

- Per-plan limits (`plans.limits`: employees, projects, storageGb, integrations) enforced in
  services on create (MVP for employees/projects where implemented; storage/integrations Planned).
- Rate limits per IP and per user; Planned per-tenant API quotas with `api_keys`.
- Pagination capped at `pageSize ≤ 100`.

## 14. Future isolation options

| Option | When | Notes |
|---|---|---|
| Schema-per-tenant | Rarely justified; regulatory request for logical separation | Same codebase via `search_path`; migrations fan-out cost grows with tenants. |
| Dedicated database per enterprise tenant | Enterprise plan with data-residency or performance isolation needs | Tenant → connection routing table; RLS still enabled inside the dedicated DB (defense in depth); migrations run per DB. |
| Regional deployments | Data residency (EU, India) | Tenant pinned to a region at creation; global identity service or per-region user tables. |

Because every query already goes through `Db.tenant(ctx)`, routing to a different connection per
tenant is a local change in `core/db`.
