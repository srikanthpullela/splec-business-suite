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
| Permission | A string key `<resource>.<action>` from `PERMISSION_GROUPS` (59 keys in 13 groups). Unknown keys are rejected (`isPermissionKey`). |
| Role | `roles` row per tenant: `key`, `name`, `is_system`, `permissions text[]`. Unique `(tenant_id, key)`. |
| Membership | Exactly one role per membership (`memberships.role_id`). A user can hold different roles in different companies. |
| System roles | 8 templates seeded for every new company: `owner`, `admin`, `project_manager`, `team_lead`, `employee`, `finance_manager`, `sales_manager`, `client`. |
| Custom roles | Created by users with `roles.manage`; any subset of the catalog. |
| Effective permissions | Loaded from the DB on every request (not embedded in the JWT). For an **owner** (`is_owner = true`) the effective set is always every permission in the current catalog (except `portal.access`), so new permissions added in future releases are granted automatically. |

### Enforcement points

1. **API route guard** — `@RequirePermissions('invoices.issue')` on each controller method;
   `PermissionsGuard` returns `403 FORBIDDEN` (`code: "MISSING_PERMISSION"`) when absent. Multiple
   keys on one route mean "any of" (`hasAnyPermission`), used for view_all / view_assigned pairs.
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
- Search, dashboard widgets and (Planned) AI assistant tools apply the same visibility rules.

## 5. System roles at a glance

| Role | Key | Intended for | # permissions |
|---|---|---|---|
| Company Owner | `owner` | Founder; full access incl. subscription & billing | 58 (all except `portal.access`) |
| Company Admin | `admin` | Operations admin; everything except `subscription.manage` | 57 |
| Project Manager | `project_manager` | Runs assigned projects, milestones, tasks | 16 |
| Team Lead | `team_lead` | Coordinates tasks on assigned projects | 9 |
| Employee | `employee` | Works on own tasks | 8 |
| Finance Manager | `finance_manager` | Invoices, payments, expenses, financial reports | 22 |
| Sales Manager | `sales_manager` | Pipeline, leads, clients | 15 |
| Client | `client` | External customer — portal only | 1 |

## 6. Full permission matrix

Generated from `SYSTEM_ROLE_TEMPLATES` × `PERMISSION_GROUPS`. ✅ = granted by default, — = not
granted. Companies may edit every system role except Owner, so a tenant's live matrix may differ;
the **Roles & Permissions** screen shows the live matrix.

| Permission key | Description | Company Owner | Company Admin | Project Manager | Team Lead | Employee | Finance Manager | Sales Manager | Client |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| **Dashboard** | |  |  |  |  |  |  |  |  |
| `dashboard.view` | View dashboard | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — |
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

Totals: Company Owner 58, Company Admin 57, Project Manager 16, Team Lead 9, Employee 8, Finance Manager 22, Sales Manager 15, Client 1 (of 59)

Notes:

- `employees.export`, `projects.export`, `reports.export`, `invoices.export`, `leads.export`,
  `clients.export` guard export endpoints, which are **Planned** (P7/P8); the keys exist now so
  roles don't need migrating later.
- `ai.use` (AI assistant) is Planned P7; `portal.access` (client portal) is Planned P5.
- `payments.refund` guards refund recording (Planned P3 with gateways); manual refunds are recorded
  as payment status `REFUNDED`.

## 7. Platform Super Admin (separate from tenant RBAC)

The platform role is stored on the **user** (`users.platform_role = SUPER_ADMIN`), not on a
membership, and is checked by a dedicated `PlatformAdminGuard` on `/api/v1/platform/*`.

| Capability | Status |
|---|---|
| Platform overview: tenant counts by status, signups, plan distribution, MRR estimate from list prices | MVP |
| List tenants with metadata (name, slug, status, plan, created, owner email) and **aggregate counts** (members, projects, invoices) | MVP |
| Change tenant status (ACTIVE / SUSPENDED / CANCELLED) | MVP |
| Edit plans (price, limits, highlights, visibility) | MVP |
| Extend trials / change a tenant's plan | Planned P8 |
| Impersonation ("view as") | **Not planned by default**; if ever added: explicit tenant consent, time-boxed, read-only, banner shown, fully audited |

What a super admin **cannot** do: read any tenant's private business records (leads, clients,
projects, tasks, invoices, payments, expenses, employees' profiles, audit log contents). Platform
endpoints return metadata and counts only. A super admin who is also a member of a tenant acts in
that tenant with only their membership's role. All platform mutations are written to
`platform_audit_logs`.

## 8. Client role (portal only)

- The `client` system role has exactly `portal.access`. It grants **no** access to the internal
  app: the internal navigation, `/api/v1/*` internal endpoints and the dashboard all require other
  keys.
- The client portal (Planned P5) uses separate `/api/v1/portal/*` endpoints guarded by
  `portal.access`, scoped to the client record linked to the portal user (`client_portal_users`),
  and shows only projects with `client_portal_visible = true`, non-internal comments
  (`task_comments.is_internal = false`), issued invoices and shared documents.
- Until P5 ships, inviting someone with the `client` role is disabled in the UI.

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
