# 02 — Folder Structure & Module Conventions

Elqyra Business Suite is an **npm-workspaces monorepo** (`package.json` → `"workspaces": ["packages/*", "apps/*"]`).
Node ≥ 20.19 (`.nvmrc`). One `npm install` at the root links `@splec/shared` into both apps.

## 1. Top level

```text
splec-business-suite/
├── apps/
│   ├── api/                 # @splec/api — NestJS 11 modular monolith (REST /api/v1)
│   └── web/                 # @splec/web — React 19 + Vite 7 SPA / PWA
├── packages/
│   └── shared/              # @splec/shared — permissions, roles, enums, events, plans,
│                            #   integration catalog, API types, Zod schemas
├── docs/                    # this documentation (architecture, ERD, ADRs, specs)
│   └── adr/                 # Architecture Decision Records
├── scripts/
│   └── dev-db.mjs           # embedded PostgreSQL 17 for local dev (no Docker needed)
├── infra/                   # Dockerfile, render.yaml, deployment helpers (see docs/12-deployment.md)
├── .local/                  # git-ignored: embedded Postgres data dir (.local/pgdata)
├── package.json             # workspace scripts: dev, build, typecheck, test, db:start, db:setup
├── .nvmrc  .editorconfig  .prettierrc  .npmrc  .gitignore
└── README.md
```

Root scripts:

| Script | Does |
|---|---|
| `npm run db:start` | Starts embedded PostgreSQL on `localhost:54329`, creates role `splec_app` (`NOSUPERUSER NOBYPASSRLS`) and databases `splec`, `splec_test` |
| `npm run db:setup` | `prisma migrate deploy` + seed |
| `npm run dev` | Builds shared, runs API (`nest start --watch`) and web (Vite) concurrently |
| `npm run build` | shared → api → web |
| `npm run typecheck` / `test` / `test:e2e` | Across workspaces |

## 2. `apps/api`

```text
apps/api/
├── prisma/
│   ├── schema.prisma            # full data model (source of truth)
│   ├── migrations/              # 2026…_init, 2026…_rls (RLS applied as a migration)
│   ├── sql/rls.sql              # idempotent RLS policies (re-run after schema changes)
│   └── seed.ts                  # plans, platform admin + "Elqyra" company, demo company
├── scripts/
│   └── apply-rls.mjs            # applies prisma/sql/rls.sql (used by db:push)
├── src/
│   ├── main.ts                  # bootstrap: helmet, CORS, cookie-parser, /api prefix,
│   │                            #   versioning, Swagger at /api/docs, SPA static serving
│   ├── app.module.ts
│   ├── common/                  # framework glue with no business meaning
│   │   ├── decorators/          # @Public, @RequirePermissions, @CurrentContext, @SystemContext
│   │   ├── filters/             # global exception filter → ApiErrorBody
│   │   ├── interceptors/        # request-id, logging, Decimal→string serialization
│   │   ├── pipes/               # ZodValidationPipe
│   │   └── utils/               # pagination helpers, money helpers, crypto helpers
│   ├── core/                    # cross-cutting infrastructure modules
│   │   ├── config/              # typed env config (validated with Zod at startup)
│   │   ├── db/                  # PrismaService, Db.tenant(ctx, fn), Db.system(reason, fn)
│   │   ├── auth/                # JwtAuthGuard, token service, sessions, password, MFA, lockout
│   │   ├── tenancy/             # RequestContext {userId, tenantId, membershipId, permissions, isOwner}
│   │   ├── rbac/                # PermissionsGuard, project-visibility helpers
│   │   ├── audit/               # AuditService (tenant) + PlatformAuditService
│   │   ├── events/              # OutboxService.publish(tx, event), dispatcher, JobQueue, consumers
│   │   └── mail/                # MailService (SMTP via nodemailer; logs links when SMTP absent)
│   └── modules/                 # feature modules (one folder per bounded context)
│       ├── auth/                # /auth/* controllers (register, login, refresh, MFA, …)
│       ├── companies/           # POST /companies, /company/profile
│       ├── departments/
│       ├── employees/
│       ├── invitations/
│       ├── roles/
│       ├── dashboard/
│       ├── ideas/               # idea groups, ideas, comments on passages, images
│       ├── crm/                 # pipeline stages, leads, lead activities, conversion
│       ├── clients/             # clients + contacts
│       ├── projects/            # projects, members, milestones, health
│       ├── tasks/               # tasks, comments, activity
│       ├── finance/             # invoices (GST), payments, expenses
│       ├── notifications/
│       ├── audit-logs/
│       ├── integrations/        # catalog, connections, connector registry
│       ├── webhooks/            # endpoints, deliveries, signer
│       ├── subscription/        # plans, subscription, trial
│       ├── search/
│       ├── platform/            # /platform/* (super admin only)
│       └── health/
└── test/
    ├── e2e/                     # supertest against a real Postgres (splec_test) with RLS
    │   ├── tenant-isolation.e2e-spec.ts
    │   ├── rls-coverage.e2e-spec.ts
    │   ├── auth.e2e-spec.ts
    │   └── …
    └── unit/                    # pure logic: GST math, token rotation, permission checks
```

