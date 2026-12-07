# 06 — UX & Design System

## 1. Brand identity — "Splec"

Splec should feel **calm, precise and trustworthy** — a tool people keep open all day to run a
business, including its money. It deliberately does not imitate Linear (violet, dark-first),
Jira (blue, dense chrome) or Notion (monochrome document feel).

| Element | Decision |
|---|---|
| Personality | Calm operator: clear hierarchy, generous whitespace, numbers first, no gimmicks |
| Signature colour | **Splec Teal** (deep teal-green) — growth + stability; distinctive among blue/violet SaaS tools |
| Accent | **Saffron** (warm amber) for highlights, "Soon" badges and onboarding moments — a nod to the Indian origin without being decorative |
| Logo | Wordmark "splec" in Inter Variable 650, lower-case, with a monogram mark: a rounded square split diagonally into two interlocking "S" halves (connection of modules). Monogram is used as favicon/PWA icon. |
| Voice | Plain, direct, honest. "Coming soon" instead of fake buttons; amounts always labelled ("Invoiced", "Collected", "Spent"). |
| Imagery | No stock photos. Simple line illustrations (lucide stroke style, 1.5 px) for empty states. Third-party brands shown as neutral monograms (no bundled logos). |

## 2. Design tokens

Tokens are CSS custom properties consumed by Tailwind CSS 4 (`@theme`), switched by
`.dark` on `<html>` (system preference by default, user override stored locally).

### 2.1 Colour — semantic tokens

| Token | Light | Dark | Use |
|---|---|---|---|
| `--background` | `#f8faf9` | `#0b1211` | App background |
| `--surface` | `#ffffff` | `#111a19` | Cards, panels, sidebar |
| `--surface-muted` | `#f1f5f4` | `#16211f` | Table headers, hover rows |
| `--border` | `#e2e8e6` | `#243230` | Dividers, inputs |
| `--foreground` | `#0f1716` | `#e6efed` | Primary text |
| `--muted-foreground` | `#5b6b68` | `#93a6a2` | Secondary text |
| `--primary` | `#0f766e` (teal 700) | `#2dd4bf` (teal 400) | Primary actions, active nav, links |
| `--primary-foreground` | `#ffffff` | `#042f2c` | Text on primary |
| `--accent` | `#f59e0b` (saffron) | `#fbbf24` | Badges, highlights |
| `--ring` | `#14b8a6` | `#5eead4` | Focus ring |
| `--success` | `#15803d` | `#4ade80` | Paid, done, won |
| `--warning` | `#b45309` | `#fbbf24` | Due soon, at risk |
| `--danger` | `#b91c1c` | `#f87171` | Overdue, destructive, lost |
| `--info` | `#1d4ed8` | `#60a5fa` | Informational |

All text/background pairs meet **WCAG 2.2 AA** (≥ 4.5:1 for body text, ≥ 3:1 for large text and
UI component boundaries). Status never relies on colour alone — always text and/or icon.

### 2.2 Chart palette (Recharts)

`#0f766e`, `#f59e0b`, `#6366f1`, `#0ea5e9`, `#e11d48`, `#84cc16`, `#a855f7`, `#64748b` — ordered for
distinguishability; dark-mode variants are 1–2 steps lighter. Pipeline stage colours come from
`DEFAULT_PIPELINE_STAGES`.

### 2.3 Typography

| Token | Value |
|---|---|
| Font | **Inter Variable** (self-hosted `woff2`, `font-display: swap`), `font-feature-settings: "cv11", "ss01"`; numbers use `tabular-nums` in tables and KPIs |
| Mono | `JetBrains Mono`, fallback `ui-monospace` (task keys, IDs, code) |
| Scale | 12 / 13 / 14 (base) / 16 / 18 / 20 / 24 / 30 px |
| Weights | 400 body, 500 labels, 600 headings, 650 wordmark |
| Line height | 1.5 body, 1.25 headings |

### 2.4 Spacing, radius, elevation

