# Splec Business Suite — Design & Architecture Documentation

Splec Business Suite is a multi-tenant SaaS "business operating system" for startups, software/IT
service companies and agencies: CRM, projects, Jira-style tasks, people, finance & GST invoicing,
payments, an integrations marketplace, client portal, reports, an AI assistant and SaaS
subscriptions. The first customer is Splec Developers (India); the long-term market is businesses
worldwide.

> **Status legend used throughout these docs**
>
> - **MVP** — implemented in the current build (Phases 1–5, with remainders listed in the roadmap).
> - **Beta** — implemented and tested but with documented limits (GitHub, Jira Cloud and Razorpay
>   connectors use token / API-key auth; OAuth is planned).
> - **Planned (Pn)** — designed but **not implemented**; `Pn` is the roadmap phase.
>
> If a document describes something as Planned, the product does not do it yet.

## Index

| # | Document | What it covers |
|---|---|---|
| 01 | [Product architecture](01-product-architecture.md) | Vision, personas, system context, modular-monolith modules, request lifecycle, background processing, integrations overview, AI assistant architecture, observability, scalability path |
| 02 | [Folder structure](02-folder-structure.md) | Monorepo layout (`apps/api`, `apps/web`, `packages/shared`, …) and module conventions |
| 03 | [Entity-relationship diagrams](03-erd.md) | Mermaid ERDs of every current table, grouped by domain, plus planned tables |
| 04 | [Multi-tenancy](04-multi-tenancy.md) | Shared-schema isolation, PostgreSQL RLS, request/system context, tenant lifecycle, testing |
| 05 | [Roles & permissions](05-roles-permissions.md) | RBAC model and the full permission matrix for the 8 system roles |
| 06 | [UX & design system](06-ux-design-system.md) | Brand, tokens, components, navigation, accessibility, screen inventory, PWA & mobile strategy |
| 07 | [API design](07-api-design.md) | REST conventions, error model, endpoint catalog, domain events, webhook signatures |
| 08 | [Roadmap](08-roadmap.md) | Phases 1–8, exit criteria, delivery status, next 4 sprints |
| 09 | [Module specifications](09-module-specs.md) | Per-module screens, services, tables, endpoints, permissions, tests, status |
| 10 | [Integrations framework](10-integrations-framework.md) | Connector SDK, OAuth lifecycle, credential encryption, sync engine, inbound webhooks, Jira/GitHub/Slack/Razorpay |
| 11 | [Security](11-security.md) | Threat model, controls, data protection (DPDP/GDPR), incident response, pre-launch checklist |
| 12 | [Deployment](12-deployment.md) | Free-tier single-service deployment (Render + Neon/Supabase), environment, operations |

## Architecture Decision Records

| ADR | Title |
|---|---|
| [0001](adr/0001-modular-monolith.md) | Modular monolith (NestJS) instead of microservices |
| [0002](adr/0002-shared-schema-multitenancy-with-rls.md) | Shared-schema multi-tenancy with PostgreSQL Row-Level Security |
| [0003](adr/0003-postgres-outbox-before-redis-bullmq.md) | PostgreSQL transactional outbox before Redis/BullMQ |
| [0004](adr/0004-auth-tokens-and-sessions.md) | Short-lived JWT access tokens + rotating refresh-token sessions |
| [0005](adr/0005-shared-zod-schemas.md) | Shared Zod schemas for API validation and web forms |
| [0006](adr/0006-fixed-task-workflow-for-mvp.md) | Fixed task workflow for the MVP |
| [0007](adr/0007-free-tier-single-service-deployment.md) | Free-tier single-service deployment |
| [0008](adr/0008-money-and-gst.md) | Money representation and GST calculation |

## Sources of truth

These documents describe — and must stay consistent with — the code:

| Concern | Source file |
|---|---|
| Data model | `apps/api/prisma/schema.prisma` |
| Row-Level Security | `apps/api/prisma/sql/rls.sql` (applied by `apps/api/scripts/apply-rls.mjs`) |
| Permission catalog | `packages/shared/src/permissions.ts` |
| System role templates | `packages/shared/src/roles.ts` |
| Enums (mirror Prisma) | `packages/shared/src/enums.ts` |
| Domain events | `packages/shared/src/events.ts` |
| SaaS plans | `packages/shared/src/plans.ts` |
| Integration catalog | `packages/shared/src/integrations.ts` |
| API types | `packages/shared/src/types.ts` |
| Validation schemas | `packages/shared/src/schemas/*.ts` |
| Local database | `scripts/dev-db.mjs` (embedded PostgreSQL 17, non-superuser `NOBYPASSRLS` app role) |

When code and docs disagree, the code wins — fix the docs in the same pull request.

## Tech stack at a glance

| Layer | Choice |
|---|---|
| Language | TypeScript everywhere |
| Web | React 19, Vite 7, Tailwind CSS 4, Radix UI (`radix-ui`, shadcn-style components), React Router 7, TanStack Query 5, React Hook Form, Zod 4, Recharts 3, lucide icons, cmdk, dnd-kit |
| API | NestJS 11 (modular monolith, REST under `/api/v1`, OpenAPI at `/api/docs`), Prisma 6 |
| Database | PostgreSQL 16/17 with Row-Level Security |
| Shared | `@splec/shared` — permissions, roles, enums, events, plans, integration catalog, API types, Zod schemas |
| Deployment (demo) | One Docker web service on Render (free) + free managed Postgres (Neon / Supabase) |
