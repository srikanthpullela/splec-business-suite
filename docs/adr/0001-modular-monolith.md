# ADR 0001 — Modular monolith (NestJS) instead of microservices

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

Elqyra spans many business domains (auth, CRM, projects, tasks, finance, integrations, AI…) that
share one connected data model: a lead becomes a client, a client owns projects, projects own tasks
and invoices. The team is small, the first deployment target is a single free-tier web service
(no Redis, one Postgres), and features must ship in phases. Cross-domain transactions (e.g. lead
conversion creates a client and updates the lead; recording a payment updates the invoice) must be
atomic.

## Decision

Build the API as a **modular monolith** in **NestJS 11**: one deployable, one database, with
explicit module boundaries:

- `src/core/*` for infrastructure (config, db, auth, tenancy, rbac, audit, events, mail).
- `src/modules/<feature>` per bounded context; each owns its tables and exposes services.
- Cross-module side effects that are not needed synchronously go through **domain events** via the
  transactional outbox.
- Contracts (Zod schemas, types, events, permissions) live in `@splec/shared`.
- The web SPA is a separate app in the same monorepo but is served by the same process in
  production (see ADR 0007).

## Consequences

- ✅ Simple to develop, test (one e2e environment), deploy and debug; ACID transactions across
  modules; no distributed-systems overhead (service discovery, network failures, sagas).
- ✅ Fits the free-tier single-service hosting.
- ✅ Module boundaries + events keep extraction possible later.
- ⚠️ Requires discipline to keep boundaries (no reaching into other modules' tables for writes);
  enforced by code review and lint rules (import restrictions).
- ⚠️ One noisy module (e.g. sync, AI) can affect others until moved to a worker — mitigated by the
  `JobQueue` abstraction and running the dispatcher as a separate process when needed.

## Alternatives considered

| Alternative | Why not now |
|---|---|
| Microservices per domain | Operational cost, distributed transactions, multiple deployables don't fit free tier or team size. |
| Serverless functions | Cold starts, connection pooling issues with Postgres + RLS context per request, harder long-running jobs. |
| Unstructured monolith | Fast initially, but blocks later extraction and team scaling. |

Extraction criteria (future): independent scaling profile, different release cadence, or isolation
requirement — justified with measurements.
