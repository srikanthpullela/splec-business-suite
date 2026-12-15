# 05 — Roles & Permissions (RBAC)

Sources of truth: `packages/shared/src/permissions.ts` (catalog) and
`packages/shared/src/roles.ts` (system role templates). The matrix in §6 is **generated** from
those files — regenerate it whenever they change (see §9).

## 1. Model

```mermaid
flowchart LR
  User -->|1..n| Membership
  Membership -->|exactly 1| Role
  Role -->|text array| PermissionKeys["permission keys<br/>e.g. tasks.update"]
  Membership -->|0..n| ProjectMember
  Project -->|manager_id| Membership
```

| Concept | Implementation |
|---|---|
| Permission | A string key `<resource>.<action>` from `PERMISSION_GROUPS` (77 keys in 18 groups). Unknown keys are rejected (`isPermissionKey`). |
| Role | `roles` row per tenant: `key`, `name`, `is_system`, `permissions text[]`. Unique `(tenant_id, key)`. |
| Membership | Exactly one role per membership (`memberships.role_id`). A user can hold different roles in different companies. |
| System roles | 8 templates seeded for every new company: `owner`, `admin`, `project_manager`, `team_lead`, `employee`, `finance_manager`, `sales_manager`, `client`. |
| Custom roles | Created by users with `roles.manage`; any subset of the catalog. |
| Effective permissions | Loaded from the DB on every request (not embedded in the JWT). For an **owner** (`is_owner = true`) the effective set is always every permission in the current catalog (except `portal.access`), so new permissions added in future releases are granted automatically. |

### Enforcement points

1. **API route guard** — every controller method is classified by decorators from
   `apps/api/src/core/auth/auth.decorators.ts`:
   - `@RequirePermissions(a, b)` — requires **all** listed keys (e.g. converting a quotation to an
     invoice needs `quotations.send` **and** `invoices.create`);
   - `@RequireAnyPermission(a, b)` — requires **at least one** key (used for `view_all` /
     `view_assigned` pairs and `time.track` / `time.view_all`);
   - `@Public()` — no authentication (auth flows, health, `/public/*` share links, `/webhooks/*`
     provider callbacks, invitation tokens);
   - `@PlatformAdminOnly()` — platform super admin;
   - `@AllowNoTenant()` — authenticated user without an active company (own account only).

   A missing permission returns `403`. The **route-permission regression test**
   (`apps/api/test/route-permissions.e2e-spec.ts`) enumerates every route at boot and fails if a
   route is neither public, platform-only nor permission-gated, unless it is on a short, reviewed
   member-level allow-list (own session/account, own notifications, permission-filtered search,
   plan catalogue). A route without a permission is reachable by **any** member — including
   portal-only client users — so new member-level routes need an explicit review. The test also
   asserts that public routes are limited to `/auth/*`, `/health`, `/public/*`, `/webhooks/*`
   and `/invitations/token/*`.
2. **Service/row rules** — visibility and ownership rules that depend on data (below).
3. **Web UI** — navigation items, buttons and routes are hidden/disabled with `useCan(...)` built on
   the same keys. **UI checks are convenience only**; the API is authoritative.

## 2. System vs custom roles

| Aspect | System roles | Custom roles |
|---|---|---|
| Created | Automatically at company registration | By users with `roles.manage` |
| `is_system` | `true` | `false` |
| Key | Fixed (`owner`, `admin`, …) | Slug generated from name, unique per tenant |
| Rename / edit permissions | Allowed for all except `owner` (editing resets nothing else; "Reset to default" restores the template) | Allowed |
| Delete | Not allowed | Allowed only when no membership or pending invitation uses it (else `409 ROLE_IN_USE`) |
| `owner` role | Permissions immutable; always all permissions | — |

## 3. Owner protections

- A tenant always has **at least one active owner**. The last owner cannot be deactivated, removed,
  or have their role changed (`409 LAST_OWNER`).
- Only an owner can grant or revoke owner status, or assign the `owner` role (Planned:
  ownership transfer flow with re-authentication).
- Non-owners cannot edit, deactivate or change the role of an owner, even with `employees.update`
  / `employees.deactivate`.
- Users cannot escalate themselves: a user cannot change their own role, and a user with
  `roles.manage` cannot create/edit a role granting permissions they do not hold themselves
  (owners excepted).
- `subscription.manage` (plan changes, billing) is held only by the owner template by default.

## 4. Project-scoped visibility

