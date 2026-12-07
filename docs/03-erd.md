# 03 — Entity-Relationship Diagrams

Source of truth: `apps/api/prisma/schema.prisma`. Conventions:

- Primary keys are UUIDv7 (`uuid(7)`, time-ordered → index-friendly).
- Timestamps are `timestamptz(3)`; calendar dates (`due_date`, `issue_date`, …) are `date`.
- Money is `NUMERIC(14,2)` (`decimal` below); quantities `NUMERIC(12,3)`; rates `NUMERIC(5,2)`.
- Every table except the **global** ones (`tenants`, `users`, `user_sessions`, `auth_tokens`,
  `login_attempts`, `plans`, `platform_audit_logs`) has `tenant_id` + RLS. To keep diagrams
  readable, the `tenant_id → tenants` relationship is drawn only in diagram 1; every tenant table
  has it (`ON DELETE CASCADE`).
- People inside a company are referenced through **`memberships.id`** (not `users.id`), so a user's
  identity is global but everything they do is scoped to a company membership.

## 1. Identity, tenancy & people

```mermaid
erDiagram
  tenants ||--o| company_profiles : has
  tenants ||--o| subscriptions : has
  plans ||--o{ subscriptions : "subscribed via"
  tenants ||--o{ roles : defines
  tenants ||--o{ memberships : has
  users ||--o{ memberships : "belongs via"
  roles ||--o{ memberships : grants
  users ||--o{ user_sessions : has
  users ||--o{ auth_tokens : has
  tenants ||--o{ invitations : issues
  roles ||--o{ invitations : "assigned on accept"
  memberships ||--o{ invitations : "invited by"
  departments |o--o{ invitations : "pre-assigned"
  tenants ||--o{ departments : has
  memberships |o--o{ departments : heads
  tenants ||--o{ branches : has
  memberships ||--o| employee_profiles : "employee data"
  departments |o--o{ employee_profiles : contains
  branches |o--o{ employee_profiles : "located at"
  memberships |o--o{ employee_profiles : "reporting manager of"

  tenants {
    uuid id PK
    string name
    string slug UK
    enum status "TRIAL ACTIVE PAST_DUE SUSPENDED CANCELLED"
    datetime created_at
    datetime deleted_at "soft delete"
  }
  users {
    uuid id PK
    string email UK
    string password_hash "argon2id"
    string first_name
    string last_name
    enum status "ACTIVE DISABLED"
    enum platform_role "NONE SUPER_ADMIN"
    datetime email_verified_at
    bool mfa_enabled
    string mfa_secret_enc "AES-256-GCM"
    int failed_login_count
    datetime locked_until
    uuid last_tenant_id
  }
  user_sessions {
    uuid id PK
    uuid user_id FK
    uuid family_id "rotation family"
    string refresh_token_hash UK "sha256"
    uuid active_tenant_id
    string ip
    string user_agent
    datetime expires_at
    datetime revoked_at
    string revoked_reason
    datetime last_used_at
  }
  auth_tokens {
    uuid id PK
    uuid user_id FK
    enum type "EMAIL_VERIFICATION PASSWORD_RESET"
    string token_hash UK "sha256, single use"
    datetime expires_at
    datetime used_at
  }
  login_attempts {
    uuid id PK
    string email
    string ip
    bool success
    string reason
    datetime created_at
  }
  plans {
    uuid id PK
    string key UK "free starter professional business enterprise"
    string name
    decimal price_monthly
    decimal price_yearly
    string currency
    json limits
    bool is_public
    int sort_order
  }
  platform_audit_logs {
    uuid id PK
    uuid actor_user_id
    string action
    string target_type
    string target_id
    json data
    string ip
    datetime created_at
  }
  company_profiles {
    uuid id PK
    uuid tenant_id FK,UK
    string display_name
    string legal_name
    enum business_type
    string gstin
    string pan
    string state_code "GST state"
    string country
    string currency
    string timezone
    string locale
    int fiscal_year_start_month
    string invoice_prefix
    int invoice_next_number
    string quote_prefix
    json settings
  }
  subscriptions {
    uuid id PK
    uuid tenant_id FK,UK
    uuid plan_id FK
    enum status "TRIALING ACTIVE PAST_DUE CANCELLED EXPIRED"
    enum billing_cycle "MONTHLY YEARLY"
    datetime trial_ends_at
    datetime current_period_end
    bool cancel_at_period_end
    string provider
    string provider_ref
  }
  roles {
    uuid id PK
    uuid tenant_id FK
    string key "UK with tenant_id"
    string name
    bool is_system
    string permissions "text array of permission keys"
  }
  memberships {
    uuid id PK
    uuid tenant_id FK
    uuid user_id FK "UK with tenant_id"
    uuid role_id FK
    bool is_owner
    enum status "ACTIVE SUSPENDED REMOVED"
    json dashboard_layout
    datetime joined_at
    datetime last_active_at
  }
  invitations {
    uuid id PK
    uuid tenant_id FK
    string email
    uuid role_id FK
    uuid department_id FK
    string designation
    uuid invited_by_id FK
    string token_hash UK
    enum status "PENDING ACCEPTED REVOKED EXPIRED"
    datetime expires_at
  }
  departments {
    uuid id PK
    uuid tenant_id FK
    string name "UK with tenant_id"
    string code
    uuid head_id FK
  }
  branches {
    uuid id PK
    uuid tenant_id FK
    string name "UK with tenant_id"
    bool is_head_office
    string state_code
    string gstin
  }
  employee_profiles {
    uuid id PK
    uuid tenant_id FK
    uuid membership_id FK,UK
    string employee_code "UK with tenant_id"
    uuid department_id FK
    uuid branch_id FK
    string designation
    enum employment_type
    enum employment_status
    datetime joining_date
    string skills "text array"
    uuid reporting_manager_id FK
    decimal cost_rate_per_hour
    decimal billable_rate_per_hour
    decimal weekly_capacity_hours
  }
```

