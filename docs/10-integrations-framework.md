# 10 — Integrations Framework

> **Status (current build):**
>
> - **MVP:** marketplace catalog with honest availability, per-tenant connection storage with
>   AES-256-GCM encrypted credentials, `ConnectorRegistry`, **Outgoing Webhooks** (`available`).
> - **Beta** (implemented and tested, marked *Beta* in the marketplace): **GitHub** (fine-grained
>   personal access token), **Jira Cloud** (API token), **Razorpay** (per-company API keys). See
>   [§3a Current Beta connectors](#3a-current-beta-connectors).
> - **Planned (P6):** OAuth 2.0 flows (incl. GitHub App and Jira 3LO), a generic sync engine
>   (scheduling, sync runs, conflict policies), Slack and every other catalog provider
>   (`coming_soon`).
>
> Sections 3–7 and 11 describe the **target framework**; where the current Beta implementation is
> simpler, that is called out explicitly.

### WHERE aggregate snapshot (Beta)

The WHERE source function is maintained and deployed separately; it must be deployed and configured
before connecting Elqyra. Generate a dedicated 32-byte random secret encoded as 64 lowercase hex
characters, configure it as `WHERE_METRICS_SECRET` on the WHERE function, and keep it out of source
control. A company owner provisions the project reference and the same secret using the trusted
terminal procedure below. Elqyra validates the connection, encrypts the credentials per company,
and deletes them on disconnect. Existing connections are unchanged by this setup change. The endpoint must be reachable at
`https://<project-ref>.supabase.co/functions/v1/where-metrics`; redirects are not followed.

The dashboard requires both `dashboard.view` and `integrations.view`. It shows the current number of
profiles, active unexpired trips, approved trip/person memberships on those trips, and distinct
members participating in those trips. Profiles exclude deleted accounts and accounts without
profiles. These are not login, online-user, or historical usage counts; the dashboard date filter
does not apply. Requests time out after eight seconds; unavailable data is not replaced with zeros,
and snapshots older than five minutes (or more than one minute in the future) are labelled stale.
No historical snapshots are stored.

#### Owner-only WHERE people

The separately maintained WHERE `where-members` function must be deployed before this can be used.
Generate another independent 32-byte random secret as 64 lowercase hex characters and configure it
as `WHERE_MEMBERS_SECRET` on that function. It must differ from `WHERE_METRICS_SECRET`. After the
aggregate connection is working, the company owner provisions it through the terminal procedure
below. Elqyra validates it against the same project and encrypts it with that company's connection;
disconnecting deletes both credentials. Replacing the project removes the member credential, and
replacing only the metrics secret preserves it if distinct. Integrations → WHERE shows the status
to the owner without exposing a credential.

#### Secure terminal provisioning

On a trusted machine with this repository and Node 22, run `node scripts/where-provision.mjs`
directly in an interactive terminal. Do not run it in a recorded or shared terminal, and never put
passwords, MFA codes or secrets in shell commands, arguments, logs, or source control. The script
rejects redirected input/output, uses HTTPS except for local loopback testing, asks you to confirm
the Elqyra origin, and prompts for the owner password and optional MFA code without echoing them.
It lists active companies, checks that the selected company's active membership is an owner, and
requires explicit confirmation of the company and action before prompting for the secret without
echo. It accepts either `metrics` (project reference and metrics secret) or `members` (distinct
members secret) and sends it only to the authenticated Elqyra backend. It attempts to revoke its
temporary login session afterwards and reports if revocation fails. The backend validates member
credentials by fetching a page from WHERE without storing or logging the response.

The old browser form has been removed; refresh the dashboard after configuration. Existing
browser tabs should be reloaded after deployment: credential writes carrying standard browser
`Origin` or `Sec-Fetch-Site` headers are rejected. This is a safeguard against accidental browser
use, not an authentication mechanism; the API still enforces the owner's permissions for members.
Existing
aggregate secrets that were previously entered through a browser are not automatically rotated.
If that exposure violates your policy or the secret may have been compromised, coordinate rotation
of `WHERE_METRICS_SECRET` at WHERE and in Elqyra using the terminal procedure. Metrics may be
unavailable between the two updates. Do not rotate credentials merely by deploying this change.

Only the active company's owner with `dashboard.view` and `integrations.view` can request the
on-demand paginated list. It shows display name, linked sign-in methods and last sign-in when
available. Linked methods are not necessarily the most recent method; auth accounts may not match
profile totals. **Recently active** means an authenticated foreground heartbeat was accepted within
two minutes, not that the person is online now; it may persist after leaving. Older clients and
those not participating remain **unknown**, which does not mean offline. Last sign-in does not
establish current activity. Activity requires a separately shipped and enabled WHERE client, and
its privacy and release prerequisites must be settled before release.
Member details are not stored in Elqyra or its query cache; pages are cleared when closed or when
switching company, and member responses and browser requests use no-store. Connection and page requests
are rate-limited. Privacy-sensitive audit events record the company connection and action without
actor, request metadata, member details, or credentials, so they cannot identify the individual
owner who accessed the list.

## 1. Goals

1. **Native or connected** — every company can use Elqyra's native module *or* connect the tool it
   already uses (e.g. keep Jira for tasks, use Elqyra for CRM and invoicing).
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
  Registry --> C2[JiraConnector - Beta]
  Registry --> C3[GithubConnector - Beta]
  Registry --> C5[RazorpayConnector - Beta]
  Registry -.-> C4[SlackConnector - Planned]
  OutHooks[Outgoing webhooks - MVP<br/>built-in, outbox consumer]
  API --> Vault[CryptoService<br/>AES-256-GCM]
  Vault --> DB[(integration_connections)]
  C2 --> Links[(external_links)]
  C3 --> Links
  Sync[Generic sync engine - Planned] -.-> Registry
  Inbound["POST /webhooks/razorpay or github /:id"] --> Verify[Signature check + dedupe<br/>inbound_webhook_events] --> C3 & C5
  Outbox[(outbox_events)] --> Dispatcher --> OutHooks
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
  links: EntityLinkStore;                        // external_links helper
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

  /** React to Elqyra domain events (e.g. post to Slack, push task updates to Jira). */
  handleEvent?(ctx: ConnectionContext, event: DomainEventEnvelope): Promise<void>;

  /** Cheap authenticated call to verify credentials and scopes. */
  healthCheck(ctx: ConnectionContext): Promise<HealthStatus>;
}
```

`ConnectorRegistry.register(connector)` at module init; the marketplace merges registry state with
the shared catalog. A provider is only marked `available` in the catalog when its connector is
registered, tested and documented.

### 3.1 Interface implemented today

The interface currently in code (`apps/api/src/modules/platform/integrations/connector.ts`) is a
subset of the SDK above; it will grow towards it as OAuth and the sync engine land:

```ts
export interface Connector {
  readonly key: string;                       // catalog key: 'github' | 'jira' | 'razorpay'
  readonly provider: IntegrationProvider;     // entry from INTEGRATION_PROVIDERS
  connect(tenantId: string, input: ConnectIntegrationInput): Promise<ConnectIntegrationResultDto>;
  disconnect(connectionId: string): Promise<void>;   // revoke remote grant (best effort) + delete credentials
  sync?(connectionId: string): Promise<void>;
  handleWebhook?(connectionId: string, headers: Record<string, string>, rawBody: string): Promise<void>;
  healthCheck?(connectionId: string): Promise<ConnectorHealth>;
}
```

**Registration.** `ConnectorRegistry` (`platform/integrations/connector-registry.ts`) is the
lookup used by `POST /integrations/:provider/connect` and `DELETE /integrations/connections/:id`.
Feature modules register their connectors in `onModuleInit`:

```ts
export class ConnectorsModule implements OnModuleInit {
  constructor(private readonly registry: ConnectorRegistry,
              private readonly github: GithubConnector,
              private readonly jira: JiraConnector) {}
  onModuleInit() {
    this.registry.register(this.github);
    this.registry.register(this.jira);
  }
}
// GatewaysModule does the same for RazorpayConnector.
```

`register()` throws if the provider is still `coming_soon` in the shared catalog, so a connector
can't be exposed before the catalog says so — and a `coming_soon` provider can never be connected.

## 3a. Current Beta connectors

| | GitHub | Jira Cloud | Razorpay |
|---|---|---|---|
| Catalog | `development`, `authType: api_key`, `beta` | `project_management`, `authType: api_key`, `beta` | `payments`, `authType: api_key`, `beta` |
| Credentials today | Fine-grained **personal access token**, validated with `GET /user` | Site URL (`*.atlassian.net` only) + account email + **API token**, validated with `/rest/api/3/myself`; passwords are rejected | Company's own **key id + key secret + webhook secret**; mode (test/live) derived from the key id; validated against Razorpay |
| Storage | Encrypted in `integration_connections.credentials_enc`; never returned (status endpoints show masked values only). One connection per company | same | same; reconnecting replaces keys in place so the webhook URL stays the same |
| Planned auth | **GitHub App** installation (short-lived installation tokens) / OAuth | **OAuth 2.0 (3LO)** with rotating refresh tokens | — (API keys are Razorpay's model); Razorpay OAuth for partners optional later |
| Inbound | `POST /webhooks/github/:repositoryLinkId` — per-repository-link secret (encrypted), `X-Hub-Signature-256` verified over the raw body, de-duplicated by `X-GitHub-Delivery` in `inbound_webhook_events` | none yet (import + incremental sync; Jira webhooks Planned) | `POST /webhooks/razorpay/:connectionId` — `X-Razorpay-Signature` HMAC-SHA256 over the raw body with the company's webhook secret; de-duplicated by event id in `inbound_webhook_events` |
| What it does | Links repositories to projects (`repository_links`) and creates the repo webhook (manual setup fallback); links commits and PRs to tasks by key; records workflow runs as the project's CI status. **Never triggers deployments** | Imports selected projects and issues; re-import/sync updates linked tasks (dedupe via `external_links`); incremental sync from a watermark with overlap; capped runs resume; 429 retried with `Retry-After` | Pay links, hosted Checkout, signature-verified + server-confirmed recording, signed webhooks, reconciliation refresh — see §11.4 |
| Disconnect | Removes webhooks Elqyra created (best effort), wipes token and webhook secrets; links kept as history | Wipes the encrypted token (Jira API tokens can only be revoked by their owner at id.atlassian.com); links kept | Wipes keys; pay pages fall back to offline payment instructions |
| Not yet | OAuth/GitHub App, GitLab/Bitbucket, deployments | OAuth 3LO, two-way sync, Jira webhooks | Gateway refunds via API, Cashfree/Stripe |

Shared building blocks used by these connectors:

- `connectors/http.ts` — JSON client with timeouts, up to 3 retries on HTTP 429 honouring
  `Retry-After` (seconds or HTTP date) else exponential backoff, `redirect: manual` for
  user-supplied hosts, and error mapping that **never returns 401** to Elqyra clients (a provider
  401 must not sign the user out of Elqyra).
- `external_links` — duplicate-free mapping (unique on tenant, provider, external type/id and local
  entity); all writes are insert-if-absent / upserts.
- `inbound_webhook_events` — per-provider delivery de-duplication with signature validity and
  processing status; repeated invalid-signature deliveries are rate limited per endpoint.
- Connection health: provider failures set `last_error` and publish `integration.error`;
  recovery clears it.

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
  participant S as Elqyra API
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
  `credentials_enc`, set `DISCONNECTED`, keep `external_links` (so a reconnect doesn't
  duplicate) unless the user chooses "Disconnect and remove imported links".

## 5. Credential encryption & key rotation

**Current implementation (`core/crypto/crypto.service.ts`):**

- `credentials_enc`, `webhook_endpoints.secret_enc`, `repository_links.webhook_secret_enc` and
  `users.mfa_secret_enc` use AES-256-GCM with a random 12-byte IV, stored as
  `v1:<base64(iv | authTag | ciphertext)>`.
- A single key comes from `ENCRYPTION_KEY` (32 bytes base64, or derived with SHA-256 from a
  passphrase). The public quotation share-link token key is also derived from it (HMAC with a
  purpose label). After rotating `ENCRYPTION_KEY`, existing quotation links keep working (lookup
  is by token hash) but can no longer be *shown again* in the app; staff generate a new link.
  Rotating it also makes existing ciphertexts unreadable, so credentials must be re-entered until
  versioned keys (below) exist.
- Plaintext credentials exist only in memory for the duration of a call; never logged, never
  returned by the API (status endpoints expose masked identifiers, mode, scopes, `lastSyncAt`,
  `lastError`).

**Planned hardening:**

- Versioned keys: `v2:<keyId>:…` with `ENCRYPTION_KEYS` (map of key id → key) and an active key
  id; decryption supports all configured keys.
- **AAD = `tenantId:rowId`** to bind each ciphertext to its row (copying it to another tenant's
  row would fail decryption).
- Rotation: add new key → set active → audited background re-encrypt job → remove old key.
- Cloud KMS envelope encryption for paid tiers.

## 6. Sync engine (Planned P6)

Today the Jira connector implements a connector-specific subset of this design (watermark cursor
with overlap, paging, resumable capped runs, 429 handling, dedupe via `external_links`, last
sync/error on the connection). The generic engine below generalises it.


| Concern | Design |
|---|---|
| Scheduling | Per connection: incremental sync every N minutes (plan-dependent) + on-demand "Sync now"; webhooks trigger targeted syncs. |
| Cursor | Provider-specific cursor (`updated >= lastSync - overlap` JQL for Jira, `since` / ETags for GitHub) stored in `integration_sync_runs.cursor`; a small overlap window plus idempotent upserts avoids missing edits. |
| Pagination | Page through results; checkpoint cursor after each committed page so a crash resumes. |
| Rate limits | `RateLimitedHttpClient`: honours `Retry-After` and provider headers (`X-RateLimit-Remaining`), token-bucket per connection, exponential backoff with jitter for 429/5xx, max attempts, circuit-breaker to `ERROR` after sustained failures. |
| Retries | Network/5xx/429 retried; 4xx validation errors recorded as item-level failures without aborting the run. |
| Duplicate prevention | `external_links` (implemented; unique on tenant, provider, external type/id, local entity); every import is an upsert keyed by the link. Local creations pushed outward record the link *before* calling the provider (pending state) to avoid double-creates on retry. |
| Conflict resolution | Per-field ownership configured per connection: **source of truth = provider** (default for imported tool), **Elqyra**, or **last-writer-wins** by comparing `external_updated_at` vs `local_updated_at` against the stored link timestamps. Conflicts where both sides changed since last sync are logged to the run and surfaced in the UI; the default resolution follows the configured owner. |
| Loop prevention | Changes applied from a sync are tagged (`origin = connectionId`) so the outbound handler doesn't echo them back; content hash on the link skips no-op updates. |
| Observability | `integration_sync_runs` (status, counts, errors, duration); `last_sync_at`, `last_error` on the connection; alerts on repeated failure. |

## 7. Inbound webhooks

1. **Routing**: provider-specific public endpoints under `/webhooks/*`:
   `POST /webhooks/razorpay/:connectionId` and `POST /webhooks/github/:repositoryLinkId`. The id
   in the path selects the connection / repository link and therefore the tenant — never the
   payload. The id is not a secret: authenticity comes **only** from the signature, verified with
   that tenant's own secret before anything is processed. (Target design: opaque per-connection
   tokens for providers that can't sign.)
2. **Raw body** is captured before JSON parsing for signature verification.
3. **Signature verification** with the provider's scheme (HMAC-SHA256 for GitHub
   `X-Hub-Signature-256`, Razorpay `X-Razorpay-Signature`, Slack `X-Slack-Signature` with
   timestamp; Jira OAuth-app webhooks via JWT/secret as documented by Atlassian), constant-time
   comparison. Invalid → `401`, logged, counted.
4. **Replay protection**: provider delivery/event IDs are stored in `inbound_webhook_events`
   (implemented; unique per tenant + provider + event id) → duplicates return `2xx` without
   re-processing; a delivery stuck in `RECEIVED` after a crash can be taken over by a retry after
   5 minutes. Timestamp tolerance is applied where the provider signs a timestamp (Slack, Planned).
5. **Ack**: Beta connectors verify, de-duplicate and process synchronously inside a tenant
   transaction (small payloads), then return `2xx`. Target: persist + enqueue and process
   asynchronously for heavy providers.
6. **Idempotent processing** using entity links and natural unique keys (e.g.
   `payments (tenant_id, gateway, gateway_payment_id)`).

## 8. Outgoing webhooks (MVP)

Implemented as the built-in `webhooks` connector: endpoints per tenant with event filters, secrets
encrypted at rest and shown once, HMAC-SHA256 signature
`X-Elqyra-Signature: t=<unix>,v1=<hex(hmac(secret, t + "." + body))>`, `X-Elqyra-Event`,
`X-Elqyra-Delivery`, retries with exponential backoff, `webhook_deliveries` log unique per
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

## 11. Provider specifics (target design; current Beta status noted per provider)

### 11.1 Jira (Atlassian Cloud) — Beta today (API token, import + sync); OAuth 3LO & two-way sync Planned

| Aspect | Design |
|---|---|
| Auth | **OAuth 2.0 (3LO)** with `audience=api.atlassian.com`, `offline_access` for refresh tokens (rotating). **Never ask for or store Jira passwords or personal API tokens of users.** |
| Scopes | `read:jira-work`, `read:jira-user`, `write:jira-work` (only if two-way sync enabled), `manage:jira-webhook`, `offline_access` |
| Site selection | After consent, call accessible-resources; user picks the **site** (cloudId) → stored in `config.cloudId`. |
| Project selection | User selects Jira projects to import and maps each to a new or existing Elqyra project (Elqyra project code defaults to the Jira project key). |
| Import | Issues (type → `TaskType`, status category → `TaskStatus` via a configurable mapping, priority, assignee matched by email to active memberships or left unassigned, sprints → `sprints`, epics → `epic_id`, comments). Stored with links `(jira, issue, <issueId>) ↔ (task, <taskId>)`; Jira key kept in task metadata. |
| Sync | Dynamic webhooks registered per site (issue created/updated/deleted, comment created, sprint events) + periodic JQL incremental sync (`updated >= cursor`) to catch missed webhooks; Jira webhooks expire and are refreshed by the scheduler. |
| Conflict handling | Default: Jira is source of truth for imported projects (Elqyra fields read-only except Elqyra-only fields such as billing links); optional two-way mode with last-writer-wins per field and conflict log. |
| Duplicate prevention | `external_links` unique on `(connection_id, 'issue', issueId)`; re-running import updates, never duplicates; reconnect re-uses links. |
| Disconnect | Delete registered webhooks, revoke refresh token, keep imported tasks as native Elqyra tasks (user choice to archive). |

### 11.2 GitHub — Beta today (fine-grained PAT); GitHub App Planned

| Aspect | Design |
|---|---|
| Auth | **GitHub App** (preferred over OAuth App): fine-grained repository permissions, installation per organisation/account → `installation_id` stored per connection; short-lived installation tokens minted on demand (no long-lived user tokens). |
| Permissions | Contents: read, Pull requests: read, Metadata: read, Deployments: read (optional), Commit statuses: read; webhooks for `push`, `pull_request`, `release`, `deployment_status`, `installation`. |
| Linking | Task key regex `\b([A-Z][A-Z0-9]{1,9})-(\d+)\b` matched in branch names, commit messages and PR titles/bodies; resolved to a task within the tenant (project code + number). Links stored in `external_links` (commit SHA / PR number ↔ task). |
| Effects | Task "Development" panel shows branches, commits, PR status; optional automation (P7): PR merged → move task to `TESTING`/`DONE`. Releases/deployments feed `releases`/`deployments`. |
| Security | Webhook secret verification (`X-Hub-Signature-256`); repository selection limited to what the installer granted. |

### 11.3 Slack — Planned (P6)

OAuth v2 bot token with `chat:write`, `channels:read`; per-tenant channel mappings
(e.g. `invoice.issued` → #finance, `task.assigned` → DM via user mapping by email); slash command
`/elqyra` (Planned) verified with Slack signing secret + timestamp; messages contain only what the
recipient channel members should see (no finance data to non-finance channels by default).

### 11.4 Razorpay (payments) — Beta (implemented)

| Aspect | Implementation |
|---|---|
| Auth | Per-company **key id + key secret + webhook secret**, entered by an admin with `integrations.manage`, validated against Razorpay and stored encrypted in `integration_connections`. Mode (`test` / `live`) derived from the key id prefix. One connection per company. |
| Pay links | `POST /invoices/:id/pay-link` → `/pay/:token`: 256-bit random token, only SHA-256 stored (`share_links`), revocable, expiring; only the newest 5 per invoice stay active. Only payable invoices get links. |
| Checkout | `POST /public/pay/:token/order` creates a Razorpay order for the exact balance due in paise (`payment_orders`; reused for 15 min for the same amount; ₹1 minimum). Hosted Checkout collects UPI/card/net banking — **no card data touches Elqyra**. |
| Confirmation | `POST /public/pay/:token/verify` checks the Checkout signature **and** fetches the payment from Razorpay before recording — never trusts the browser alone. |
| Webhooks | `POST /webhooks/razorpay/:connectionId` for `payment.captured`, `order.paid`, `payment.failed`; `X-Razorpay-Signature` (HMAC-SHA256 of the raw body with the webhook secret) verified in constant time; event ids de-duplicated in `inbound_webhook_events`; repeated invalid signatures → 429. |
| Idempotent recording | Verify, webhook and the staff *Refresh* (reconciliation) all call one recording path: invoice row lock + unique `payments (tenant_id, gateway, gateway_payment_id)` → exactly one payment; receipt number; `payment.received`. |
| Edge cases | Money actually received is never rejected: overpayments and payments on cancelled/draft invoices are recorded and **flagged for review** (notes + audit); balance never goes negative. `payment.failed` marks the order `FAILED` and never records money. Rejected stored keys flag the connection. |
| Planned | Refunds via the Razorpay API (refunds are currently *recorded* in Elqyra only), Cashfree / Stripe via the same gateway interface, SaaS subscription billing (P8). |

## 12. Adding a new connector

1. Add/confirm the provider entry in `packages/shared/src/integrations.ts` and keep
   `availability: 'coming_soon'` while building it (the registry refuses to register it, so it
   can't be connected by accident).
2. Implement `Connector` (`apps/api/src/modules/platform/integrations/connector.ts`) in the
   owning feature module (e.g. `modules/connectors/<key>/` or `modules/gateways/`): least-privilege
   credentials, `connect` (validate with a cheap authenticated call, then encrypt via
   `CryptoService`), `disconnect` (revoke/remove provider-side hooks best effort, wipe
   credentials), optional `sync` / `handleWebhook` / `healthCheck`.
3. Register it from the module's `onModuleInit` with `ConnectorRegistry.register(connector)`.
4. Inbound webhooks: add a `@Public()` route under `/webhooks/<provider>/:id` (the
   route-permission test only allows public routes under `/auth`, `/health`, `/public`,
   `/webhooks` and `/invitations/token`), verify the signature over the raw body with the tenant's
   secret, de-duplicate via `inbound_webhook_events`, write through `external_links` / natural
   unique keys.
5. Use `connectors/http.ts` for provider calls (timeouts, 429 + `Retry-After`, safe error mapping).
6. Store platform-level app credentials (future OAuth client ids/secrets) in environment config,
   never in code.
7. Tests: unit tests for signature verification and mappings; e2e with a stubbed provider covering
   idempotency (replay the same webhook/import twice), invalid signatures, disconnect, permissions
   and tenant isolation (a connection of tenant A never processes payloads for B).
8. Add setup docs and a privacy note (what data is read/written).
9. Security review (scopes, data flow) → flip `availability` to `beta`, then `available`.