| Token | Values |
|---|---|
| Spacing | 4-px base: 0.5 (2), 1 (4), 2 (8), 3 (12), 4 (16), 5 (20), 6 (24), 8 (32), 10 (40), 12 (48) |
| Radius | `--radius-sm` 6 px (inputs, badges), `--radius` 8 px (buttons, cards), `--radius-lg` 12 px (dialogs, sheets), full (avatars, pills) |
| Elevation | `e0` flat + border; `e1` `0 1px 2px rgb(0 0 0 / .05)` cards; `e2` `0 4px 12px rgb(0 0 0 / .08)` popovers/menus; `e3` `0 12px 32px rgb(0 0 0 / .14)` dialogs. Dark mode relies on borders and surface steps more than shadows. |
| Motion | 150 ms ease-out for hover/press, 200 ms for sheets/dialogs; respects `prefers-reduced-motion` |
| Density | Comfortable default (row height 44 px); compact table option (36 px) |

## 3. Component inventory (`apps/web/src/components/ui`)

shadcn-style components built on **Radix UI primitives** (`radix-ui` package) — accessible
behaviour (focus management, ARIA, keyboard) comes from Radix; styling from tokens.

| Category | Components |
|---|---|
| Actions | Button (primary, secondary, outline, ghost, destructive, link; sizes sm/md/lg/icon), IconButton, DropdownMenu, ContextMenu |
| Inputs | Input, Textarea, Select, Combobox (member/client pickers), Checkbox, RadioGroup, Switch, DatePicker, MoneyInput (currency-aware, decimal string), PercentInput, TagInput, FileDrop (Planned) |
| Forms | Form/FormField (React Hook Form + `zodResolver(sharedSchema)`), Label, field-level error, form-level error banner |
| Overlays | Dialog, AlertDialog (destructive confirm), Sheet/Drawer (task & lead detail), Popover, Tooltip, HoverCard |
| Navigation | Sidebar, Breadcrumbs, Tabs, Pagination, CommandPalette (cmdk), CompanySwitcher |
| Data display | Card, StatCard (KPI), Table/DataTable (sort, filter, column visibility, pagination), Badge, StatusBadge (enum → colour + label via `enumLabel`), Avatar/AvatarGroup, Progress, KeyValue list, Timeline (activities), Chart wrappers (Area, Bar, Donut, Line) |
| Boards | KanbanBoard/KanbanColumn/KanbanCard (dnd-kit; keyboard drag support with announcements) |
| Feedback | Toast (sonner-style), Skeleton, Spinner, EmptyState, ErrorState, InlineAlert, ComingSoonBadge, ComingSoonPage |

