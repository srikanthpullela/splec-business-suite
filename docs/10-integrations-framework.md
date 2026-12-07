# 10 — Integrations Framework

> **Status:** The catalog, per-tenant connection storage with encrypted credentials, and
> **Outgoing Webhooks** are MVP. Everything else in this document (connector SDK runtime, OAuth
> flows, sync engine, inbound webhooks, Jira/GitHub/Slack/Razorpay connectors) is **Planned
> (P3/P4/P6)**. The marketplace shows those providers as **Coming soon**
> (`availability: 'coming_soon'` in `packages/shared/src/integrations.ts`).

## 1. Goals

1. **Native or connected** — every company can use Splec's native module *or* connect the tool it
   already uses (e.g. keep Jira for tasks, use Splec for CRM and invoicing).
2. **Tenant-isolated** — connections, credentials, webhooks and synced data belong to one tenant.
3. **Safe by default** — least-privilege scopes, encrypted credentials never returned by the API,
   revocation on disconnect, never store user passwords for third-party systems.
4. **Reliable** — idempotent sync, rate-limit aware, observable health.
5. **Uniform** — one SDK interface so adding a connector is mostly mapping code.

## 2. Architecture

```mermaid
flowchart TB
  UI[Marketplace / Connected apps UI] --> API[Integrations module API]
  API --> Registry[ConnectorRegistry]
  Registry --> C1[WebhooksConnector - MVP]
  Registry --> C2[JiraConnector - Planned]
  Registry --> C3[GitHubConnector - Planned]
  Registry --> C4[SlackConnector - Planned]
  Registry --> C5[RazorpayConnector - Planned]
  API --> Vault[CredentialVault<br/>AES-256-GCM]
  Vault --> DB[(integration_connections)]
  Sync[Sync engine - Planned] --> Registry
  Sync --> Links[(integration_entity_links)]
  Inbound["POST /integrations/hooks/:connectionToken"] --> Verify[Signature + replay check] --> Registry
  Outbox[(outbox_events)] --> Dispatcher --> Registry
```

## 3. Connector SDK