## 2. CRM & clients

```mermaid
erDiagram
  pipeline_stages ||--o{ leads : contains
  memberships |o--o{ leads : "assigned to"
  leads |o--o{ crm_activities : timeline
  clients |o--o{ crm_activities : timeline
  memberships |o--o{ crm_activities : authored
  clients ||--o{ client_contacts : has
  memberships |o--o{ clients : owns
  leads |o--o| clients : "converted to"

  pipeline_stages {
    uuid id PK
    uuid tenant_id FK
    string name "UK with tenant_id"
    enum type "OPEN WON LOST"
    int position
    string color
  }
  leads {
    uuid id PK
    uuid tenant_id FK
    string title
    string contact_name
    string company_name
    string email
    string phone
    enum source
    string interested_services "text array"
    decimal budget
    string currency
    uuid stage_id FK
    float position "kanban order"
    uuid assigned_to_id FK
    datetime follow_up_at
    string lost_reason
    datetime won_at
    datetime lost_at
    uuid converted_client_id FK
    string tags "text array"
    datetime deleted_at
  }
  crm_activities {
    uuid id PK
    uuid tenant_id FK
    uuid lead_id FK
    uuid client_id FK
    enum type "NOTE CALL EMAIL MEETING STAGE_CHANGE FOLLOW_UP"
    string content
    datetime occurred_at
    uuid author_id FK
  }
  clients {
    uuid id PK
    uuid tenant_id FK
    string name
    enum type "COMPANY INDIVIDUAL"
    enum status "ACTIVE INACTIVE"
    string email
    string gstin
    string pan
    string state_code "place of supply"
    string country
    string currency
    int payment_terms_days
    uuid owner_id FK
    enum source
    uuid converted_from_lead_id UK
    datetime deleted_at
  }
  client_contacts {
    uuid id PK
    uuid tenant_id FK
    uuid client_id FK
    string name
    string email
    string phone
    string designation
    bool is_primary
  }
```

Default pipeline stages seeded per company (`DEFAULT_PIPELINE_STAGES`): New Lead, Contacted,
Qualified, Discussion, Proposal Sent, Negotiation (OPEN), Won (WON), Lost (LOST).

## 3. Projects & delivery