| Permission | Projects visible | Tasks visible |
|---|---|---|
| `projects.view_all` | All projects in the company | — |
| `projects.view_assigned` | Projects where the user is the **manager** (`projects.manager_id`) or a **member** (`project_members`) | — |
| `tasks.view_all` | — | All tasks in projects the user can see |
| `tasks.view_assigned` | — | Tasks where the user is assignee or reporter (within visible projects) |

Rules:

- A user holding neither `projects.view_*` key cannot list projects; holding neither `tasks.view_*`
  cannot list tasks.
- **Project managers manage the projects they manage**: `projects.update` lets a holder edit
  **all** projects only if they also hold `projects.view_all`; otherwise they can edit only projects
  where they are `manager_id` or have project role `MANAGER`. The same scoping applies to
  `milestones.manage` and to managing project members.
- `projects.create` — the creator becomes the manager by default (and a `MANAGER` project member),
  so a Project Manager with `view_assigned` can immediately see what they created.
- `tasks.update` with `tasks.view_assigned` only lets the user update tasks they can see (assigned
  or reported). Comments require `tasks.comment` + task visibility.
- Finance and sales roles get `projects.view_all` read-only access for context (invoice/project
  linking) without task access.
- Sprints, releases, burndown and velocity follow the same project visibility (reads need a
  `tasks.view_*` key; writes need `sprints.manage` / `releases.manage` on a visible project).
- Search, dashboard widgets and (Planned) AI assistant tools apply the same visibility rules.

### Time tracking rules

| Permission | Effect |
|---|---|
| `time.track` | Track, edit and delete **own** time entries, run the timer, submit own weekly timesheet, see own reports. |
| `time.view_all` | See everyone's entries, timesheets and reports. Cost and billable **amounts** are additionally gated by rate visibility. |
| `time.approve` | Approve / reject / reopen timesheets of people on projects the approver manages or leads, or of their direct reports; with `time.view_all`, of everyone. Nobody decides their own timesheet except the company owner. |

### Quotations

`quotations.view|create|update|delete` cover drafts; `quotations.send` covers sending, share links,
recording a client's decision and conversion. Conversion also requires the target module's create
permission (`invoices.create` or `projects.create`).

### Ideas

The directors' discussion board. Only Owner and Admin (the directors) get `ideas.*` by default; add
`ideas.view` (and `ideas.contribute`) to a custom role to bring someone else into the discussion.
`ideas.view` reads every idea, comment and image; `ideas.contribute` posts ideas, groups, comments
and images and edits or deletes **your own**; `ideas.manage` edits or deletes anyone's idea or group
and deletes any comment (moderation is audited). Comments are only ever edited by their author.

### Assets

Company equipment is for directors too: only Owner and Admin get `assets.*` by default. `assets.view`
sees every asset, who has it, its history, and its photos and invoices; `assets.manage` adds, edits,
hands over, takes back, retires and deletes assets and their files.

### Documents

The company's document library is for directors as well: only Owner and Admin get `documents.*` by
default. `documents.view` browses folders, opens and downloads every file and version and follows
links; `documents.manage` uploads, adds links and new versions, renames, moves and deletes documents,
older versions and (empty) folders. Linking a document to a client or project does not show it to that
project's team or in the client portal.

## 5. System roles at a glance

| Role | Key | Intended for | # permissions |
|---|---|---|---|
| Company Owner | `owner` | Founder; full access incl. subscription & billing | 76 (all except `portal.access`) |
| Company Admin | `admin` | Operations admin; everything except `subscription.manage` | 75 |
| Project Manager | `project_manager` | Runs assigned projects, milestones, tasks, sprints and releases; approves time; manages portal visibility | 23 |
| Team Lead | `team_lead` | Coordinates tasks, sprints and releases on assigned projects; approves time | 13 |
| Employee | `employee` | Works on own tasks; tracks own time | 9 |
| Finance Manager | `finance_manager` | Quotations, invoices, payments, expenses, financial reports; sees all time for billing | 28 |
| Sales Manager | `sales_manager` | Pipeline, leads, clients, quotations | 20 |
| Client | `client` | External customer — portal only | 1 |

When permissions are added to the catalog, a migration back-fills the **system roles of existing
companies** with the new template keys (done for the Phase 3–5 keys and the `ideas.*`, `assets.*` and `documents.*` keys); custom
roles are unchanged.

## 6. Full permission matrix