```ts
import type { DomainEventEnvelope, IntegrationCategory } from '@splec/shared';

export type AuthType = 'oauth2' | 'api_key' | 'webhook' | 'none';

export interface ConnectorMetadata {
  key: string;                      // matches INTEGRATION_PROVIDERS[].key, e.g. 'jira'
  name: string;
  category: IntegrationCategory;
  authType: AuthType;
  version: string;                  // connector implementation version
  capabilities: ConnectorCapabilities;
  oauth?: {
    authorizeUrl: string;
    tokenUrl: string;
    revokeUrl?: string;
    scopes: string[];               // least privilege
    pkce: boolean;                  // use PKCE when the provider supports it
    extraAuthorizeParams?: Record<string, string>; // e.g. { audience: 'api.atlassian.com', prompt: 'consent' }
  };
  configSchema?: import('zod').ZodType; // non-secret settings (site, projects to sync, mappings)
}

export interface ConnectorCapabilities {
  import?: Array<'projects' | 'tasks' | 'sprints' | 'users' | 'clients' | 'contacts' | 'invoices'>;
  export?: Array<'tasks' | 'comments' | 'invoices' | 'payments' | 'notifications'>;
  inboundWebhooks?: boolean;
  outboundEvents?: string[];        // DomainEventType[] the connector reacts to
  twoWaySync?: boolean;
  payments?: boolean;
}

export interface ConnectionContext {
  tenantId: string;
  connectionId: string;
  actorUserId: string | null;
  config: Record<string, unknown>;              // non-secret
  getCredentials(): Promise<Credentials>;       // decrypted on demand, never logged
  setCredentials(c: Credentials): Promise<void>; // re-encrypts (token refresh)
  http: RateLimitedHttpClient;                   // retries, backoff, Retry-After, timeouts
  links: EntityLinkStore;                        // integration_entity_links helper
  logger: ScopedLogger;                          // redacts secrets
}

export type Credentials =
  | { kind: 'oauth2'; accessToken: string; refreshToken?: string; expiresAt?: string; scopes: string[] }
  | { kind: 'api_key'; keyId?: string; secret: string; webhookSecret?: string }
  | { kind: 'webhook'; signingSecret: string };

export interface ConnectInput {
  code?: string; codeVerifier?: string; redirectUri?: string; // oauth2
  apiKey?: { keyId?: string; secret: string; webhookSecret?: string }; // api_key
  config?: Record<string, unknown>;
}

export interface SyncRequest { mode: 'full' | 'incremental'; cursor?: string | null; resources?: string[] }
export interface SyncResult { cursor: string | null; created: number; updated: number; skipped: number; conflicts: number; hasMore: boolean }

export interface InboundWebhook { headers: Record<string, string>; rawBody: Buffer; receivedAt: Date }

export interface HealthStatus { ok: boolean; checkedAt: string; detail?: string; scopesMissing?: string[] }

export interface Connector {
  readonly metadata: ConnectorMetadata;

  /** Exchange code / validate API key, fetch account identity, return credentials + external account id. */
  connect(ctx: Omit<ConnectionContext, 'getCredentials'>, input: ConnectInput):
    Promise<{ credentials: Credentials; externalAccountId: string; displayName: string; config?: Record<string, unknown> }>;

  /** Revoke tokens / delete provider-side webhooks. Must be safe to call twice. */
  disconnect(ctx: ConnectionContext): Promise<void>;

  /** Refresh OAuth tokens (called by the vault when expiresAt is near). */
  refresh?(ctx: ConnectionContext): Promise<Credentials>;

  /** Pull changes since cursor; idempotent. */
  sync?(ctx: ConnectionContext, req: SyncRequest): Promise<SyncResult>;

  /** Verify signature, de-duplicate, then apply. Throw SignatureError on invalid input. */
  handleWebhook?(ctx: ConnectionContext, hook: InboundWebhook): Promise<{ eventId: string; handled: boolean }>;

  /** React to Splec domain events (e.g. post to Slack, push task updates to Jira). */
  handleEvent?(ctx: ConnectionContext, event: DomainEventEnvelope): Promise<void>;

  /** Cheap authenticated call to verify credentials and scopes. */
  healthCheck(ctx: ConnectionContext): Promise<HealthStatus>;
}
```

`ConnectorRegistry.register(connector)` at module init; the marketplace merges registry state with
the shared catalog. A provider is only marked `available` in the catalog when its connector is
registered, tested and documented.

## 4. Connection lifecycle

```mermaid
stateDiagram-v2
  [*] --> NotConnected
  NotConnected --> Authorizing: user clicks Connect (integrations.manage)
  Authorizing --> CONNECTED: callback ok, credentials encrypted, integration.connected
  Authorizing --> NotConnected: denied / state invalid / timeout
  CONNECTED --> CONNECTED: token refresh / sync / webhooks
  CONNECTED --> ERROR: refresh failed, 401 from provider, health check failing
  ERROR --> CONNECTED: re-authorize or transient issue resolved
  CONNECTED --> DISCONNECTED: disconnect (revoke tokens, delete provider webhooks)
  ERROR --> DISCONNECTED: disconnect
  DISCONNECTED --> Authorizing: reconnect
```

Statuses map to `integration_connections.status` (`CONNECTED`, `ERROR`, `DISCONNECTED`).

### 4.1 OAuth 2.0 authorization code (+ PKCE)

```mermaid
sequenceDiagram
  autonumber
  participant U as User (browser)
  participant S as Splec API
  participant P as Provider (e.g. Atlassian)
  U->>S: GET /integrations/jira/authorize (Bearer, integrations.manage)
  S->>S: state = random 32B, store {tenantId, userId, connector, codeVerifier, redirectAfter, exp 10 min} keyed by sha256(state)
  S-->>U: 302 to provider authorizeUrl?client_id&scope&redirect_uri&state&code_challenge(S256)
  U->>P: consent
  P-->>U: 302 /integrations/oauth/callback?code&state
  U->>S: callback (cookie-less, state is the binding)
  S->>S: look up state hash (single use, not expired), verify current session user == state.userId and active membership in state.tenantId
  S->>P: POST token (code, code_verifier, client secret)
  P-->>S: access_token, refresh_token, expires_in, scope
  S->>P: identity call (accessible resources / installation)
  S->>S: tenant tx: upsert integration_connections (credentials_enc), audit, outbox integration.connected
  S-->>U: 302 back to /integrations/connected?provider=jira
```

