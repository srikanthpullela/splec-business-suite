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
  clients |o--o{ invitations : "portal invite for"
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
    int quote_next_number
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
    uuid client_id FK "client portal invites only"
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
  clients ||--o{ client_portal_access : "portal users"
  memberships ||--o| client_portal_access : "client user"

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
  client_portal_access {
    uuid id PK
    uuid tenant_id FK
    uuid membership_id FK,UK "membership with role client"
    uuid client_id FK
    uuid created_by_id
    datetime created_at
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
  projects ||--o{ releases : ships
  releases |o--o{ tasks : includes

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
    datetime started_at
    datetime completed_at
    int committed_points "snapshot at start"
  }
  releases {
    uuid id PK
    uuid tenant_id FK
    uuid project_id FK
    string name "UK with tenant_id, project_id"
    string version
    string description
    enum status "PLANNED IN_PROGRESS RELEASED CANCELLED"
    datetime target_date
    datetime released_at
    string notes "generated changelog"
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
    uuid release_id FK
    bool client_visible "shown in client portal"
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
  clients ||--o{ quotations : quoted
  projects |o--o{ quotations : "quoted for"
  quotations ||--o{ quotation_items : lines
  quotations |o--o| quotations : "revises (previous_version_id)"
  quotations |o--o| invoices : "converted to"
  invoices ||--o{ payment_orders : "online checkout"
  payment_orders |o--o| payments : "paid by"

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
    string rejection_reason
  }
  quotations {
    uuid id PK
    uuid tenant_id FK
    string number "UK with tenant_id, QT/FY/seq"
    string title
    uuid client_id FK
    uuid lead_id
    uuid project_id FK
    enum status "DRAFT SENT ACCEPTED REJECTED EXPIRED CONVERTED"
    int version
    uuid previous_version_id FK,UK
    datetime issue_date
    datetime valid_until
    string currency
    enum tax_mode
    decimal taxable_amount
    decimal cgst_total
    decimal sgst_total
    decimal igst_total
    decimal total
    string payment_terms
    string delivery_timeline
    json seller_snapshot
    json buyer_snapshot
    datetime sent_at
    datetime responded_at
    string responded_by_name
    string rejection_reason
    uuid converted_invoice_id FK,UK
    datetime deleted_at
  }
  quotation_items {
    uuid id PK
    uuid tenant_id FK
    uuid quotation_id FK
    string description
    string hsn_sac
    decimal quantity
    decimal unit_price
    decimal discount_percent
    decimal tax_rate
    decimal taxable_amount
    decimal total
    int position
  }
  payment_orders {
    uuid id PK
    uuid tenant_id FK
    uuid invoice_id FK
    enum gateway "RAZORPAY"
    string gateway_order_id "UK with tenant_id, gateway"
    decimal amount
    string currency
    enum status "CREATED PAID FAILED EXPIRED"
    uuid payment_id
    datetime paid_at
  }
```

`payments (tenant_id, gateway, gateway_payment_id)` is unique → the Razorpay checkout verify call,
the signed webhook and the reconciliation refresh can all report the same payment, yet exactly one
`payments` row is created (the invoice row is locked while recording).

## 5. Platform services (tenant-scoped)

```mermaid
erDiagram
  memberships ||--o{ notifications : receives
  webhook_endpoints ||--o{ webhook_deliveries : logs
  outbox_events ||--o{ webhook_deliveries : "fan-out (event_id)"
  integration_connections |o--o{ external_links : "created by"
  integration_connections ||--o{ repository_links : "GitHub repos"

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
  share_links {
    uuid id PK
    uuid tenant_id FK
    string entity_type "quotation or invoice (pay link)"
    uuid entity_id
    string token_hash UK "sha256 of token"
    datetime expires_at
    datetime revoked_at
    datetime last_viewed_at
    int view_count
    uuid created_by_id
  }
  inbound_webhook_events {
    uuid id PK
    uuid tenant_id FK
    string provider "razorpay github"
    string event_id "UK with tenant_id, provider"
    string event_type
    bool signature_valid
    json payload
    enum status "RECEIVED PROCESSED IGNORED FAILED"
    string error
    datetime received_at
    datetime processed_at
  }
  external_links {
    uuid id PK
    uuid tenant_id FK
    uuid connection_id FK
    string provider "github jira"
    string external_type "issue commit pull_request workflow_run project"
    string external_id
    string url
    string title
    string state
    json data
    string entity_type "task project"
    uuid entity_id
    datetime occurred_at
  }
  repository_links {
    uuid id PK
    uuid tenant_id FK
    uuid connection_id FK
    uuid project_id FK
    string provider
    string repo_full_name "UK with tenant_id, provider"
    string webhook_secret_enc "AES-256-GCM"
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

- `external_links` has a unique key on `(tenant_id, provider, external_type, external_id,
  entity_type, entity_id)` — this is the duplicate-prevention mapping table (designed earlier as
  `integration_entity_links`). Jira imports and GitHub webhooks upsert into it, so re-imports and
  redelivered webhooks never duplicate tasks or links.
- `share_links` backs both public quotation links (`/q/:token`) and invoice pay links
  (`/pay/:token`); only token hashes are stored.
- `inbound_webhook_events` de-duplicates provider deliveries (Razorpay event id, GitHub
  `X-GitHub-Delivery`) and records signature validity and processing outcome.

## 5a. Time tracking

```mermaid
erDiagram
  memberships ||--o{ time_entries : logs
  projects |o--o{ time_entries : "time on"
  tasks |o--o{ time_entries : "time on"
  memberships ||--o{ timesheets : submits
  timesheets |o--o{ time_entries : groups

  time_entries {
    uuid id PK
    uuid tenant_id FK
    uuid membership_id FK
    uuid project_id FK
    uuid task_id FK
    uuid timesheet_id FK
    string description
    datetime started_at
    datetime ended_at "null while timer runs"
    int duration_minutes
    bool is_billable
  }
  timesheets {
    uuid id PK
    uuid tenant_id FK
    uuid membership_id FK
    datetime week_start "Monday in company timezone, UK with tenant_id and membership_id"
    enum status "DRAFT SUBMITTED APPROVED REJECTED"
    int total_minutes
    int billable_minutes
    datetime submitted_at
    uuid decided_by_id
    datetime decided_at
    string rejection_reason
  }
```

Task `actual_hours` is computed from that task's time entries.

## 5b. Ideas

```mermaid
erDiagram
  idea_groups |o--o{ ideas : groups
  ideas ||--o{ idea_comments : "discussed in"
  idea_comments |o--o{ idea_comments : "replies (parent_id)"
  ideas |o--o{ idea_images : "shows"
  memberships |o--o{ ideas : "author / last editor"
  memberships |o--o{ idea_comments : "author / resolver"

  idea_groups {
    uuid id PK
    uuid tenant_id FK
    string name "UK with tenant_id"
    string description
    string color "#rrggbb"
    uuid created_by_id FK
  }
  ideas {
    uuid id PK
    uuid tenant_id FK
    uuid group_id FK "null = no group; set null when the group is deleted"
    string title
    text body "markdown"
    string excerpt "plain-text preview for lists and notifications"
    uuid author_id FK
    uuid updated_by_id FK
    datetime last_activity_at "edits and comments"
    datetime updated_at "content edits only: optimistic-concurrency token"
  }
  idea_comments {
    uuid id PK
    uuid tenant_id FK
    uuid idea_id FK
    uuid parent_id FK "reply: the thread's first comment"
    uuid author_id FK
    text body "markdown"
    string anchor_quote "thread on a passage: the quoted text"
    string anchor_prefix "up to 64 characters before it"
    string anchor_suffix "up to 64 characters after it"
    int anchor_start "offset in the rendered text when quoted"
    datetime resolved_at
    uuid resolved_by_id FK
    datetime edited_at
  }
  idea_images {
    uuid id PK
    uuid tenant_id FK
    uuid idea_id FK "null until saved into an idea or comment"
    uuid uploaded_by_id FK
    string content_type "png, jpeg, webp or gif (sniffed)"
    int size
    bytes data
  }
```

Deleting an idea deletes its comments and images; deleting a thread's first comment deletes its
replies. Images never saved into an idea are removed after 7 days.

## 5c. Attachments

Screenshots on tickets, receipts on expenses and photos or invoices on assets. The bytes live in PostgreSQL with the company's data and,
with `idea_images`, count toward its file storage limit.

```mermaid
erDiagram
  tasks |o--o{ attachments : "screenshots"
  expenses |o--o{ attachments : "receipts"
  assets |o--o{ attachments : "photos, invoices"
  memberships |o--o{ attachments : "uploaded by"

  attachments {
    uuid id PK
    uuid tenant_id FK
    uuid task_id FK "at most one of task_id, expense_id and asset_id (CHECK)"
    uuid expense_id FK
    uuid asset_id FK "all null while waiting for a new ticket, expense or asset"
    string file_name "cleaned; extension matches the type"
    string content_type "png, jpeg, webp, gif or pdf (sniffed)"
    int size
    bytes data
    uuid uploaded_by_id FK "set null when the member is removed"
    datetime created_at
  }
```

Deleting an expense or an asset deletes its files (cascade); deleting a ticket (a soft delete) removes the files of the
ticket and its subtasks in the same transaction. Uploads never linked to a new ticket, expense or asset are
removed after 24 hours.

## 5d. Assets

```mermaid
erDiagram
  assets ||--o{ asset_assignments : "handed out"
  memberships |o--o{ assets : "has (assigned_to_id)"
  memberships |o--o{ asset_assignments : "holder / given by / taken back by"

  assets {
    uuid id PK
    uuid tenant_id FK
    int number "UK with tenant_id; tag AST-0001; from company_profiles.asset_next_number"
    string name
    enum category "LAPTOP, DESKTOP, MONITOR, PHONE, TABLET, ACCESSORY, NETWORKING, FURNITURE, SOFTWARE_LICENSE, VEHICLE, OTHER"
    enum status "IN_STOCK, ASSIGNED, IN_REPAIR, RETIRED, LOST"
    string brand
    string model
    string serial_number
    string location
    date purchase_date
    decimal purchase_cost
    string currency
    string vendor
    date warranty_until
    text notes
    uuid assigned_to_id FK "current holder (set null if the membership is deleted)"
    date assigned_on
    uuid created_by_id FK
  }
  asset_assignments {
    uuid id PK
    uuid tenant_id FK
    uuid asset_id FK
    uuid membership_id FK
    date assigned_on
    date returned_on "null while they have it; CHECK >= assigned_on"
    string note
    string return_note
    uuid assigned_by_id FK
    uuid returned_by_id FK
  }
```

Deleting an asset deletes its history and files. A handover closes the previous holder's row on the
handover date and opens a new one.

## 5e. Documents

```mermaid
erDiagram
  document_folders |o--o{ document_folders : "contains (parent_id)"
  document_folders |o--o{ documents : "files"
  documents ||--o{ document_versions : "versions"
  clients |o--o{ documents : "about"
  projects |o--o{ documents : "about"

  document_folders {
    uuid id PK
    uuid tenant_id FK
    uuid parent_id FK "null at the top; up to 6 levels; deleted only when empty"
    string name "unique in its folder, ignoring case (checked by the API)"
    uuid created_by_id FK
  }
  documents {
    uuid id PK
    uuid tenant_id FK
    uuid folder_id FK "null at the top level"
    enum kind "FILE or LINK; CHECK: url only for links"
    string name
    text description
    string url
    int current_version "latest version number (0 for links)"
    string file_name "latest version, for lists"
    string content_type
    int size
    uuid client_id FK
    uuid project_id FK
    uuid created_by_id FK
    uuid updated_by_id FK
  }
  document_versions {
    uuid id PK
    uuid tenant_id FK
    uuid document_id FK
    int number "UK with document_id"
    string file_name
    string content_type "sniffed from the bytes"
    int size
    bytes data
    string note
    uuid uploaded_by_id FK
  }
```

Deleting a document deletes its versions. Folder links use `NO ACTION`, so a whole company can still be
deleted in one statement while the API refuses to delete folders that aren't empty.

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
| `quotations` | unique `(tenant_id, number)`; `(tenant_id, status)`; `(tenant_id, client_id)` |
| `time_entries` | `(tenant_id, membership_id, started_at)` my time; `(tenant_id, project_id, started_at)` reports; `(tenant_id, task_id)` actual hours |
| `timesheets` | unique `(tenant_id, membership_id, week_start)`; `(tenant_id, status)` approvals |
| `external_links` | unique `(tenant_id, provider, external_type, external_id, entity_type, entity_id)`; `(tenant_id, entity_type, entity_id)` |
| `payment_orders` | unique `(tenant_id, gateway, gateway_order_id)`; `(tenant_id, invoice_id)` |
| `inbound_webhook_events` | unique `(tenant_id, provider, event_id)`; `(tenant_id, received_at)` |
| `attachments` | `(tenant_id, task_id)`; `(tenant_id, expense_id)`; `(tenant_id, asset_id)`; `(tenant_id, created_at)` pending clean-up |
| `assets` | unique `(tenant_id, number)`; `(tenant_id, status)`; `(tenant_id, assigned_to_id)` |
| `asset_assignments` | `(tenant_id, asset_id, assigned_on)`; `(tenant_id, membership_id)` |
| `document_folders` | `(tenant_id, parent_id)` |
| `documents` | `(tenant_id, folder_id)`; `(tenant_id, client_id)`; `(tenant_id, project_id)` |
| `document_versions` | unique `(document_id, number)`; `(tenant_id, document_id)` |

## 7. Planned tables (later phases — not in the schema yet)

All planned tables are tenant-scoped (`tenant_id` + RLS) unless stated otherwise. Tables that were
planned earlier and are now implemented: `quotations`, `quotation_items`, `payment_orders`,
`time_entries`, `timesheets`, `releases`, `client_portal_access` (replaces the planned
`client_portal_users`), `external_links` (replaces the planned `integration_entity_links`),
`inbound_webhook_events`, `share_links`, `repository_links`, `documents`, `document_versions` and
`document_folders` (replacing the planned `folders`; files are stored in Postgres for now, see §5e).

| Table | Phase | Key columns |
|---|---|---|
| `credit_notes` | P3 remainder | id, tenant_id, number, invoice_id, reason, taxable_amount, cgst/sgst/igst, total, issued_at |
| `recurring_invoice_schedules` | P3 remainder | id, tenant_id, client_id, project_id, template (json lines), frequency (MONTHLY/QUARTERLY/YEARLY), next_run_on, end_on, auto_issue, is_active |
| `payment_gateway_accounts` | P3 remainder | Dedicated per-gateway account table if multiple gateways per company are needed (Razorpay keys currently live encrypted in `integration_connections`) |
| `attendance` | P4 remainder | id, tenant_id, membership_id, date, check_in_at, check_out_at, status, source |
| `leave_requests` | P4 remainder | id, tenant_id, membership_id, type, start_date, end_date, days, reason, status, approver_id |
| `deployments` | P4 remainder | id, tenant_id, project_id, release_id, environment, status, commit_sha, deployed_at, source (Elqyra never triggers deployments; records only) |
| `workflows`, `workflow_statuses`, `workflow_transitions` | P4 remainder | Configurable per-project task workflows (see ADR 0006) |
| `documents` / `document_versions` additions | P5 remainder | `client_visible` (portal sharing); `object_key` (`tenants/{tenant_id}/…`), `sha256`, `scan_status` when files move to object storage |
| `client_feedback` | P5 remainder | id, tenant_id, client_id, project_id, rating (CSAT), comment, submitted_by_membership_id |
| `integration_sync_runs` | P6 | id, tenant_id, connection_id, cursor, started_at, finished_at, status, stats (json), error |
| `api_keys` | P6 | id, tenant_id, name, prefix, key_hash, permissions (text[]), last_used_at, expires_at, revoked_at, created_by_id |
| `automation_rules` | P7 | id, tenant_id, name, trigger_event, conditions (json), actions (json), is_active, last_run_at, created_by_id |
| `ai_conversations` | P7 | id, tenant_id, membership_id, title, messages (json: prompts, tool calls, citations), model, token_usage, created_at |
| `saas_invoices` | P8 | **global (platform)**: id, tenant_id (not RLS-scoped, platform-owned), subscription_id, number, period_start, period_end, amount, tax, currency, status, provider_invoice_id, paid_at |
| `usage_counters` | P8 | id, tenant_id, metric (employees, projects, storage_bytes, api_calls), period, value |