Generated from `SYSTEM_ROLE_TEMPLATES` × `PERMISSION_GROUPS`. ✅ = granted by default, — = not
granted. Companies may edit every system role except Owner, so a tenant's live matrix may differ;
the **Roles & Permissions** screen shows the live matrix.

| Permission key | Description | Company Owner | Company Admin | Project Manager | Team Lead | Employee | Finance Manager | Sales Manager | Client |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| **Dashboard** | |  |  |  |  |  |  |  |  |
| `dashboard.view` | View dashboard | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| **Ideas** | |  |  |  |  |  |  |  |  |
| `ideas.view` | View ideas & discussions | ✅ | ✅ | — | — | — | — | — | — |
| `ideas.contribute` | Post ideas, comments & images | ✅ | ✅ | — | — | — | — | — | — |
| `ideas.manage` | Manage idea groups & moderate any idea or comment | ✅ | ✅ | — | — | — | — | — | — |
| **Company** | |  |  |  |  |  |  |  |  |
| `company.view` | View company profile | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| `company.manage` | Edit company profile & settings | ✅ | ✅ | — | — | — | — | — | — |
| `departments.manage` | Manage departments & branches | ✅ | ✅ | — | — | — | — | — | — |
| **Employees** | |  |  |  |  |  |  |  |  |
| `employees.view` | View employee directory | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | — |
| `employees.invite` | Invite employees | ✅ | ✅ | — | — | — | — | — | — |
| `employees.update` | Edit employee profiles & roles | ✅ | ✅ | — | — | — | — | — | — |
| `employees.deactivate` | Deactivate / remove employees | ✅ | ✅ | — | — | — | — | — | — |
| `employees.export` | Export employee data | ✅ | ✅ | — | — | — | — | — | — |
| **Roles & Permissions** | |  |  |  |  |  |  |  |  |
| `roles.view` | View roles | ✅ | ✅ | — | — | — | — | — | — |
| `roles.manage` | Create & edit custom roles | ✅ | ✅ | — | — | — | — | — | — |
| **CRM** | |  |  |  |  |  |  |  |  |
| `leads.view` | View leads | ✅ | ✅ | ✅ | — | — | — | ✅ | — |
| `leads.create` | Create leads | ✅ | ✅ | — | — | — | — | ✅ | — |
| `leads.update` | Edit leads & move pipeline stages | ✅ | ✅ | — | — | — | — | ✅ | — |
| `leads.delete` | Delete leads | ✅ | ✅ | — | — | — | — | ✅ | — |
| `leads.export` | Export leads | ✅ | ✅ | — | — | — | — | ✅ | — |
| `clients.view` | View clients | ✅ | ✅ | ✅ | — | — | ✅ | ✅ | — |
| `clients.create` | Create clients | ✅ | ✅ | — | — | — | — | ✅ | — |
| `clients.update` | Edit clients | ✅ | ✅ | — | — | — | — | ✅ | — |
| `clients.delete` | Delete clients | ✅ | ✅ | — | — | — | — | — | — |
| `clients.export` | Export clients | ✅ | ✅ | — | — | — | — | ✅ | — |
| **Projects** | |  |  |  |  |  |  |  |  |
| `projects.view_all` | View all projects | ✅ | ✅ | — | — | — | ✅ | ✅ | — |
| `projects.view_assigned` | View assigned projects | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | — |
| `projects.create` | Create projects | ✅ | ✅ | ✅ | — | — | — | — | — |
| `projects.update` | Edit projects (all, or managed ones) | ✅ | ✅ | ✅ | — | — | — | — | — |
| `projects.delete` | Delete projects | ✅ | ✅ | — | — | — | — | — | — |
| `projects.export` | Export projects | ✅ | ✅ | — | — | — | — | — | — |
| `milestones.manage` | Manage milestones | ✅ | ✅ | ✅ | — | — | — | — | — |
| **Tasks & Tickets** | |  |  |  |  |  |  |  |  |
| `tasks.view_all` | View all tasks in visible projects | ✅ | ✅ | ✅ | ✅ | — | — | — | — |
| `tasks.view_assigned` | View tasks assigned to / reported by me | ✅ | ✅ | — | — | ✅ | — | — | — |
| `tasks.create` | Create tasks, bugs & stories | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | — |
| `tasks.update` | Edit tasks & change status | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | — |
| `tasks.delete` | Delete tasks | ✅ | ✅ | ✅ | — | — | — | — | — |
| `tasks.comment` | Comment on tasks | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | — |
| `sprints.manage` | Plan, start & complete sprints | ✅ | ✅ | ✅ | ✅ | — | — | — | — |
| `releases.manage` | Manage releases | ✅ | ✅ | ✅ | ✅ | — | — | — | — |
| **Time Tracking** | |  |  |  |  |  |  |  |  |
| `time.track` | Track own time & submit timesheets | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | — |
| `time.view_all` | View everyone’s time entries & reports | ✅ | ✅ | ✅ | — | — | ✅ | — | — |
| `time.approve` | Approve or reject timesheets | ✅ | ✅ | ✅ | ✅ | — | — | — | — |
| **Quotations & Proposals** | |  |  |  |  |  |  |  |  |
| `quotations.view` | View quotations | ✅ | ✅ | ✅ | — | — | ✅ | ✅ | — |
| `quotations.create` | Create quotations | ✅ | ✅ | — | — | — | ✅ | ✅ | — |
| `quotations.update` | Edit draft quotations | ✅ | ✅ | — | — | — | ✅ | ✅ | — |
| `quotations.delete` | Delete draft quotations | ✅ | ✅ | — | — | — | ✅ | ✅ | — |
| `quotations.send` | Send, share & convert quotations | ✅ | ✅ | — | — | — | ✅ | ✅ | — |
| **Finance** | |  |  |  |  |  |  |  |  |
| `invoices.view` | View invoices | ✅ | ✅ | — | — | — | ✅ | ✅ | — |
| `invoices.create` | Create draft invoices | ✅ | ✅ | — | — | — | ✅ | — | — |
| `invoices.update` | Edit draft invoices | ✅ | ✅ | — | — | — | ✅ | — | — |
| `invoices.delete` | Delete draft invoices | ✅ | ✅ | — | — | — | ✅ | — | — |
| `invoices.issue` | Issue & cancel invoices | ✅ | ✅ | — | — | — | ✅ | — | — |
| `invoices.export` | Export invoices | ✅ | ✅ | — | — | — | ✅ | — | — |
| `payments.view` | View payments | ✅ | ✅ | — | — | — | ✅ | — | — |
| `payments.record` | Record payments | ✅ | ✅ | — | — | — | ✅ | — | — |
| `payments.refund` | Record refunds | ✅ | ✅ | — | — | — | ✅ | — | — |
| `expenses.view` | View expenses | ✅ | ✅ | — | — | — | ✅ | — | — |
| `expenses.create` | Create expenses | ✅ | ✅ | — | — | — | ✅ | — | — |
| `expenses.update` | Edit expenses | ✅ | ✅ | — | — | — | ✅ | — | — |
| `expenses.delete` | Delete expenses | ✅ | ✅ | — | — | — | ✅ | — | — |
| `expenses.approve` | Approve expenses | ✅ | ✅ | — | — | — | ✅ | — | — |
| `finance.reports` | View financial reports & KPIs | ✅ | ✅ | — | — | — | ✅ | — | — |
| **Documents** | |  |  |  |  |  |  |  |  |
| `documents.view` | View & download company documents | ✅ | ✅ | — | — | — | — | — | — |
| `documents.manage` | Upload, organise & delete documents and folders | ✅ | ✅ | — | — | — | — | — | — |
| **Assets** | |  |  |  |  |  |  |  |  |
| `assets.view` | View company assets & who has them | ✅ | ✅ | — | — | — | — | — | — |
| `assets.manage` | Add, edit, assign & retire assets | ✅ | ✅ | — | — | — | — | — | — |
| **Reports & Analytics** | |  |  |  |  |  |  |  |  |
| `reports.view` | View reports | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ | — |
| `reports.export` | Export reports | ✅ | ✅ | — | — | — | ✅ | — | — |
| **Integrations** | |  |  |  |  |  |  |  |  |
| `integrations.view` | View integrations | ✅ | ✅ | — | — | — | — | — | — |
| `integrations.manage` | Connect & configure integrations | ✅ | ✅ | — | — | — | — | — | — |
| `webhooks.manage` | Manage outgoing webhooks | ✅ | ✅ | — | — | — | — | — | — |
| **Administration** | |  |  |  |  |  |  |  |  |
| `audit.view` | View audit logs | ✅ | ✅ | — | — | — | — | — | — |
| `subscription.view` | View subscription & usage | ✅ | ✅ | — | — | — | ✅ | — | — |
| `subscription.manage` | Change plan & billing | ✅ | — | — | — | — | — | — | — |
| **AI Assistant** | |  |  |  |  |  |  |  |  |
| `ai.use` | Use the AI business assistant | ✅ | ✅ | ✅ | — | — | — | ✅ | — |
| **Client Portal** | |  |  |  |  |  |  |  |  |
| `portal.access` | Access the client portal | — | — | — | — | — | — | — | ✅ |
| `portal.manage` | Invite clients to the portal & manage what they see | ✅ | ✅ | ✅ | — | — | — | — | — |