- **State** is bound to tenant + user + connector + PKCE verifier, single-use, 10-minute TTL.
- **PKCE (S256)** whenever the provider supports it; confidential-client secret is also used where
  required.
- **Scopes**: least privilege, displayed to the user before connecting; missing scopes reported by
  `healthCheck`.
- **Token refresh**: the vault refreshes when `expiresAt − now < 5 min`, under a per-connection
  advisory lock (`pg_try_advisory_xact_lock(hash(connectionId))`) so concurrent jobs don't race
  rotating refresh tokens; failure → `ERROR` + `integration.error` + notification to connector owner.
- **Revoke**: on disconnect call `revokeUrl` (if any), delete provider-side webhooks, wipe
  `credentials_enc`, set `DISCONNECTED`, keep `integration_entity_links` (so a reconnect doesn't
  duplicate) unless the user chooses "Disconnect and remove imported links".

## 5. Credential encryption & key rotation

- `credentials_enc` / `secret_enc` / `mfa_secret_enc` format:
  `v1:<keyId>:<base64 iv(12B)>:<base64 ciphertext>:<base64 authTag(16B)>`, AES-256-GCM with
  **AAD = `tenantId:connectionId`** (binds the ciphertext to its row; copying it to another tenant's
  row fails decryption).
- Keys come from environment (`ENCRYPTION_KEYS` = JSON map of `keyId → 32-byte base64`,
  `ENCRYPTION_ACTIVE_KEY_ID`). Planned: cloud KMS envelope encryption.
- **Rotation**: add new key → set active → background re-encrypt job (system context, audited)
  rewrites rows still on the old `keyId` → remove old key after verification. Decryption supports
  all configured key IDs.
- Plaintext credentials exist only in memory for the duration of a call; never logged (logger
  redaction), never returned by the API (responses expose `hasCredentials: true`, scopes,
  `externalAccountId`, `lastSyncAt`, `lastError`).

## 6. Sync engine (Planned P6)

| Concern | Design |
|---|---|
| Scheduling | Per connection: incremental sync every N minutes (plan-dependent) + on-demand "Sync now"; webhooks trigger targeted syncs. |
| Cursor | Provider-specific cursor (`updated >= lastSync - overlap` JQL for Jira, `since` / ETags for GitHub) stored in `integration_sync_runs.cursor`; a small overlap window plus idempotent upserts avoids missing edits. |
| Pagination | Page through results; checkpoint cursor after each committed page so a crash resumes. |
| Rate limits | `RateLimitedHttpClient`: honours `Retry-After` and provider headers (`X-RateLimit-Remaining`), token-bucket per connection, exponential backoff with jitter for 429/5xx, max attempts, circuit-breaker to `ERROR` after sustained failures. |
| Retries | Network/5xx/429 retried; 4xx validation errors recorded as item-level failures without aborting the run. |
| Duplicate prevention | `integration_entity_links` with `UNIQUE(connection_id, external_type, external_id)`; every import is an upsert keyed by the link. Local creations pushed outward record the link *before* calling the provider (pending state) to avoid double-creates on retry. |
| Conflict resolution | Per-field ownership configured per connection: **source of truth = provider** (default for imported tool), **Splec**, or **last-writer-wins** by comparing `external_updated_at` vs `local_updated_at` against the stored link timestamps. Conflicts where both sides changed since last sync are logged to the run and surfaced in the UI; the default resolution follows the configured owner. |
| Loop prevention | Changes applied from a sync are tagged (`origin = connectionId`) so the outbound handler doesn't echo them back; content hash on the link skips no-op updates. |
| Observability | `integration_sync_runs` (status, counts, errors, duration); `last_sync_at`, `last_error` on the connection; alerts on repeated failure. |

