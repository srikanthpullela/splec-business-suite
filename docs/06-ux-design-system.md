# 06 — UX & Design System

## 1. Brand identity — "Elqyra"

Elqyra should feel **calm, precise and trustworthy** — a tool people keep open all day to run a
business, including its money. The look comes from [elqyra.com](https://elqyra.com): deep "night"
teal surfaces, a bright "lumen" teal accent and mint highlights.

| Element | Decision |
|---|---|
| Personality | Calm operator: clear hierarchy, generous whitespace, numbers first, no gimmicks |
| Signature colours | **Night** `#0A2A33` (sidebar, auth brand panel, browser theme colour), **petrol** `#0F3B45` (logo wordmark, default document colour), **lumen** `#2FA897` and **mint** `#6EE0C8` (accents, dark-mode primary) |
| Accent | **Amber** `#F2B544` and **coral** `#F07A6A` for charts and highlights |
| Logo | The elqyra.com artwork: a rounded night-to-teal tile with three slanted bars and a glowing dot, plus the lower-case "elqyra" wordmark. `ElqyraMark` / `ElqyraLogo` in `apps/web/src/components/brand.tsx`; the wordmark is petrol on light surfaces and white inside any `.dark` scope, where the tile also gets a faint white edge. Favicon (SVG), Apple touch icon and 512-px icon live in `apps/web/public`. |
| Voice | Plain, direct, honest. "Coming soon" instead of fake buttons; amounts always labelled ("Invoiced", "Collected", "Spent"). Product name "Elqyra" in sentences; "Elqyra Business Suite" only where the full name is needed (page `<title>`, API docs). |
| Imagery | No stock photos. Simple line illustrations (lucide stroke style, 1.5 px) for empty states. Third-party brands shown as neutral monograms (no bundled logos). |

## 2. Design tokens

Tokens are CSS custom properties in `apps/web/src/index.css`, consumed by Tailwind CSS 4
(`@theme`), switched by `.dark` on `<html>` (system preference by default, user override stored
locally). Components only use the semantic names, so they never change with the palette.

### 2.1 Colour — semantic tokens

| Token | Light | Dark | Use |
|---|---|---|---|
| `--background` | `#ffffff` | `#071e24` | App background |
| `--card` / `--popover` | `#ffffff` | `#0a2a33` / `#0d3540` | Cards, menus, dialogs |
| `--muted` | `#f2f6f5` (mist) | `#0d3540` | Table headers, hover rows |
| `--border` | `#d9e3e2` (line) | `#1b3d46` | Dividers, inputs |
| `--foreground` | `#132a30` (ink) | `#e2eceb` | Primary text |
| `--muted-foreground` | `#56696e` (slate) | `#8faeb0` | Secondary text |
| `--primary` | `#1a7468` (teal) | `#3cc4ae` (lumen–mint) | Primary actions, links |
| `--primary-foreground` | `#ffffff` | `#052026` | Text on primary |
| `--primary-soft` | `#e3f3ef` | `#0e3d40` | Selected rows, default badges, icon tiles |
| `--ring` | `#259484` | `#3cc4ae` | Focus ring |
| `--success` | `#25702a` | `#6bc46f` | Paid, done, won |
| `--warning` | `#8a5a00` | `#f2b544` (amber) | Due soon, at risk |
| `--destructive` | `#b3261e` | `#ff8a80` | Overdue, destructive, lost |
| `--info` | `#1d4ed8` | `#74aeff` | Informational |
| `--sidebar` | `#0a2a33` (night) | `#0a2a33` | Sidebar in both themes; it renders inside a `.dark` scope so its contents use the dark values (mint active item) |

All text/background pairs meet **WCAG 2.2 AA** (≥ 4.5:1 for body text, also on hover and on the
tinted badge backgrounds; ≥ 3:1 for the focus ring). The light primary is a little deeper than the
website's link colour `#1C7A6D` so white text still passes on hover, and links stay distinct from
ink body text. The light warning is a deep amber because it is used as text; the brand amber is used
in dark mode and in charts. Status never relies on colour alone — always text and/or icon.

### 2.2 Chart palette (Recharts)

`--chart-1`…`--chart-5`: lumen `#2fa897`, petrol `#155260` (mint `#6ee0c8` in dark), amber
(`#e0a22e` light, `#f2b544` dark), coral `#f07a6a`, blue (`#3b82f6` light, `#60a5fa` dark). On white,
lumen, amber and coral are below 3:1, as on the website, so charts always carry labels, legends or
tooltips. Pipeline stage colours come from `DEFAULT_PIPELINE_STAGES`.

### 2.3 Typography

| Token | Value |
|---|---|
| Fonts | **Public Sans** (body and UI, `font-sans`) and **Familjen Grotesk** (`font-display`: h1–h3, page, card and dialog titles, KPI numbers), the elqyra.com pair. Self-hosted variable `woff2` from `@fontsource-variable` (`font-display: swap`, so the CSP keeps `font-src 'self'`); numbers use `tabular-nums` in tables and KPIs |
| Mono | `JetBrains Mono`, fallback `ui-monospace` (task keys, IDs, code) |
| Scale | 12 / 13 / 14 (base) / 16 / 18 / 20 / 24 / 30 px |
| Weights | 400 body, 500 labels, 600 headings |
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
| Actions | Button (primary, secondary, outline, ghost, destructive, link; compact sizes sm 28px / md 32px / lg 36px / icon 32px / icon-sm 28px, with tighter padding and type below the 640px breakpoint), IconButton, DropdownMenu, ContextMenu |
| Inputs | Input, Textarea, Select, Combobox (member/client pickers), Checkbox, RadioGroup, Switch, DatePicker, MoneyInput (currency-aware, decimal string), PercentInput, TagInput, AttachmentsField (files by button, paste or drop; thumbnails, PDF tiles and an image viewer) |
| Forms | Form/FormField (React Hook Form + `zodResolver(sharedSchema)`), Label, field-level error, form-level error banner |
| Overlays | Dialog, AlertDialog (destructive confirm), Sheet/Drawer (task & lead detail), Popover, Tooltip, HoverCard |
| Navigation | Sidebar, Breadcrumbs, Tabs, Pagination, CommandPalette (cmdk), CompanySwitcher |
| Data display | Card, StatCard (KPI), Table/DataTable (sort, filter, column visibility, pagination), Badge, StatusBadge (enum → colour + label via `enumLabel`), Avatar/AvatarGroup, Progress, KeyValue list, Timeline (activities), Chart wrappers (Area, Bar, Donut, Line) |
| Boards | KanbanBoard/KanbanColumn/KanbanCard (dnd-kit; keyboard drag support with announcements) |
| Feedback | Toast (sonner-style), Skeleton, Spinner, EmptyState, ErrorState, InlineAlert, ComingSoonBadge, ComingSoonPage |

## 4. Layout

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ [≡] elqyra [Company ▾]   Breadcrumbs › …       [⌘K Search] [🔔 3] [Avatar▾]│  Topbar 56px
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
| Overview | Dashboard | `/dashboard` | `dashboard.view` | Live |
| | Ideas | `/ideas` | `ideas.view` | Live (directors by default) |
| Business | CRM (overview & pipeline) | `/crm` | `leads.view`, `clients.view` | Live |
| | Leads | `/crm/leads` | `leads.view` | Live |
| | Clients | `/crm/clients` | `clients.view` | Live |
| | Proposals | `/crm/proposals` | `quotations.view` | Live (quotations, sales view) |
| | Projects | `/projects` | `projects.view_all`, `projects.view_assigned` | Live |
| Project Delivery | Tasks | `/tasks` | `tasks.view_all`, `tasks.view_assigned` | Live |
| | Tickets | `/tickets` | `tasks.view_all`, `tasks.view_assigned` | Live (`SUPPORT` tasks, incl. portal requests) |
| | Backlogs | `/backlog` | `tasks.view_all`, `tasks.view_assigned` | Live |
| | Sprints | `/sprints` | `tasks.view_all`, `tasks.view_assigned` | Live |
| | Milestones | `/milestones` | `projects.view_all`, `projects.view_assigned` | Live |
| | Releases | `/releases` | `tasks.view_all`, `tasks.view_assigned` | Live |
| People | Employees | `/people/employees` | `employees.view` | Live |
| | Departments | `/people/departments` | `employees.view` | Live |
| | Attendance | `/soon/attendance` | `employees.view` | Soon (P4) |
| | Leave | `/soon/leave` | `employees.view` | Soon (P4) |
| | Time Tracking | `/time` | `time.track`, `time.view_all`, `time.approve` | Live |
| Finance | Quotations | `/finance/quotations` | `quotations.view` | Live |
| | Invoices | `/finance/invoices` | `invoices.view` | Live |
| | Payments | `/finance/payments` | `payments.view` | Live |
| | Expenses | `/finance/expenses` | `expenses.view` | Live |
| | Financial Reports | `/finance/reports` | `finance.reports` | Live |
| Resources | Documents | `/documents` | `documents.view` | Live |
| | Assets | `/assets` | `assets.view` | Live |
| | Subscriptions (vendor/SaaS spend) | `/soon/subscriptions` | `expenses.view` | Soon |
| Integrations | Integration Marketplace | `/integrations` | `integrations.view` | Live (Available / **Beta** / Soon badges) |
| | Connected Applications | `/integrations/connected` | `integrations.view` | Live — links to `/integrations/github`, `/integrations/jira`, `/integrations/razorpay` setup pages |
| | API Management | `/soon/api` | `integrations.manage` | Soon (P6) |
| | Webhooks | `/integrations/webhooks` | `webhooks.manage` | Live |
| Insights | Analytics | `/soon/analytics` | `reports.view` | Soon (P7) |
| | Reports | `/soon/reports` | `reports.view` | Soon (P7) |
| | AI Assistant | `/soon/ai-assistant` | `ai.use` | Soon (P7) |
| Administration | Company Settings | `/settings/company` | `company.view` | Live |
| | Roles and Permissions | `/settings/roles` | `roles.view` | Live |
| | Subscription | `/settings/subscription` | `subscription.view` | Live |
| | Audit Logs | `/settings/audit-logs` | `audit.view` | Live |
| | Client Portal (settings) | `/settings/client-portal` | `portal.manage` | Live |

Source of truth: `apps/web/src/app/navigation.ts`. Platform admins additionally see a **Platform**
group (`/platform`, `/platform/tenants`, `/platform/plans`). Portal-only client users never see
this sidebar — they are routed to the separate client portal (§4.5).

Collapsed sidebar = 64-px icon rail with tooltips; state persisted per device. Active item uses
mint text on a lumen-tinted background + 3-px left indicator + `aria-current="page"`.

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

### 4.5 Client portal UX

The client portal is a **separate, simpler shell** at `/portal/*` for users whose only permission is
`portal.access` (the router sends them there after sign-in). It shares the design tokens and
components but not the staff navigation.

```text
┌──────────────────────────────────────────────────────────────────────┐
│ [Company logo] Company name · for <Client name>      [🔔] [Avatar ▾] │
│ Overview · Projects · Quotes · Invoices · Support                    │
├──────────────────────────────────────────────────────────────────────┤
│ Overview: what needs attention (quotes to review, invoices due),     │
│ recent client-safe activity, project progress cards                  │
└──────────────────────────────────────────────────────────────────────┘
```

| Screen | Route | Content |
|---|---|---|
| Overview | `/portal` | What needs attention (quotes awaiting a decision, unpaid invoices with **Pay now**), client-safe activity feed, project progress |
| Projects | `/portal/projects`, `/portal/projects/:id` | Only projects shared with the client: status, progress, milestones, client-visible deliverables |
| Task / deliverable | drawer in project detail (`/portal/tasks/:id` deep-links to it) | Client-visible task with the client conversation (non-internal comments only) and a comment box |
| Quotes | `/portal/quotes`, `/portal/quotes/:id` | Shown when the client has quotations: sent quotations, PDF download, **Accept** / **Decline** |
| Invoices | `/portal/invoices`, `/portal/invoices/:id` | Own issued invoices, PDF, payment history and receipts, **Pay now** (Razorpay pay link, Beta) or offline payment instructions |
| Support | `/portal/support` | Raise a request (title, description, priority) → `SUPPORT` task for the team; track status and reply |
| Account | `/portal/account` | Profile, password, MFA |

Principles: plain language (no internal jargon like task keys or statuses beyond simple labels),
nothing internal ever rendered (internal comments, team members' details, other clients), every
action confirms what the company will see. Staff who open `/portal` see a banner explaining that
this is the client view. Unknown or out-of-scope ids show a friendly "not found" page.

Staff-side portal controls: *Portal users* panel on the client page (invite, resend, revoke),
*Settings → Client Portal* (which projects/tasks are shared per client), a **Client visible**
toggle and client conversation tab in the task drawer.

### 4.6 Public pages (no sign-in)

| Page | Route | Content |
|---|---|---|
| Quotation | `/q/:token` | Company-branded quotation view, PDF download, Accept (typed name) / Decline (reason). Expired or revoked links show a clear message asking the sender for an updated quotation |
| Pay invoice | `/pay/:token` | Invoice summary and balance due, **Pay** via Razorpay hosted Checkout (UPI, cards, net banking); success / failure states; falls back to offline payment instructions when online payment isn't available |

Both are standalone pages (no app chrome), work on mobile, never show internal data, and are
throttled server-side.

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

- `manifest.webmanifest` (name and short_name "Elqyra", night theme colour `#0A2A33`, 512-px PNG,
  180-px Apple touch icon and SVG favicon).
- Service worker caches the app shell and static assets (stale-while-revalidate); **API responses
  are not cached** (tenant data must never be served stale across users/tenants on shared devices).
- Installable on Android/desktop Chrome/Edge and iOS (Add to Home Screen).

## 8. Screen inventory (MVP, wireframe level)

| Screen | Route | Layout & key elements |
|---|---|---|
| Login | `/login` | Centered card: email, password, "Forgot password?", Sign in; MFA step (6-digit code input) when `mfaRequired`; lockout message with retry time |
| Register / onboarding wizard | `/register` | Step 1 company (name, business type, country, currency, timezone) → Step 2 owner (name, email, password strength meter, accept terms) → success; post-login checklist on dashboard: verify email, complete company profile (GSTIN, address, invoice prefix), invite team, create first project |
| Dashboard | `/` | KPI StatCards (open leads, pipeline value, active projects, overdue tasks, invoiced this month, collected this month, outstanding receivables, expenses this month — each labelled with period); charts: revenue invoiced vs collected (12 months), pipeline by stage, tasks by status, projects by health; "My tasks" and "Upcoming follow-ups" lists; **Customize** mode to show/hide/reorder widgets (`PUT /dashboard/layout`). Widgets hidden when the user lacks the permission. |
| Ideas | `/ideas`, `/ideas/:id`, `/ideas/new`, `/ideas/:id/edit` | List: groups as folders (counts, new/rename/delete), search, sort, idea cards (group, excerpt, author, last activity, open text comments, comment count). Idea page: title, group, author and edit times; the rendered markdown; selecting text shows a **Comment** button that opens a thread in *Comments on the text* (right column from 1280 px, below the idea on smaller screens) with the passage highlighted in amber; clicking a highlight opens its thread; replies, resolve/reopen, *Show resolved*; *Discussion* card below for general comments; deep links `?thread=` / `?comment=` from notifications. Editor: title, group (or new group), markdown with toolbar, preview and images by button, paste or drop; ⌘/Ctrl+Enter saves; unsaved-changes guard; conflict banner when someone else saved first. |
| CRM pipeline (leads Kanban) | `/crm` | Columns = pipeline stages with count + total budget; cards show title, company, budget, assignee avatar, follow-up date (red if overdue); drag to move (`POST /leads/:id/move`); filter bar (assignee, source, tag); "+ Lead" sheet; Won/Lost prompts (lost reason) |
| Lead detail | `/crm/leads/:id` (drawer) | Header with stage selector; fields; activity timeline with composer (note/call/email/meeting/follow-up); **Convert to client** action |
| Clients list / detail | `/clients`, `/clients/:id` | Table (name, type, status, owner, projects, outstanding); detail header with key facts, tabs: Overview, Contacts, Projects, Invoices, Activity |
| Projects list | `/projects` | Table/cards with code, name, client, manager, status badge, health dot, due date, progress %; filters by status/manager/client |
| Project detail | `/projects/:id` | Header (status, priority, dates, health). Tabs: **Overview** (health indicators: schedule, overdue tasks, budget vs expenses, milestone status), **Tasks** (board/list scoped to project), **Milestones**, **Members** (add/remove with project role), **Finance** (invoiced/collected/expenses for the project, permission-gated), **Activity** |
| Task board + list | `/tasks`, `/projects/:id/tasks` | Board columns = 7 statuses (BACKLOG … DONE); cards: key `SPL-42`, title, type icon, priority, assignee, due; swimlane option by assignee; list view (`?view=list`) with sortable columns and bulk status change. `/tasks` opens on the board |
| Task drawer | `?task=<task id>` | Right sheet: title, description (markdown), type, status, priority, severity & repro steps (bugs), assignee, reporter, milestone, dates, estimate, labels; **Attachments** (paste a screenshot anywhere in the drawer, drop files or upload; images and PDFs); comments thread; activity log. The new-ticket dialog takes screenshots too |
| Employees | `/employees` | Directory table (name, designation, department, role, status); Invite dialog (email, role, department, designation) with "Copy invite link"; pending invitations tab (resend/revoke); employee profile page (employment details, skills, rates — rates visible to `employees.update` only); deactivate/reactivate |
| Roles & permission matrix | `/settings/roles` | Left: roles list (system badge); right: matrix of permission groups × checkboxes with group toggles; Save/Reset to default; owner role read-only |
| Company settings | `/settings/company` | Tabs: Profile (names, logo URL, contact), Tax & legal (GSTIN, PAN, state), Locale (currency, timezone, locale, fiscal year), Invoicing (prefix, next number), Departments |
| Invoices list | `/invoices` | Summary strip: Invoiced / Collected / Outstanding / Overdue (selected period); table with number, client, issue/due dates, total, balance, status |
| Invoice editor | `/invoices/new`, `/invoices/:id` | Client picker (auto tax mode from client vs company state codes, overridable), project, dates, line items (description, HSN/SAC, qty, rate, discount %, GST rate) with live totals (CGST/SGST or IGST); notes/terms; Save draft / Issue; issued invoices read-only with Record payment and Cancel; disclaimer that GST output requires professional review |
| Payments | `/payments` | Table of recorded payments; Record payment dialog (invoice, amount ≤ balance, method, reference, date) |
| Documents | `/documents?folder=<id>`, `?doc=<id>` | Breadcrumb folders and folder cards (rename, delete when empty), search across all folders, table (type icon, name, file name or link host, client / project, last change, size, row menu); upload by button, drop or paste anywhere on the page (full-page drop overlay), add link, new folder. Drawer: image preview, Open (PDF, images) or Download, details, description, versions with notes (upload new, download or delete older), Edit dialog (rename, move, client, project, link address) |
| Assets | `/assets`, `?asset=<id>` | Cards (total, with people, warranty ending in 30 days, value); filters (search, category, status, holder, warranty); table with tag, asset (category icon, brand and model, paperclip count), holder and since when, status, warranty (amber when ending, struck through when over), cost; CSV export. Drawer: who has it and for how long with *Give to someone* / *Hand over* / *Take back*, details, notes, photos and documents, handover history; add/edit dialog |
| Expenses | `/expenses` | Table with category, vendor, amount, project, status, and a paperclip count that opens the receipts viewer; create/edit sheet with receipts (images or PDFs by button, paste or drop); Approve/Reject for `expenses.approve`; category totals |
| Integrations marketplace | `/integrations` | Category filter + search; tiles with monogram, name, description, capabilities, availability badge (Available / Soon); only Outgoing Webhooks has an active "Set up" button |
| Webhooks | `/integrations/webhooks` | Endpoints table; create dialog (URL https only, events multi-select from `DOMAIN_EVENTS`); secret shown **once**; Send test; deliveries log with status, response code, duration |
| Subscription | `/settings/subscription` | Current plan + trial countdown, usage vs limits (employees, projects); plan cards from `plans`; change plan (MVP records the change; payment collection Planned) |
| Audit logs | `/settings/audit` | Filterable table (actor, action, entity, date range); row expands to show `changes` diff, IP, request ID |
| Notifications | `/notifications` | List with unread styling, filters, mark read |
| Platform admin | `/platform` | Overview KPIs (tenants by status, signups); Tenants table (metadata + counts, status change with confirm); Plans editor |
| Quotations / Proposals | `/finance/quotations`, `/crm/proposals` | Stats strip (open value, win rate); table with number (`QT/2026-27/0001`), version, client, total, valid until, status (Draft / Sent / Accepted / Rejected / Expired / Converted) |
| Quotation editor & detail | `/finance/quotations/new`, `/:id`, `/:id/edit` | Same line-item/GST editor as invoices plus introduction, payment terms, delivery timeline; detail actions: Send (email + PDF), Copy / Revoke link, Record decision, Revise (v2), Convert to invoice / project, Download PDF |
| Sprints | `/sprints`, `/sprints/:id` | Sprint list per project; detail with scope planning from the backlog, sprint board, burndown/burnup chart, Start (commits points) and Complete (carry-over dialog: next sprint or backlog); project velocity chart |
| Releases | `/releases`, `/releases/:id` | Release list with progress; detail with scope, candidates picker, generated changelog grouped by type, **Release** action (warns when tasks are not done) |
| Time Tracking | `/time` + topbar timer | Timer widget (start/stop, switch task); tabs: Entries (manual, billable toggle), Timesheet (week grid, Submit), Approvals (approve / reject with reason / reopen), Reports (by project/member/task/client; amounts only with rate access; utilization labelled as an indicator) |
| Integrations: GitHub / Jira / Razorpay | `/integrations/github`, `/jira`, `/razorpay` | Beta badge; token/key form with a link to the provider's docs; status (masked identifiers, last webhook / last sync / last error); GitHub repo linking per project; Jira project picker + import history + Sync; Razorpay mode, webhook URL to paste, orders with Refresh |
| Client Portal settings | `/settings/client-portal` | Clients with portal users and shared projects; per-project and per-task visibility toggles |
| Client portal | `/portal/*` | See §4.5 |
| Public quotation / pay pages | `/q/:token`, `/pay/:token` | See §4.6 |
| Accept invitation | `/invite/:token` | Shows company, inviter, role (for client-portal invites: the client name); existing user → sign in & accept; new user → set name + password |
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
