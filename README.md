# Splec Business Suite

**One platform. Multiple businesses. Connected tools. Complete visibility.**

Splec Business Suite is a multi-tenant SaaS business operating system for startups, software/IT service companies, consultancies and agencies:
CRM & sales pipeline, projects, a built-in Jira-style task manager, people & roles, GST-ready invoicing and expenses, an integrations
marketplace, notifications and a data-driven command-center dashboard — with strict company-level data isolation.
Its first customer is **Splec Developers**; it is built to be sold to businesses everywhere.

> Status: **MVP (Phases 1–2 + first slice of Phase 3)**. See [docs/08-roadmap.md](docs/08-roadmap.md) for what's next.
> Anything not implemented is labelled *Coming soon* in the product — nothing is faked.

## What works today

| Area | Highlights |
|---|---|
| Accounts & companies | Company registration & onboarding, login, email verification, password reset, TOTP two-factor auth, rotating refresh sessions with reuse detection, account lockout, company switcher, create additional companies, invitations by secure link |
| Multi-tenancy | Shared schema + `tenant_id` everywhere + **PostgreSQL Row-Level Security (forced)** + app-level scoping, verified by e2e isolation tests |
| Roles & permissions | 59 granular permissions, 8 system roles (Owner, Admin, Project Manager, Team Lead, Employee, Finance, Sales, Client) + custom roles, permission-matrix editor, menu filtered by permission |
| Dashboard | Live KPIs, finance/project/task/workload/client charts, deadlines, alerts, quick actions, per-user customizable widgets |
| CRM | Configurable pipeline Kanban, leads, activities/communication history, follow-ups, lead → client conversion without duplicates, analytics |
| Clients | Clients, contacts, GSTIN/state, outstanding balances, activity |
| Projects & delivery | Projects with health scoring, members, milestones; Jira-style tasks/bugs/stories with keys (e.g. `ZER-12`), Kanban, backlog, comments, activity, dependencies |
| People | Employee directory & profiles, departments, branches, workload & utilization, invitations, deactivation |
| Finance | GST invoices (CGST/SGST vs IGST, export), sequential FY numbering, issue/cancel, manual payments & receipts, refunds, overdue detection, expenses with approvals, financial reports (management figures, clearly labelled) |
| Integrations | Marketplace with honest availability, encrypted per-tenant credentials framework, **signed outgoing webhooks** with retries & delivery log |
| Platform | SaaS plans & trials, usage limits, Super Admin console (tenants, plans) without access to tenants' business data, audit logs |

## Quick start (local, no Docker)

```bash
nvm use 22
npm ci
npm run db:start                         # terminal 1 — embedded PostgreSQL on :54329
npm run db:migrate -w @splec/api
npm run db:seed -w @splec/api            # prints admin password + demo logins
npm run dev                              # terminal 2 — http://localhost:5173  (API :4000, docs /api/docs)
```

Demo company **Nimbus Digital (Demo)** — every user's password is `SplecDemo@2026` (override with `SEED_DEMO_PASSWORD`):

| Email | Role |
|---|---|
| demo@splec.dev | Company Owner |
| priya.pm@demo.splec.dev | Project Manager |
| rahul.lead@demo.splec.dev | Team Lead |
| sneha.dev@demo.splec.dev · arjun.dev@demo.splec.dev · kavya.design@demo.splec.dev | Employee |
| vikram.finance@demo.splec.dev | Finance Manager |
| ananya.sales@demo.splec.dev | Sales Manager |

Platform Super Admin: `admin@splec.dev` (owner of the real, empty **Splec Developers** company).

## Share it with others (free)

See **[docs/12-deployment.md](docs/12-deployment.md)** — one-click Render Blueprint (`render.yaml`) or Render + Neon for a permanent
free database, or the `Dockerfile` on any host. With `DEMO_LOGIN_ENABLED=true`, visitors can click **Explore the demo company**
without an account; anyone can also register their own isolated company.

## Repository layout

```
apps/api        NestJS 11 modular monolith (REST /api/v1, OpenAPI), Prisma 6, PostgreSQL RLS, outbox events
apps/web        React 19 + Vite + Tailwind 4 + Radix UI, TanStack Query, React Hook Form + Zod, Recharts
packages/shared Permissions, roles, enums, events, plans, integration catalog, Zod schemas shared by API & web
docs/           Architecture, ERD, multi-tenancy, RBAC matrix, UX, API design, roadmap, module specs, security, ADRs
scripts/        Embedded dev database, production DB role hardening
```

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | API (watch) + web (Vite) |
| `npm run typecheck` | Type-check shared, API and web |
| `npm run test` | API unit tests + web tests |
| `npm run test:e2e` | API end-to-end tests against the local test DB (incl. tenant isolation) |
| `npm run build` | Production build (shared → API → web) |
| `npm run start:prod -w @splec/api` | Migrate, optional seed, serve API + web on one port |

## Documentation

Start at [docs/README.md](docs/README.md): [architecture](docs/01-product-architecture.md) · [folder structure](docs/02-folder-structure.md) ·
[ERD](docs/03-erd.md) · [multi-tenancy](docs/04-multi-tenancy.md) · [roles & permissions](docs/05-roles-permissions.md) ·
[UX & design system](docs/06-ux-design-system.md) · [API design](docs/07-api-design.md) · [roadmap](docs/08-roadmap.md) ·
[module specs](docs/09-module-specs.md) · [integrations framework](docs/10-integrations-framework.md) · [security](docs/11-security.md) ·
[deployment](docs/12-deployment.md) · [ADRs](docs/adr/).