## 7. Inbound webhooks

1. **Routing**: each connection gets an opaque, unguessable `connectionToken` (stored hashed);
   providers call `POST /api/v1/integrations/hooks/:connectionToken` (payments:
   `/payments/webhooks/:gateway/:connectionToken`). The tenant is derived from the token — never
   from the payload.
2. **Raw body** is captured before JSON parsing for signature verification.
3. **Signature verification** with the provider's scheme (HMAC-SHA256 for GitHub
   `X-Hub-Signature-256`, Razorpay `X-Razorpay-Signature`, Slack `X-Slack-Signature` with
   timestamp; Jira OAuth-app webhooks via JWT/secret as documented by Atlassian), constant-time
   comparison. Invalid → `401`, logged, counted.
4. **Replay protection**: reject timestamps older than 5 minutes where the provider supplies one;
   store provider delivery/event IDs in an inbound-dedup table (Planned `integration_inbound_events`,
   unique per connection + external event id) → duplicates return `200` without re-processing.
5. **Fast ack**: verify, persist, enqueue (outbox), return `2xx` within the provider's timeout;
   processing happens asynchronously in the tenant context.
6. **Idempotent processing** using entity links and natural unique keys (e.g.
   `payments (tenant_id, gateway, gateway_payment_id)`).

## 8. Outgoing webhooks (MVP)