Totals: Company Owner 76, Company Admin 75, Project Manager 23, Team Lead 13, Employee 9, Finance Manager 28, Sales Manager 20, Client 1 (of 77)

Notes:

- `employees.export`, `projects.export`, `reports.export`, `invoices.export`, `leads.export`,
  `clients.export` guard export endpoints, which are **Planned** (P7/P8); the keys exist now so
  roles don't need migrating later.
- `ai.use` (AI assistant) is Planned P7.
- `payments.refund` guards **recording** a refund against a payment (`POST /payments/:id/refund`,
  status `REFUNDED`, event `payment.refunded`). Refunds are not pushed to a gateway via API yet (Planned).
- Online pay links need `invoices.view` **and** one of `payments.record` / `invoices.issue`.
- `portal.manage` — invite/revoke client portal users and choose what each client sees
  (client-visible projects/tasks, replies to portal comments).

## 7. Platform Super Admin (separate from tenant RBAC)

The platform role is stored on the **user** (`users.platform_role = SUPER_ADMIN`), not on a
membership, and is checked by a dedicated `PlatformAdminGuard` on `/api/v1/platform/*`.

| Capability | Status |
|---|---|
| Platform overview: tenant counts by status, signups, plan distribution, MRR estimate from list prices | MVP |
| List tenants with metadata (name, slug, status, plan, created, owner email) and **aggregate counts** (members, projects, invoices) | MVP |
| Change tenant status (ACTIVE / SUSPENDED / CANCELLED) | MVP |
| Edit plans (price, limits, highlights, visibility) | MVP |
| Platform audit log viewer (`GET /platform/audit-logs`) | MVP |
| Extend trials / change a tenant's plan | Planned P8 |
| Impersonation ("view as") | **Not planned by default**; if ever added: explicit tenant consent, time-boxed, read-only, banner shown, fully audited |