## 4. Layout

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ [≡] splec  [Company ▾]   Breadcrumbs › …       [⌘K Search] [🔔 3] [Avatar▾]│  Topbar 56px
├─────────────┬────────────────────────────────────────────────────────────┤
│ Sidebar     │  Page header: title · description · primary action        │
│ 248px /     │  ───────────────────────────────────────────────────────── │
│ 64px rail   │  Content (max-w 1440, 24px padding; full-bleed for boards) │
│ (collapsible│                                                            │
│ ⌘B)         │                                                            │
└─────────────┴────────────────────────────────────────────────────────────┘
```

### 4.1 Sidebar navigation

Items are **filtered by permission**; a group with no visible items is hidden. Planned modules show
a **Soon** badge (saffron) and open an honest *Coming soon* page (what it will do, which phase,
link to the integrations marketplace if a connector alternative is planned). No fake data.

| Group | Item | Route | Required permission (any of) | Status |
|---|---|---|---|---|
| Overview | Dashboard | `/` | `dashboard.view` | MVP |
| Business | CRM (pipeline) | `/crm` | `leads.view` | MVP |
| | Leads (list) | `/crm/leads` | `leads.view` | MVP |
| | Clients | `/clients` | `clients.view` | MVP |
| | Proposals | `/proposals` | `leads.view` | Soon (P3) |
| | Projects | `/projects` | `projects.view_all`, `projects.view_assigned` | MVP |
| Project Delivery | Tasks | `/tasks` | `tasks.view_all`, `tasks.view_assigned` | MVP |
| | Tickets | `/tickets` | `tasks.view_all`, `tasks.view_assigned` | Soon (P5) |
| | Backlogs | `/backlog` | `tasks.view_all`, `tasks.view_assigned` | Soon (P2 remainder) |
| | Sprints | `/sprints` | `tasks.view_all` | Soon (P4) |
| | Milestones | `/milestones` | `projects.view_all`, `projects.view_assigned` | MVP (per project) / list Soon |
| | Releases | `/releases` | `projects.view_all`, `projects.view_assigned` | Soon (P4) |
| People | Employees | `/employees` | `employees.view` | MVP |
| | Departments | `/departments` | `employees.view` | MVP |
| | Attendance | `/attendance` | `employees.view` | Soon (P4) |
| | Leave | `/leave` | `employees.view` | Soon (P4) |
| | Time Tracking | `/time` | `tasks.view_all`, `tasks.view_assigned` | Soon (P4) |
| Finance | Quotations | `/quotations` | `invoices.view` | Soon (P3) |
| | Invoices | `/invoices` | `invoices.view` | MVP |
| | Payments | `/payments` | `payments.view` | MVP (manual) |
| | Expenses | `/expenses` | `expenses.view` | MVP |
| | Financial Reports | `/finance/reports` | `finance.reports` | Soon (P3) |
| Resources | Documents | `/documents` | `projects.view_all`, `projects.view_assigned` | Soon (P5) |
| | Assets | `/assets` | `company.view` | Soon |
| | Subscriptions (vendor/SaaS spend) | `/resources/subscriptions` | `expenses.view` | Soon |
| Integrations | Marketplace | `/integrations` | `integrations.view` | MVP |
| | Connected Apps | `/integrations/connected` | `integrations.view` | MVP (lists connections) |
| | API Management | `/integrations/api` | `integrations.manage` | Soon (P6) |
| | Webhooks | `/integrations/webhooks` | `webhooks.manage` | MVP |
| Insights | Analytics | `/analytics` | `reports.view` | Soon (P7) |
| | Reports | `/reports` | `reports.view` | Soon (P7) |
| | AI Assistant | `/ai` | `ai.use` | Soon (P7) |
| Administration | Company Settings | `/settings/company` | `company.view` | MVP |
| | Roles & Permissions | `/settings/roles` | `roles.view` | MVP |
| | Subscription | `/settings/subscription` | `subscription.view` | MVP |
| | Audit Logs | `/settings/audit` | `audit.view` | MVP |

Platform admins additionally see a **Platform** entry (`/platform`) in the avatar menu.

Collapsed sidebar = 64-px icon rail with tooltips; state persisted per device. Active item uses
`--primary` text + 3-px left indicator + `aria-current="page"`.

### 4.2 Global search (⌘K / Ctrl K)

cmdk palette with three sections: **Navigate** (permission-filtered routes), **Records** (debounced
`GET /search?q=` → leads, clients, projects, tasks by key e.g. `SPL-42`, invoices by number,
employees), **Actions** (New task, New lead, New invoice — only if permitted). Recent items stored
locally per tenant. Full keyboard support; results announced to screen readers.

### 4.3 Breadcrumbs, notifications, company switcher

- **Breadcrumbs** from the route tree (`Projects › Website Revamp › Tasks › SPL-42`); last crumb is
  the page title (`aria-current`).
- **Notifications** bell with unread count (`GET /notifications/unread-count`, polled every 60 s and
  refetched on window focus); popover lists latest items with "Mark all read"; full page at
  `/notifications`. Web push is Planned.
- **Company switcher** in the topbar: lists the user's memberships (company name, role); selecting
  calls `POST /auth/switch-tenant`, swaps the in-memory access token, clears the TanStack Query
  cache and navigates to the dashboard. "Create another company" opens the company form
  (`POST /companies`).

### 4.4 States

| State | Pattern |
|---|---|
| Loading | Skeletons that match the final layout (no full-page spinners after first paint); buttons show inline spinner and are disabled during mutation |
| Empty | Illustration + one-sentence explanation + primary action if permitted ("No leads yet — Add your first lead"); different copy for "no results for filter" |
| Error | Inline `ErrorState` with message from `ApiErrorBody.message`, a Retry button and the `requestId` (copyable) for support; 403 shows "You don't have access" with the required permission name; 404 shows "Not found or no access" (never confirms existence across tenants) |
| Optimistic | Kanban moves and notification reads update optimistically and roll back with a toast on failure |
| Offline | Banner "You're offline — changes can't be saved"; mutations disabled (no offline queue in MVP) |

## 5. Accessibility (target WCAG 2.2 AA)

- Radix primitives for dialogs, menus, selects, tabs, tooltips → correct roles, focus trapping and
  restoration, `Esc` to close.
- Visible **focus ring** on every interactive element: 2-px `--ring` outline with 2-px offset
  (`:focus-visible`); never removed.
- Full keyboard operation: skip-to-content link; sidebar arrow-key navigation; Kanban drag via
  keyboard (dnd-kit `KeyboardSensor`, Space to pick up, arrows to move, live-region announcements);
  table row actions reachable by Tab.
- Target size ≥ 24×24 px (WCAG 2.5.8); 40-px touch targets on mobile.
- Forms: every input has a `<label>`; errors linked with `aria-describedby` and announced; no
  colour-only error indication.
- Charts include an accessible data table toggle and text summary.
- Language attribute from company locale; dates/money formatted with `Intl` per company locale and
  currency.
- Automated checks: `eslint-plugin-jsx-a11y`, axe in component/e2e tests (Planned in CI).

## 6. Responsive & mobile web

| Breakpoint | Behaviour |
|---|---|
| ≥ 1280 px | Full sidebar, multi-column dashboards, side-by-side detail panes |
| 768–1279 px | Sidebar collapses to rail; drawers overlay content |
| < 768 px | Sidebar becomes a bottom sheet / hamburger; topbar shows search icon; tables switch to card lists with key fields; Kanban columns scroll horizontally with snap; dialogs become full-height sheets |

## 7. PWA (MVP)

- `manifest.webmanifest` (name, short_name "Splec", teal theme colour, maskable icons 192/512).
- Service worker caches the app shell and static assets (stale-while-revalidate); **API responses
  are not cached** (tenant data must never be served stale across users/tenants on shared devices).
- Installable on Android/desktop Chrome/Edge and iOS (Add to Home Screen).

## 8. Screen inventory (MVP, wireframe level)

| Screen | Route | Layout & key elements |
|---|---|---|
| Login | `/login` | Centered card: email, password, "Forgot password?", Sign in; MFA step (6-digit code input) when `mfaRequired`; lockout message with retry time |
| Register / onboarding wizard | `/register` | Step 1 company (name, business type, country, currency, timezone) → Step 2 owner (name, email, password strength meter, accept terms) → success; post-login checklist on dashboard: verify email, complete company profile (GSTIN, address, invoice prefix), invite team, create first project |
| Dashboard | `/` | KPI StatCards (open leads, pipeline value, active projects, overdue tasks, invoiced this month, collected this month, outstanding receivables, expenses this month — each labelled with period); charts: revenue invoiced vs collected (12 months), pipeline by stage, tasks by status, projects by health; "My tasks" and "Upcoming follow-ups" lists; **Customize** mode to show/hide/reorder widgets (`PUT /dashboard/layout`). Widgets hidden when the user lacks the permission. |
| CRM pipeline (leads Kanban) | `/crm` | Columns = pipeline stages with count + total budget; cards show title, company, budget, assignee avatar, follow-up date (red if overdue); drag to move (`POST /leads/:id/move`); filter bar (assignee, source, tag); "+ Lead" sheet; Won/Lost prompts (lost reason) |
| Lead detail | `/crm/leads/:id` (drawer) | Header with stage selector; fields; activity timeline with composer (note/call/email/meeting/follow-up); **Convert to client** action |
| Clients list / detail | `/clients`, `/clients/:id` | Table (name, type, status, owner, projects, outstanding); detail header with key facts, tabs: Overview, Contacts, Projects, Invoices, Activity |
| Projects list | `/projects` | Table/cards with code, name, client, manager, status badge, health dot, due date, progress %; filters by status/manager/client |
| Project detail | `/projects/:id` | Header (status, priority, dates, health). Tabs: **Overview** (health indicators: schedule, overdue tasks, budget vs expenses, milestone status), **Tasks** (board/list scoped to project), **Milestones**, **Members** (add/remove with project role), **Finance** (invoiced/collected/expenses for the project, permission-gated), **Activity** |
| Task board + list | `/tasks`, `/projects/:id/tasks` | Board columns = 7 statuses (BACKLOG … DONE); cards: key `SPL-42`, title, type icon, priority, assignee, due; swimlane option by assignee; list view with sortable columns and bulk status change |
| Task drawer | `?task=SPL-42` | Right sheet: title, description (markdown), type, status, priority, severity & repro steps (bugs), assignee, reporter, milestone, dates, estimate, labels; comments thread; activity log |
| Employees | `/employees` | Directory table (name, designation, department, role, status); Invite dialog (email, role, department, designation) with "Copy invite link"; pending invitations tab (resend/revoke); employee profile page (employment details, skills, rates — rates visible to `employees.update` only); deactivate/reactivate |
| Roles & permission matrix | `/settings/roles` | Left: roles list (system badge); right: matrix of permission groups × checkboxes with group toggles; Save/Reset to default; owner role read-only |
| Company settings | `/settings/company` | Tabs: Profile (names, logo URL, contact), Tax & legal (GSTIN, PAN, state), Locale (currency, timezone, locale, fiscal year), Invoicing (prefix, next number), Departments |
| Invoices list | `/invoices` | Summary strip: Invoiced / Collected / Outstanding / Overdue (selected period); table with number, client, issue/due dates, total, balance, status |
| Invoice editor | `/invoices/new`, `/invoices/:id` | Client picker (auto tax mode from client vs company state codes, overridable), project, dates, line items (description, HSN/SAC, qty, rate, discount %, GST rate) with live totals (CGST/SGST or IGST); notes/terms; Save draft / Issue; issued invoices read-only with Record payment and Cancel; disclaimer that GST output requires professional review |
| Payments | `/payments` | Table of recorded payments; Record payment dialog (invoice, amount ≤ balance, method, reference, date) |
| Expenses | `/expenses` | Table with category, vendor, amount, project, status; create/edit sheet; Approve/Reject for `expenses.approve`; category totals |
| Integrations marketplace | `/integrations` | Category filter + search; tiles with monogram, name, description, capabilities, availability badge (Available / Soon); only Outgoing Webhooks has an active "Set up" button |
| Webhooks | `/integrations/webhooks` | Endpoints table; create dialog (URL https only, events multi-select from `DOMAIN_EVENTS`); secret shown **once**; Send test; deliveries log with status, response code, duration |
| Subscription | `/settings/subscription` | Current plan + trial countdown, usage vs limits (employees, projects); plan cards from `plans`; change plan (MVP records the change; payment collection Planned) |
| Audit logs | `/settings/audit` | Filterable table (actor, action, entity, date range); row expands to show `changes` diff, IP, request ID |
| Notifications | `/notifications` | List with unread styling, filters, mark read |
| Platform admin | `/platform` | Overview KPIs (tenants by status, signups); Tenants table (metadata + counts, status change with confirm); Plans editor |
| Accept invitation | `/invite/:token` | Shows company, inviter, role; existing user → sign in & accept; new user → set name + password |
| Coming soon | `/soon/:module` | Module description, planned phase, alternatives (e.g. "Connect Jira — coming soon") |

## 9. Mobile app strategy

**Now:** responsive web + installable PWA (above). **Later (after P5):** a native app built with
**Expo / React Native**.

| Topic | Approach |
|---|---|
| Code sharing | Reuse `@splec/shared` as-is (permissions, enums, Zod schemas, API types, events) — it is dependency-free besides `zod`. Business logic stays on the server. |
| API | The same REST API `/api/v1`. Mobile auth uses the same access token; refresh token stored in **SecureStore/Keychain** and sent in the body to a mobile refresh endpoint (cookie-less variant with device binding), still rotating with reuse detection. |
| UI | Native components (not a webview); shared design tokens exported as JSON from the web theme. |
| Offline | Read-through cache (TanStack Query persistence, encrypted storage) for dashboard, my tasks and notifications; **queued mutations only for low-risk actions** (comment, task status change, time entry) with server-side conflict checks (`updatedAt` precondition); no offline financial actions. Cache cleared on logout and company switch. |
| Push notifications | Expo Notifications (FCM/APNs) via a `device_tokens` table (Planned) fed by the notifications consumer; payloads contain no sensitive data (title + deep link only). |
| Priority screens | 1) Dashboard (KPIs), 2) My tasks + task detail/status/comments, 3) Approvals (expenses, leave, timesheets), 4) Notifications, 5) Time tracking (start/stop timer). CRM quick-add lead and client lookup next. |
| Security | Biometric unlock option, jailbreak/root detection warning, certificate pinning considered for enterprise, remote session revoke from web "Active sessions". |
