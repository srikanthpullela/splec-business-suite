# Elqyra Business Suite

**One platform. Multiple businesses. Connected tools. Complete visibility.**

Elqyra Business Suite is a multi-tenant SaaS business operating system for startups, software/IT service companies, consultancies and agencies:
CRM & sales pipeline, projects, a built-in Jira-style task manager, people & roles, GST-ready invoicing and expenses, an integrations
marketplace, notifications and a data-driven command-center dashboard — with strict company-level data isolation.
Its first customer is **Elqyra** itself; it is built to be sold to businesses everywhere.

> Status: **Phases 1–5 delivered** (core, business management, finance, team & engineering, client portal) — integrations marked **Beta** where noted. See [docs/08-roadmap.md](docs/08-roadmap.md) for what's next (integration marketplace depth, AI assistant, commercial launch).
> Anything not implemented is labelled *Coming soon* in the product — nothing is faked.

## What works today

| Area | Highlights |
|---|---|
| Accounts & companies | Company registration & onboarding, login, email verification, password reset, TOTP two-factor auth, rotating refresh sessions with reuse detection, account lockout, company switcher, create additional companies, invitations by secure link |
| Multi-tenancy | Shared schema + `tenant_id` everywhere + **PostgreSQL Row-Level Security (forced)** + app-level scoping, verified by e2e isolation tests |
| Roles & permissions | 77 granular permissions, 8 system roles (Owner, Admin, Project Manager, Team Lead, Employee, Finance, Sales, Client) + custom roles, permission-matrix editor, menu filtered by permission |
| Dashboard | Live KPIs, finance/project/task/workload/client charts, deadlines, alerts, quick actions, per-user customizable widgets, business switching, optional WHERE aggregate snapshot and owner-only people list |
| Ideas | Directors' discussion board: ideas written in markdown with images (paste or drop), organised in groups; select any passage to ask a question or comment on it, Word-style (threads with replies, resolve and reopen); a discussion below each idea; in-app notifications and director email alerts |
| Documents | Directors' document library: nested folders, upload by button, drag-and-drop or paste, every version kept with notes, links to files in Google Drive or Dropbox, optional client / project, search, preview and download |
| Assets | Directors' register of laptops, phones, licences and other equipment: tags (`AST-0001`), who has what and since when, handovers and returns with history, warranty alerts, purchase value, photos and invoices, CSV export |
| CRM | Configurable pipeline Kanban, leads, activities/communication history, follow-ups, lead → client conversion without duplicates, analytics |
| Clients | Clients, contacts, GSTIN/state, outstanding balances, activity |
| Projects & delivery | Projects with health scoring, members, milestones; Jira-style tasks/bugs/stories with keys (e.g. `ZER-12`), Kanban (the default view), backlog, comments, activity, dependencies, screenshots and PDFs on tickets (paste, drop or upload) |
| People | Employee directory & profiles, departments, branches, workload & utilization, invitations, deactivation |
| Finance | GST invoices (CGST/SGST vs IGST, export), sequential FY numbering, issue/cancel, **PDF download & email**, manual payments & receipts, refunds, overdue detection, expenses with receipts (images or PDFs) and approvals, financial reports (management figures, clearly labelled) |
| Quotations & proposals | Versioned GST quotations, PDF + email, public approval link (accept/decline), convert to invoice or project without re-typing |
| Online payments (Beta) | Razorpay per company: public pay links, hosted Checkout (UPI/cards/net banking), signed webhooks, exactly-once reconciliation |
| Time tracking | Timer, manual entries, weekly timesheets with approvals, billable vs non-billable, estimate vs actual, reports |
| Agile | Sprint planning, start/complete with carry-over, burndown/burnup, velocity, releases with generated changelogs |
| Dev integrations (Beta) | GitHub (repos ↔ projects, signed webhooks, commits/PRs/CI runs on tasks by key) and Jira Cloud (import & re-sync without duplicates) |
| Client portal | Clients log in to see only their visible projects, deliverables, invoices (Pay now), quotes (approve), support requests and discussions |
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

Demo company **Nimbus Digital (Demo)** — created by the seed when `SEED_DEMO_DATA=true`: locally (`npm run db:seed`,
`npm run demo`) or on a server with `SEED_DEMO_DATA` and `DEMO_LOGIN_ENABLED` set to `true`. The live site has no demo
company. Every demo user's password is `ElqyraDemo@2026` (override with `SEED_DEMO_PASSWORD`):

| Email | Role |
|---|---|
| demo@demo.elqyra.com | Company Owner |
| priya.pm@demo.elqyra.com | Project Manager |
| rahul.lead@demo.elqyra.com | Team Lead |
| sneha.dev@demo.elqyra.com · arjun.dev@demo.elqyra.com · kavya.design@demo.elqyra.com | Employee |
| vikram.finance@demo.elqyra.com | Finance Manager |
| ananya.sales@demo.elqyra.com | Sales Manager |
| client@demo.elqyra.com | Client portal user (Zenith Retail) — opens at `/portal` |

Platform Super Admin: `admin@elqyra.com` (owner of the real, empty **Elqyra** company).
The seed gives the platform admin's companies (Enterprise) and the demo company an open-ended plan instead of the 14-day
trial; companies that sign up still start with the trial.

## Share it with others (free)

**Live deployment:** <https://splec-business-suite.onrender.com> (Render free tier — after 15 idle minutes the first visit
takes about a minute to wake the server). It has no demo company: sign in, or register your own company. Every push to
`main` redeploys it; add `[skip render]` to a commit message to skip.


- **Quick, temporary:** `npm run demo` (in Terminal) runs everything and prints a public HTTPS link. It works while your computer is
  awake and the command runs; the address changes each time it restarts.
- **Permanent:** see **[docs/12-deployment.md](docs/12-deployment.md)** — Render Blueprint (`render.yaml`) with a free Neon
  database that doesn't expire, or the `Dockerfile` on any host. With `DEMO_LOGIN_ENABLED=true`, visitors can click **Explore the demo company**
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
| `npm run test:e2e` | API end-to-end tests against the local test DB (incl. tenant isolation, client-portal isolation and a route-permission audit) |
| `npm run build` | Production build (shared → API → web) |
| `npm run start:prod -w @splec/api` | Migrate, optional seed, serve API + web on one port |

## Documentation

Start at [docs/README.md](docs/README.md): [architecture](docs/01-product-architecture.md) · [folder structure](docs/02-folder-structure.md) ·
[ERD](docs/03-erd.md) · [multi-tenancy](docs/04-multi-tenancy.md) · [roles & permissions](docs/05-roles-permissions.md) ·
[UX & design system](docs/06-ux-design-system.md) · [API design](docs/07-api-design.md) · [roadmap](docs/08-roadmap.md) ·
[module specs](docs/09-module-specs.md) · [integrations framework](docs/10-integrations-framework.md) · [security](docs/11-security.md) ·
[deployment](docs/12-deployment.md) · [ADRs](docs/adr/).

Working from another computer, or with an AI agent? [AGENTS.md](AGENTS.md) lists the accounts, services,
deploy flow, local setup and conventions, and where each secret lives (secrets are never in the repo).