Implemented as the built-in `webhooks` connector: endpoints per tenant with event filters, secrets
encrypted at rest and shown once, HMAC-SHA256 signature
`X-Splec-Signature: t=<unix>,v1=<hex(hmac(secret, t + "." + body))>`, `X-Splec-Event`,
`X-Splec-Delivery`, retries with exponential backoff, `webhook_deliveries` log unique per
endpoint+event, test endpoint, SSRF protections. Verification example in
[07-api-design.md](07-api-design.md#5-outgoing-webhooks).

## 9. Health monitoring

- `healthCheck()` runs on connect, hourly (Planned scheduler), and on demand; results stored on the
  connection (`status`, `last_error`).
- Signals: token refresh failures, 401/403 from provider, missing scopes, webhook signature
  failures, sync error rate, last successful sync age.
- UI: status badge on Connected Apps (Connected / Error with reason / Disconnected) and a "Reconnect"
  CTA. Events `integration.error` → notifications to users with `integrations.manage`.

## 10. Capability declaration

Each connector declares `capabilities` (import/export resources, inbound webhooks, two-way sync,
payments). The UI renders setup steps and toggles from them; the sync engine only schedules declared
resources; the catalog `capabilities` strings (marketing-level) are derived from the same
declaration when a connector becomes available.

## 11. Provider specifics (Planned)

### 11.1 Jira (Atlassian Cloud) — P4/P6

| Aspect | Design |
|---|---|
| Auth | **OAuth 2.0 (3LO)** with `audience=api.atlassian.com`, `offline_access` for refresh tokens (rotating). **Never ask for or store Jira passwords or personal API tokens of users.** |
| Scopes | `read:jira-work`, `read:jira-user`, `write:jira-work` (only if two-way sync enabled), `manage:jira-webhook`, `offline_access` |
| Site selection | After consent, call accessible-resources; user picks the **site** (cloudId) → stored in `config.cloudId`. |
| Project selection | User selects Jira projects to import and maps each to a new or existing Splec project (Splec project code defaults to the Jira project key). |
| Import | Issues (type → `TaskType`, status category → `TaskStatus` via a configurable mapping, priority, assignee matched by email to active memberships or left unassigned, sprints → `sprints`, epics → `epic_id`, comments). Stored with links `(jira, issue, <issueId>) ↔ (task, <taskId>)`; Jira key kept in task metadata. |
| Sync | Dynamic webhooks registered per site (issue created/updated/deleted, comment created, sprint events) + periodic JQL incremental sync (`updated >= cursor`) to catch missed webhooks; Jira webhooks expire and are refreshed by the scheduler. |
| Conflict handling | Default: Jira is source of truth for imported projects (Splec fields read-only except Splec-only fields such as billing links); optional two-way mode with last-writer-wins per field and conflict log. |
| Duplicate prevention | `integration_entity_links` unique on `(connection_id, 'issue', issueId)`; re-running import updates, never duplicates; reconnect re-uses links. |
| Disconnect | Delete registered webhooks, revoke refresh token, keep imported tasks as native Splec tasks (user choice to archive). |

### 11.2 GitHub — P4

| Aspect | Design |
|---|---|
| Auth | **GitHub App** (preferred over OAuth App): fine-grained repository permissions, installation per organisation/account → `installation_id` stored per connection; short-lived installation tokens minted on demand (no long-lived user tokens). |
| Permissions | Contents: read, Pull requests: read, Metadata: read, Deployments: read (optional), Commit statuses: read; webhooks for `push`, `pull_request`, `release`, `deployment_status`, `installation`. |
| Linking | Task key regex `\b([A-Z][A-Z0-9]{1,9})-(\d+)\b` matched in branch names, commit messages and PR titles/bodies; resolved to a task within the tenant (project code + number). Links stored in `integration_entity_links` (commit SHA / PR number ↔ task). |
| Effects | Task "Development" panel shows branches, commits, PR status; optional automation (P7): PR merged → move task to `TESTING`/`DONE`. Releases/deployments feed `releases`/`deployments`. |
| Security | Webhook secret verification (`X-Hub-Signature-256`); repository selection limited to what the installer granted. |

### 11.3 Slack — P6

OAuth v2 bot token with `chat:write`, `channels:read`; per-tenant channel mappings
(e.g. `invoice.issued` → #finance, `task.assigned` → DM via user mapping by email); slash command
`/splec` (Planned) verified with Slack signing secret + timestamp; messages contain only what the
recipient channel members should see (no finance data to non-finance channels by default).

### 11.4 Razorpay (payments) — P3

| Aspect | Design |
|---|---|
| Auth | Per-tenant **API key id + secret** and **webhook secret**, entered by the tenant's owner/finance admin, stored encrypted (`payment_gateway_accounts` / connection). Test and live modes kept separate. |
| Flow | Invoice "Pay online" → create Razorpay order/payment link (amount = balance due in paise, `notes: {tenantId, invoiceId}`) → client pays on Razorpay checkout → Razorpay webhook (`payment.captured`, `payment.failed`, `refund.processed`) → verify `X-Razorpay-Signature` → idempotent upsert into `payments` (unique `(tenant_id, gateway, gateway_payment_id)`) → update invoice `amount_paid`/`balance_due`/status → receipt number → `payment.received` → notify + email receipt. |
| Never | Store card/UPI credentials or CVV; trust client-side "success" callbacks (only verified webhooks or server-side fetch confirm payment). |
| Reconciliation | Daily job fetches payments for the last N days and fixes missed webhooks idempotently. |

Cashfree and Stripe follow the same `PaymentGatewayConnector` interface (`createOrder`,
`verifyWebhook`, `parseEvent`, `refund`, `fetchPayment`).

## 12. Adding a new connector

1. Add/confirm the provider entry in `packages/shared/src/integrations.ts` (keep
   `availability: 'coming_soon'` until done).
2. Create `apps/api/src/modules/integrations/connectors/<key>/` implementing `Connector`
   (metadata with least-privilege scopes, `connect`, `disconnect`, `healthCheck`, optional
   `sync`/`handleWebhook`/`handleEvent`).
3. Define `configSchema` (Zod) and field mappings; register in `ConnectorRegistry`.
4. Store provider client IDs/secrets (platform-level OAuth app credentials) in environment config,
   never in code.
5. Tests: contract tests with recorded fixtures (signature verification, pagination, rate-limit
   headers), idempotency tests (replay same webhook/sync twice), disconnect revokes, tenant
   isolation (connection of tenant A never processes payloads for B).
6. Add setup docs and a privacy note (what data is read/written).
7. Security review (scopes, data flow) → flip `availability` to `beta`, then `available`.
