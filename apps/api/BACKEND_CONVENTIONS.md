# Backend conventions (apps/api)

NestJS 11 modular monolith · Prisma 6 · PostgreSQL with Row-Level Security · Zod validation shared with the web app.
Run commands from the repo root with Node 22: `export PATH=~/.nvm/versions/node/v22.22.2/bin:$PATH`.

## Layout
```
src/core/        infrastructure (do not modify without coordination)
  auth/          guards, decorators (@Public, @RequirePermissions, @RequireAnyPermission, @AllowNoTenant, @PlatformAdminOnly, @Auth)
  db/            PrismaService + Db (tenant()/user()/system()/transaction())
  audit/         AuditService.record(tx, {...})
  events/        EventsService.publish(tx, type, data) (transactional outbox) · EventBus.subscribe() · OutboxDispatcher
  validation/    ZBody / ZQuery / IdParam / ApiZodBody / ApiZodQuery
  errors/        notFound(), forbidden(), conflict(), assertFound()
  mail/          MailService.send({ to, subject, text, action })
  crypto/        CryptoService.encrypt/decrypt (AES-256-GCM), randomToken, sha256, hmacSha256Hex
src/common/      pagination (pageArgs, paginated, orderBy), members (memberInclude, toMemberRef), serialize (money, dateOnly, toDate)
src/modules/<feature>/   <feature>.module.ts, *.controller.ts, *.service.ts, *.spec.ts
test/            e2e tests (*.e2e-spec.ts) against the real test DB; helpers.ts (createTestApp, registerCompany)
```

## Request pipeline
`context middleware (request id)` → `ThrottlerGuard` → `AuthGuard` (verifies Bearer JWT, re-checks ACTIVE membership, loads permissions)
→ `PermissionsGuard` (requires an active company unless `@AllowNoTenant()`, checks permission metadata) → Zod pipe → controller → service.

Every route is authenticated by default. Use `@Public()` only for genuinely public endpoints.

## Tenancy rules (non-negotiable)
1. All tenant data access goes through `this.db.tenant(async (tx) => { ... })`. It opens a transaction and sets the RLS context
   (`app.current_tenant_id`, `app.current_user_id`). Nested `db.tenant` calls reuse the same transaction (atomic).
   Never use `this.db.prisma.<tenantModel>` directly — without context RLS returns zero rows / rejects writes (fail closed).
2. Always set `tenantId` explicitly on creates (`tenantId: auth.tenantId`) and include it in `where` for reads/updates
   (`where: { id, tenantId }`) — belt and braces on top of RLS.
3. Any foreign id received from a client (clientId, projectId, assigneeId=membershipId, stageId, …) MUST be validated by
   loading it inside the same `tx` (e.g. `await tx.client.findFirst({ where: { id, tenantId } })` → 400/404 if missing).
   FK constraints do not see RLS, so this check is what prevents cross-tenant references.
4. `this.db.system(reason, fn)` bypasses RLS. Only for platform admin aggregates / outbox / token lookups. Always pass a reason.
5. Use `requireAuth()` (from core/auth/auth.decorators) or the `@Auth()` param decorator to get `{ userId, tenantId, membershipId, permissions, isOwner }`.

## Controllers
```ts
@ApiTags('Projects')
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  @RequireAnyPermission('projects.view_all', 'projects.view_assigned')
  @ApiZodQuery(projectListQuerySchema)
  list(@ZQuery(projectListQuerySchema) q: ProjectListQuery) { return this.projects.list(q); }

  @Post()
  @RequirePermissions('projects.create')
  @ApiZodBody(createProjectSchema)
  create(@ZBody(createProjectSchema) body: CreateProjectInput) { return this.projects.create(body); }

  @Patch(':id')
  @RequirePermissions('projects.update')
  update(@IdParam() id: string, @ZBody(updateProjectSchema) body: UpdateProjectInput) { ... }
}
```
- Zod schemas + inferred types live in `packages/shared/src/schemas/<module>.ts` (shared with web forms). After editing shared, run
  `npm run build -w @splec/shared` (the API imports the compiled package; jest maps it to source automatically).
- Lists accept `?page&pageSize&q&sort` (extend `listQuerySchema`) and return `Paginated<T>` via `paginated(items, total, q)`.
- Return plain DTOs (map Prisma rows; money via `money()`, @db.Date via `dateOnly()`). Never return secrets/hashes.
- Status codes: POST create → 201 (default), actions (`/:id/move`, `/:id/issue`) → `@HttpCode(200)`, deletes → `@HttpCode(204)`.

## Services
```ts
@Injectable()
export class ProjectsService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly events: EventsService) {}

  create(input: CreateProjectInput) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      if (input.clientId) assertFound(await tx.client.findFirst({ where: { id: input.clientId, tenantId: auth.tenantId! } }), 'Client');
      const project = await tx.project.create({ data: { tenantId: auth.tenantId!, ...mapped } });
      await this.audit.record(tx, { action: 'project.created', entityType: 'project', entityId: project.id, summary: `Created ${project.name}` });
      await this.events.publish(tx, 'project.created', { projectId: project.id, name: project.name });
      return toDto(project);
    });
  }
}
```
- Audit important create/update/delete/approve/financial/admin/integration operations (include `changes: AuditService.diff(before, after)` on updates).
- Publish domain events from `@splec/shared` `DOMAIN_EVENTS` for meaningful state changes.
- Subscribe to events in `onModuleInit` via `EventBus.subscribe(type, 'handler-name', async (event) => ...)`; handlers must be idempotent and use `this.db.tenant(fn, { tenantId: event.tenantId })`.
- Soft-deleted models (`deletedAt`): filter `deletedAt: null` in all reads.
- Errors: throw `notFound('Project')`, `forbidden(...)`, `conflict(...)`, or Nest `BadRequestException({ message, code, details })`.

## Testing
- Unit tests: `src/**/*.spec.ts` (pure logic, e.g. GST math, health score). Run: `npm run test -w @splec/api`.
- E2E: `test/<feature>.e2e-spec.ts` using `createTestApp()` + `registerCompany()` from `test/helpers.ts`. Each test registers fresh
  companies (random names), so suites can run in parallel with others. Always include at least one cross-tenant isolation test
  (company B cannot read/update/reference company A's records → 404/400) and one permission test.
  Run a single file: `npx jest --config jest.e2e.config.js --runInBand test/<feature>.e2e-spec.ts` (from apps/api).
- The local DB must be running (`npm run db:start` at repo root; it already is during the build).

## Schema
`prisma/schema.prisma` is owned centrally. Do not change it without being asked; if something is truly missing, report it.