What a super admin **cannot** do: read any tenant's private business records (leads, clients,
projects, tasks, invoices, payments, expenses, employees' profiles, audit log contents). Platform
endpoints return metadata and counts only. A super admin who is also a member of a tenant acts in
that tenant with only their membership's role. All platform mutations are written to
`platform_audit_logs`.

## 8. Client role (portal only) — MVP

- The `client` system role has exactly `portal.access`. A client user is a normal global `users`
  identity with a `memberships` row (role `client`) **plus** a `client_portal_access` row linking
  that membership to exactly one `clients` record. Staff with `portal.manage` invite them from the
  client page or *Settings → Client Portal* (`invitations.client_id` carries the client).
- It grants **no** access to the internal app: internal endpoints require staff permissions, the
  member-level allow-list exposes only the caller's own account/notifications, search is
  permission-filtered, and staff pickers (`GET /employees/options`) require a staff permission. The
  SPA sends portal-only users to `/portal`.
- `/api/v1/portal/*` endpoints require `portal.access` and resolve the caller's client from
  `client_portal_access` inside the tenant transaction; every query is scoped to **tenant + client**
  and anything outside that scope is `404`. Responses are allow-listed, client-safe DTOs.
- Clients see only projects with `client_portal_visible = true`, tasks with `client_visible = true`,
  non-internal comments (`task_comments.is_internal = false`), and their own issued invoices,
  payments and quotations. They can pay via a pay link, accept/decline quotations, comment, and raise
  support requests (created as `SUPPORT` tasks).
- Notifications: client users receive only client-safe notifications; a guard removes any staff
  notification that would otherwise be addressed to a client user.
- Client users don't consume paid seats and are excluded from the employee directory.

## 9. Regenerating the matrix

```bash
npm run build:shared
node -e '
import("./packages/shared/dist/index.js").then(m => {
  const R = m.SYSTEM_ROLE_TEMPLATES;
  console.log("| Permission key | Description | " + R.map(r => r.name).join(" | ") + " |");
  for (const g of m.PERMISSION_GROUPS) for (const p of g.permissions)
    console.log(`| \`${p.key}\` | ${p.label} | ` + R.map(r => r.permissions.includes(p.key) ? "✅" : "—").join(" | ") + " |");
});'
```