### Feature-module anatomy

```text
modules/tasks/
├── tasks.module.ts
├── tasks.controller.ts          # HTTP only: routes, @RequirePermissions, Zod pipes, Swagger
├── tasks.service.ts             # business rules, runs inside Db.tenant
├── task-key.ts                  # small pure helpers (unit-testable)
└── tasks.mapper.ts              # Prisma row → API DTO (camelCase, money as string)
```

### Conventions

1. **Controller → Service → `Db.tenant` transaction.** Controllers never touch Prisma.
   ```ts
   @Patch(':id')
   @RequirePermissions('tasks.update')
   update(@Ctx() ctx: RequestContext, @Param('id', UuidPipe) id: string,
          @Body(new ZodPipe(updateTaskSchema)) dto: UpdateTaskInput) {
     return this.tasks.update(ctx, id, dto);
   }

   // service
   update(ctx: RequestContext, id: string, dto: UpdateTaskInput) {
     return this.db.tenant(ctx, async (tx) => {
       const task = await tx.task.findFirst({ where: { id, deletedAt: null } });
       if (!task) throw new NotFoundException();          // other tenants' rows are invisible
       await this.rbac.assertCanSeeProject(tx, ctx, task.projectId);
       if (dto.assigneeId) await this.members.assertActiveMember(tx, dto.assigneeId);
       const updated = await tx.task.update({ where: { id }, data: { ... } });
       await this.audit.log(tx, ctx, { action: 'task.updated', entityType: 'task', entityId: id, changes });
       await this.outbox.publish(tx, ctx, 'task.status_changed', { ... });
       return toTaskDto(updated);
     });
   }
   ```
2. **Schemas live in `@splec/shared`.** API pipes and web forms import the same Zod schema;
   inferred types (`z.infer`) are the DTO types. See [ADR 0005](adr/0005-shared-zod-schemas.md).
3. **Never accept `tenantId` from input.** It comes from `RequestContext` only. Writes set
   `tenantId: ctx.tenantId` explicitly; RLS `WITH CHECK` rejects mismatches anyway.
4. **Validate foreign IDs inside the tenant transaction** (look up `clientId`, `projectId`,
   `assigneeId`… via `tx`). A cross-tenant ID is simply not found → `404`/`400`.
5. **Audit + outbox in the same transaction** as the change.
6. **Soft delete** where the schema has `deleted_at` (tenants, clients, leads, projects, tasks);
   queries filter `deletedAt: null`.
7. **Money** handled with `Prisma.Decimal` / integer paise arithmetic, serialized as strings.
8. **System context** (`Db.system(reason, fn)`) is only allowed in `core/events` (dispatcher),
   `modules/platform`, and invitation-token lookup; every use is audited. Lint/review rule.