```mermaid
erDiagram
  clients |o--o{ projects : "work for"
  memberships |o--o{ projects : manages
  projects ||--o{ project_members : staffed
  memberships ||--o{ project_members : "member of"
  projects ||--o{ milestones : has
  projects ||--o{ sprints : has
  projects ||--o{ tasks : contains
  milestones |o--o{ tasks : groups
  sprints |o--o{ tasks : schedules
  memberships |o--o{ tasks : "assignee / reporter"
  tasks |o--o{ tasks : "parent / epic"
  tasks ||--o{ task_comments : has
  tasks ||--o{ task_activities : has
  tasks ||--o{ task_dependencies : "depends on"

  projects {
    uuid id PK
    uuid tenant_id FK
    string code "UK with tenant_id, task key prefix"
    string name
    uuid client_id FK
    uuid manager_id FK
    enum status "PLANNING ... COMPLETED CANCELLED"
    enum priority "LOW MEDIUM HIGH URGENT"
    datetime start_date
    datetime due_date
    decimal contract_value
    decimal budget
    string currency
    enum billing_type
    int task_sequence "next task number"
    bool client_portal_visible
    string tags "text array"
    datetime deleted_at
  }
  project_members {
    uuid id PK
    uuid tenant_id FK
    uuid project_id FK "UK with membership_id"
    uuid membership_id FK
    enum role "MANAGER LEAD MEMBER VIEWER"
    int allocation_percent
  }
  milestones {
    uuid id PK
    uuid tenant_id FK
    uuid project_id FK
    string name
    datetime due_date
    enum status "PENDING IN_PROGRESS COMPLETED MISSED"
    decimal amount "billing milestone"
    int position
  }
  sprints {
    uuid id PK
    uuid tenant_id FK
    uuid project_id FK
    string name
    string goal
    datetime start_date
    datetime end_date
    enum status "PLANNED ACTIVE COMPLETED"
  }
  tasks {
    uuid id PK
    uuid tenant_id FK
    uuid project_id FK
    int number "UK with project_id, key CODE-number"
    string title
    enum type "TASK BUG STORY EPIC FEATURE IMPROVEMENT SUPPORT"
    enum status "BACKLOG TODO IN_PROGRESS CODE_REVIEW TESTING BLOCKED DONE"
    enum priority "LOWEST LOW MEDIUM HIGH HIGHEST"
    enum severity "bugs only"
    uuid assignee_id FK
    uuid reporter_id FK
    uuid parent_id FK
    uuid epic_id FK
    uuid milestone_id FK
    uuid sprint_id FK
    datetime due_date
    decimal estimate_hours
    decimal actual_hours
    int story_points
    string labels "text array"
    float position
    string repro_steps
    string environment
    datetime completed_at
    datetime deleted_at
  }
  task_comments {
    uuid id PK
    uuid tenant_id FK
    uuid task_id FK
    uuid author_id FK
    string body
    bool is_internal
    datetime edited_at
  }
  task_activities {
    uuid id PK
    uuid tenant_id FK
    uuid task_id FK
    uuid actor_id FK
    string type
    json data
  }
  task_dependencies {
    uuid id PK
    uuid tenant_id FK
    uuid task_id FK "UK with depends_on_task_id"
    uuid depends_on_task_id FK
  }
```

## 4. Finance

