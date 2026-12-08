# ADR 0002 — Shared-schema multi-tenancy with PostgreSQL Row-Level Security

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

Elqyra is a commercial multi-tenant SaaS. A cross-tenant data leak would be catastrophic. We expect
many small tenants (free/starter plans) and a few larger ones. Hosting must work on free managed
Postgres (Neon / Supabase / Render) with connection poolers. Users can belong to several companies.

## Decision

- **Shared database, shared schema.** Every tenant-owned table has `tenant_id uuid NOT NULL`
  (FK → `tenants`, cascade), with composite indexes starting with `tenant_id` and per-tenant unique
  keys.
- **Global tables** only for platform concerns: `tenants`, `users`, `user_sessions`, `auth_tokens`,
  `login_attempts`, `plans`, `platform_audit_logs`.
- **PostgreSQL RLS as defense in depth** (`apps/api/prisma/sql/rls.sql`): `ENABLE` + `FORCE ROW LEVEL
  SECURITY` on every table with `tenant_id`, policy `tenant_isolation` comparing to
  `app.current_tenant_id`; `membership_self_read` and `role_member_read` for the company switcher;
  `app.system_context = 'on'` bypass for audited system jobs only.
- **Application-layer scoping** in addition: tenant from the verified JWT (`tid`) re-validated
  against an `ACTIVE` membership each request; all queries in `Db.tenant(ctx)` which runs
  `set_config(..., true)` (transaction-local) first; foreign IDs validated through the scoped
  transaction.
- The runtime DB role is `NOSUPERUSER NOBYPASSRLS` (also locally via `scripts/dev-db.mjs`).

## Consequences

- ✅ Cheapest to operate; one migration path; efficient for many small tenants.
- ✅ Two independent layers must both fail for a leak; missing context fails closed (zero rows).
- ✅ Transaction-local settings are safe with transaction-mode poolers.
- ⚠️ Every request touching tenant data needs an interactive transaction (small overhead).
- ⚠️ RLS predicates must be indexed (`tenant_id` first) to avoid performance regressions.
- ⚠️ New tables must get RLS — enforced by re-running `rls.sql` in migrations and an automated
  coverage test.
- ⚠️ Noisy neighbours share resources — mitigated by limits/rate limits; dedicated DB option for
  enterprise later.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Database per tenant | Strongest isolation but expensive, slow onboarding, migration fan-out; kept as enterprise option. |
| Schema per tenant | Migration fan-out, catalog bloat with many tenants, poor pooler compatibility (`search_path`). |
| Shared schema without RLS (app-only filtering) | A single missed `where tenantId` leaks data; no defense in depth. |
| Session-level `SET app.current_tenant_id` | Leaks across pooled connections; transaction-local `set_config` chosen instead. |