## 3. `apps/web`

```text
apps/web/
├── index.html
├── public/                      # favicon, PWA icons, manifest.webmanifest
├── vite.config.ts               # dev proxy /api → http://localhost:3000
└── src/
    ├── main.tsx
    ├── app/
    │   ├── router/              # React Router 7 route tree, lazy routes, guards
    │   │                        #   (RequireAuth, RequirePermission, RequirePlatformAdmin)
    │   ├── layout/              # AppShell: sidebar, topbar, breadcrumbs, company switcher
    │   ├── navigation/          # nav config: groups, items, required permissions, "Soon" flags
    │   └── providers.tsx        # QueryClient, theme, toaster, auth provider
    ├── components/
    │   └── ui/                  # shadcn-style primitives on radix-ui: button, input, dialog,
    │                            #   sheet, dropdown-menu, select, tabs, table, badge, card,
    │                            #   command (cmdk), tooltip, toast, skeleton, empty-state…
    ├── features/                # one folder per product area
    │   ├── auth/                # login, register wizard, MFA, reset, verify, accept-invite
    │   ├── dashboard/
    │   ├── ideas/               # ideas list, idea page with Word-style comments, markdown editor
    │   ├── crm/                 # pipeline board (dnd-kit), lead drawer
    │   ├── clients/
    │   ├── projects/
    │   ├── tasks/               # board + list, task drawer
    │   ├── employees/  departments/  roles/
    │   ├── finance/             # invoices, invoice editor, payments, expenses
    │   ├── notifications/  audit/  integrations/  subscription/  settings/
    │   ├── search/              # ⌘K command palette
    │   ├── platform/            # super admin
    │   └── coming-soon/         # honest placeholder for planned modules
    └── lib/
        ├── api.ts               # fetch wrapper: Bearer token in memory, single-flight refresh
        │                        #   with X-Splec-CSRF: 1, ApiError from ApiErrorBody
        ├── auth.ts              # session store (access token in memory only)
        ├── format.ts            # money/date formatting with company locale & currency
        ├── permissions.ts       # can(), useCan() built on @splec/shared
        └── query-keys.ts
```

Feature folder anatomy: `api.ts` (TanStack Query hooks), `pages/`, `components/`, and forms using
React Hook Form + `zodResolver(sharedSchema)`.

## 4. `packages/shared`

```text
packages/shared/src/
├── index.ts                 # barrel export
├── permissions.ts           # PERMISSION_GROUPS, PermissionKey, ALL_PERMISSIONS, hasAnyPermission
├── roles.ts                 # SYSTEM_ROLE_KEYS, SYSTEM_ROLE_TEMPLATES
├── enums.ts                 # mirrors Prisma enums + DEFAULT_PIPELINE_STAGES, INDIAN_STATES
├── events.ts                # DOMAIN_EVENTS, DomainEventEnvelope
├── plans.ts                 # PLAN_DEFINITIONS, TRIAL_DAYS (14), TRIAL_PLAN_KEY ('professional')
├── integrations.ts          # INTEGRATION_PROVIDERS with honest availability
├── types.ts                 # Paginated<T>, ApiErrorBody, AuthSession, LoginResponse, MemberRef…
└── schemas/                 # Zod 4: common, auth, company, people, crm, projects, finance, platform
```

Built to `dist/` (ESM + `.d.ts`) by `npm run build:shared`; must be built before API/web.
Rule: **no runtime dependencies besides `zod`**, no Node- or browser-specific APIs, so it can also
be used by the future Expo/React Native app.

## 5. `docs`, `scripts`, `infra`

| Folder | Contents |
|---|---|
| `docs/` | Numbered design docs, `adr/` decision records. Updated in the same PR as code changes. |
| `scripts/` | Developer tooling (`dev-db.mjs`). No production code. |
| `infra/` | Container & hosting config (Dockerfile, Render blueprint). See [12-deployment.md](12-deployment.md). |