```mermaid
erDiagram
  clients ||--o{ invoices : billed
  projects |o--o{ invoices : "billed for"
  invoices ||--o{ invoice_items : lines
  invoices |o--o{ payments : "settled by"
  clients |o--o{ payments : pays
  projects |o--o{ expenses : "cost of"

  invoices {
    uuid id PK
    uuid tenant_id FK
    string number "UK with tenant_id"
    uuid client_id FK
    uuid project_id FK
    enum status "DRAFT ISSUED PARTIALLY_PAID PAID OVERDUE CANCELLED"
    datetime issue_date
    datetime due_date
    string currency
    enum tax_mode "INTRA_STATE INTER_STATE EXPORT NO_TAX"
    string place_of_supply_state_code
    decimal subtotal
    decimal discount_total
    decimal taxable_amount
    decimal cgst_total
    decimal sgst_total
    decimal igst_total
    decimal tax_total
    decimal total
    decimal amount_paid
    decimal balance_due
    json seller_snapshot
    json buyer_snapshot
    datetime issued_at
    datetime cancelled_at
  }
  invoice_items {
    uuid id PK
    uuid tenant_id FK
    uuid invoice_id FK
    string description
    string hsn_sac
    decimal quantity
    decimal unit_price
    decimal discount_percent
    decimal tax_rate "default 18"
    decimal taxable_amount
    decimal cgst_amount
    decimal sgst_amount
    decimal igst_amount
    decimal total
    int position
  }
  payments {
    uuid id PK
    uuid tenant_id FK
    uuid invoice_id FK
    uuid client_id FK
    decimal amount
    string currency
    enum method "UPI CARD NET_BANKING BANK_TRANSFER CASH CHEQUE WALLET OTHER"
    enum status "PENDING SUCCEEDED FAILED REFUNDED"
    enum gateway "MANUAL RAZORPAY CASHFREE STRIPE"
    string gateway_payment_id "UK with tenant_id, gateway"
    string reference
    string receipt_number
    datetime received_at
    uuid recorded_by_id
  }
  expenses {
    uuid id PK
    uuid tenant_id FK
    enum category
    string description
    string vendor
    decimal amount
    decimal tax_amount
    string currency
    datetime expense_date
    uuid project_id FK
    enum payment_method
    enum status "SUBMITTED APPROVED REJECTED PAID"
    bool is_recurring
    uuid created_by_id
    uuid approved_by_id
    datetime approved_at
  }
```

`payments (tenant_id, gateway, gateway_payment_id)` is unique → a gateway webhook delivered twice
cannot create two payment rows (idempotency for Planned gateway integration).

## 5. Platform services (tenant-scoped)

```mermaid
erDiagram
  memberships ||--o{ notifications : receives
  webhook_endpoints ||--o{ webhook_deliveries : logs
  outbox_events ||--o{ webhook_deliveries : "fan-out (event_id)"

  audit_logs {
    uuid id PK
    uuid tenant_id FK
    uuid actor_user_id
    string actor_name
    string action
    string entity_type
    string entity_id
    string summary
    json changes "before/after diff"
    string ip
    string user_agent
    string request_id
    datetime created_at
  }
  outbox_events {
    uuid id PK
    uuid tenant_id FK
    string type "DomainEventType"
    json payload
    uuid actor_user_id
    enum status "PENDING PROCESSING PROCESSED FAILED"
    int attempts
    datetime available_at
    datetime processed_at
    string last_error
  }
  notifications {
    uuid id PK
    uuid tenant_id FK
    uuid recipient_id FK
    string type
    string title
    string body
    string link
    json data
    datetime read_at
  }
  integration_connections {
    uuid id PK
    uuid tenant_id FK
    string provider "catalog key"
    enum status "CONNECTED ERROR DISCONNECTED"
    string display_name
    json config "non-secret"
    string credentials_enc "AES-256-GCM, never returned"
    string scopes "text array"
    string external_account_id
    datetime last_sync_at
    string last_error
    uuid connected_by_id
  }
  webhook_endpoints {
    uuid id PK
    uuid tenant_id FK
    string url
    string description
    string events "text array of event types"
    string secret_enc "AES-256-GCM"
    bool is_active
    uuid created_by_id
  }
  webhook_deliveries {
    uuid id PK
    uuid tenant_id FK
    uuid endpoint_id FK "UK with event_id"
    uuid event_id
    string event_type
    enum status "PENDING SUCCEEDED FAILED"
    int attempts
    int response_code
    string error
    int duration_ms
  }
```

`webhook_deliveries.event_id` references `outbox_events.id` logically (no DB FK, so outbox rows
can be pruned independently of delivery logs).

## 6. Index strategy

Every tenant table's secondary indexes start with `tenant_id`, matching the RLS predicate and the
dominant query shape, e.g.:

| Table | Indexes |
|---|---|
| `tasks` | `(tenant_id, project_id, status, position)` board; `(tenant_id, assignee_id, status)` my tasks; `(tenant_id, due_date)`; unique `(project_id, number)` |
| `leads` | `(tenant_id, stage_id, position)` kanban; `(tenant_id, assigned_to_id)`; `(tenant_id, follow_up_at)` |
| `invoices` | unique `(tenant_id, number)`; `(tenant_id, status, due_date)` overdue; `(tenant_id, client_id)`; `(tenant_id, issue_date)` |
| `notifications` | `(tenant_id, recipient_id, read_at, created_at)` |
| `audit_logs` | `(tenant_id, created_at)`; `(tenant_id, entity_type, entity_id)` |
| `outbox_events` | `(status, available_at)` dispatcher (cross-tenant, system context); `(tenant_id, created_at)` |

## 7. Planned tables (later phases — not in the schema yet)

All planned tables are tenant-scoped (`tenant_id` + RLS) unless stated otherwise.

| Table | Phase | Key columns |
|---|---|---|
| `quotations` | P3 | id, tenant_id, number (UK per tenant), client_id / lead_id, project_id, status (DRAFT, SENT, ACCEPTED, REJECTED, EXPIRED, CONVERTED), issue_date, valid_until, tax_mode, subtotal, tax_total, total, currency, converted_invoice_id, terms |
| `quotation_items` | P3 | id, tenant_id, quotation_id, description, hsn_sac, quantity, unit_price, discount_percent, tax_rate, totals, position |
| `credit_notes` | P3 | id, tenant_id, number, invoice_id, reason, taxable_amount, cgst/sgst/igst, total, issued_at |
| `recurring_invoice_schedules` | P3 | id, tenant_id, client_id, project_id, template (json lines), frequency (MONTHLY/QUARTERLY/YEARLY), next_run_on, end_on, auto_issue, is_active |
| `payment_gateway_accounts` | P3 | id, tenant_id, gateway (RAZORPAY/CASHFREE/STRIPE), mode (test/live), key_id, credentials_enc, webhook_secret_enc, is_active |
| `payment_orders` | P3 | id, tenant_id, invoice_id, gateway, gateway_order_id (UK), amount, currency, status, idempotency_key |
| `time_entries` | P4 | id, tenant_id, membership_id, project_id, task_id, started_at, ended_at, minutes, billable, notes, timesheet_id |
| `timesheets` | P4 | id, tenant_id, membership_id, period_start, period_end, status (DRAFT/SUBMITTED/APPROVED/REJECTED), approved_by_id |
| `attendance` | P4 | id, tenant_id, membership_id, date, check_in_at, check_out_at, status, source |
| `leave_requests` | P4 | id, tenant_id, membership_id, type, start_date, end_date, days, reason, status, approver_id |
| `folders` | P5 | id, tenant_id, parent_id, name, project_id / client_id, visibility |
| `documents` | P5 | id, tenant_id, folder_id, name, mime_type, size_bytes, current_version_id, project_id, client_id, client_visible |
| `document_versions` | P5 | id, tenant_id, document_id, version, object_key (`tenants/{tenant_id}/…`), sha256, size_bytes, uploaded_by_id, scan_status |
| `releases` | P4 | id, tenant_id, project_id, name/version, status, planned_date, released_at, notes |
| `deployments` | P4 | id, tenant_id, project_id, release_id, environment, status, commit_sha, deployed_at, source (manual/github) |
| `integration_entity_links` | P6 | id, tenant_id, connection_id, provider, external_type, external_id, local_type, local_id, external_updated_at, local_updated_at, hash; UK (connection_id, external_type, external_id) |
| `integration_sync_runs` | P6 | id, tenant_id, connection_id, cursor, started_at, finished_at, status, stats (json), error |
| `api_keys` | P6 | id, tenant_id, name, prefix, key_hash, permissions (text[]), last_used_at, expires_at, revoked_at, created_by_id |
| `automation_rules` | P7 | id, tenant_id, name, trigger_event, conditions (json), actions (json), is_active, last_run_at, created_by_id |
| `ai_conversations` | P7 | id, tenant_id, membership_id, title, messages (json: prompts, tool calls, citations), model, token_usage, created_at |
| `client_portal_users` | P5 | id, tenant_id, client_id, client_contact_id, user_id (global identity), status, last_login_at |
| `saas_invoices` | P8 | **global (platform)**: id, tenant_id (not RLS-scoped, platform-owned), subscription_id, number, period_start, period_end, amount, tax, currency, status, provider_invoice_id, paid_at |
| `usage_counters` | P8 | id, tenant_id, metric (employees, projects, storage_bytes, api_calls), period, value |
