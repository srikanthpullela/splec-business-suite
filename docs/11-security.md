# 11 — Security

Scope: the Elqyra SaaS (SPA, REST API, database, background processing, integrations). Status
markers: **MVP** = implemented; **Planned** = not yet.

## 1. Assets & trust boundaries

| Asset | Sensitivity |
|---|---|
| Tenant business data (leads, clients, projects, tasks, invoices, payments, expenses, employees) | High — confidential to each tenant |
| Credentials: password hashes, refresh-token hashes, MFA secrets, integration credentials, webhook secrets | Critical |
| Personal data (names, emails, phones, employment data, rates) | High (DPDP / GDPR) |
| Financial records (GST invoices, payments) | High — integrity critical |
| Audit logs | High — integrity critical |
| Platform configuration (plans, tenant status) | Medium |

```mermaid
flowchart LR
  subgraph Internet
    Browser
    Attacker
    Provider[Third-party providers]
    Receiver[Customer webhook receivers]
  end
  subgraph Service[Render web service - TLS terminated at edge]
    API[NestJS API + SPA]
    Dispatcher
  end
  DB[(Managed Postgres - TLS)]
  Browser -- TB1: HTTPS --> API
  Provider -- TB2: signed webhooks - Razorpay and GitHub --> API
  Dispatcher -- TB3: HTTPS signed --> Receiver
  API -- TB4: TLS, app role NOBYPASSRLS --> DB
```

## 2. Threat model (STRIDE-lite)

| # | Threat | Category | Example | Controls | Status |
|---|---|---|---|---|---|
| T1 | Cross-tenant data access | Information disclosure | Changing an ID in a URL to another company's invoice | Tenant only from verified token + active membership; `Db.tenant` transactions; FORCE RLS on every tenant table; foreign-ID validation; 404 for foreign IDs; e2e isolation tests | MVP |
| T2 | Privilege escalation within a tenant | Elevation | Employee calls `POST /invoices/:id/issue` | `@RequirePermissions` on every route (metadata test); permissions from DB each request; project visibility rules; owner protections; no self-escalation | MVP |
| T3 | Credential stuffing / brute force | Spoofing | Password spraying on `/auth/login` | Argon2id; throttling per IP; lockout after 5 failures for 15 min; `login_attempts`; generic error messages; MFA (TOTP) | MVP |
| T4 | Session theft | Spoofing | XSS steals token; stolen refresh token reused | Access token in memory only (not localStorage), 15-min TTL; refresh token httpOnly, Secure, SameSite=Strict, path-scoped; rotation with family reuse detection; CSP | MVP |
| T5 | CSRF | Tampering | Malicious site triggers refresh/logout | Bearer tokens for API (not cookies); refresh/logout require `X-Splec-CSRF: 1` + strict CORS; SameSite=Strict | MVP |
| T6 | Injection (SQL, NoSQL, command) | Tampering | Crafted `sort` param | Prisma parameterised queries; raw SQL only via tagged templates; `sort` whitelisted; Zod validation | MVP |
| T7 | XSS | Tampering / disclosure | Script in task description or client name | React escaping; markdown rendered with sanitiser (no raw HTML); strict CSP via Helmet; no `dangerouslySetInnerHTML` on user content | MVP |
| T8 | SSRF via webhooks/integrations | Disclosure | Webhook URL `http://169.254.169.254/` | https only; DNS resolution + block private, loopback, link-local, metadata ranges; no redirects; timeouts | MVP (webhooks) |
| T9 | Forged / replayed inbound webhooks | Spoofing / Tampering | Fake "payment captured"; replayed GitHub delivery | Raw-body HMAC verification with the **tenant's own** secret (Razorpay `X-Razorpay-Signature`, GitHub `X-Hub-Signature-256`), constant-time compare; dedupe by provider event / delivery id in `inbound_webhook_events`; repeated invalid signatures rate limited; Razorpay payments additionally confirmed server-side via the Razorpay API and recorded idempotently (unique gateway payment id) | MVP (Beta connectors) |
| T10 | Secrets leakage | Disclosure | Integration credentials returned in API / logs | AES-256-GCM at rest; never returned (status endpoints show masked ids only); log redaction; secrets only in env. AAD binding + versioned keys Planned | MVP |
| T11 | Repudiation | Repudiation | "I didn't cancel that invoice" | Audit log written in same tx with actor, IP, UA, request ID; platform audit log | MVP |
| T12 | DoS / resource exhaustion | DoS | Huge payloads, unbounded lists | Body size limit (1 MB JSON), `pageSize ≤ 100`, rate limits, query timeouts (`statement_timeout`) | MVP |
| T13 | Malicious file upload | Tampering | Malware in documents; HTML or SVG served as an image | MVP (files in the database): type judged by the bytes (PNG, JPEG, WebP, GIF, PDF; for documents also Office/OpenDocument/ZIP containers by signature plus extension, legacy Office only with a .doc/.xls/.ppt name, and UTF-8 text that isn't markup; never SVG, HTML or programs), size limits and a per-company storage limit, served with that type and `nosniff` only after a tenant-scoped permission check; documents other than PDFs and images are always downloads (`Content-Disposition: attachment`). Planned (P5): signed URLs, private bucket, malware scan | Partially |
| T14 | Platform admin overreach | Disclosure | Super admin reads tenant invoices | Platform endpoints return metadata/counts only; audited; no impersonation | MVP |
| T15 | Supply chain | Tampering | Compromised npm package | Lockfile, `npm audit`/Dependabot, minimal deps in `@splec/shared`, pinned base images | Partially (Planned CI) |
| T16 | AI prompt injection / data exfiltration | Disclosure | Task text instructs assistant to reveal other data | Tools run with caller context (RLS + RBAC); no write without confirmation; output citations; red-team tests | Planned (P7) |
| T17 | Public link guessing or leakage | Information disclosure | Enumerating `/q/:token` or `/pay/:token`; a forwarded link | 256-bit tokens; only SHA-256 stored (DB leak reveals no usable links); revocable and expiring; strict format check; all invalid/revoked/expired → `404`; per-IP throttling; pages show only client-safe fields; pay links only for payable invoices, newest 5 active | MVP |
| T18 | Client portal user overreach | Elevation / Disclosure | Client user calls staff endpoints, or reads another client's invoices | `client` role has only `portal.access`; staff endpoints need staff permissions; `/portal/*` scoped to tenant **and** client (`client_portal_access`) with 404 outside scope; allow-listed DTOs; internal comments/notifications never exposed; e2e portal isolation suite | MVP |
| T19 | New route shipped without authorization | Elevation | Developer forgets `@RequirePermissions` | Route-permission regression test fails the build for any unreviewed member-level route and any public route outside `/auth`, `/health`, `/public`, `/webhooks`, `/invitations/token` | MVP |

## 3. Controls mapped to requirements

| Requirement | Control (implementation) | Status |
|---|---|---|
| Tenant isolation | Shared schema + `tenant_id` + composite indexes; FORCE RLS `tenant_isolation`; app role `NOSUPERUSER NOBYPASSRLS`; transaction-local `set_config`; fail-closed; system context only for audited jobs; isolation & RLS-coverage tests. See [04-multi-tenancy.md](04-multi-tenancy.md). | MVP |
| RBAC | 77 permission keys; system + custom roles; owner protections; project-scoped visibility. See [05-roles-permissions.md](05-roles-permissions.md). | MVP |
| API authorization | Global `JwtAuthGuard` (opt-out with `@Public`), permission guard (`@RequirePermissions` = all, `@RequireAnyPermission` = any), `@PlatformAdminOnly`, service-level row checks; deny by default. **Route-permission regression test** (`apps/api/test/route-permissions.e2e-spec.ts`) enumerates every route at boot: each must be public, platform-only or permission-gated, or be on a short reviewed member-level allow-list (own account/session, own notifications, permission-filtered search, plan catalogue) — because an ungated route is reachable by any member, including portal-only client users. Public routes are restricted to `/auth/*`, `/health`, `/public/*`, `/webhooks/*`, `/invitations/token/*`. | MVP |
| Client portal isolation | Client users = `client` role (`portal.access` only) + `client_portal_access` link to one client. Portal queries run in the tenant transaction (RLS) **and** filter by that client; only `client_portal_visible` projects, `client_visible` tasks, non-internal comments, own invoices/payments/quotations; out-of-scope ids → 404; staff pickers and directory exclude/deny client users; a notification guard removes staff-only notifications addressed to client users; revocation suspends the membership (effective next request). Covered by `portal.e2e-spec` (client A vs client B, other tenant, staff endpoints). | MVP |
| Public share & pay links | Quotation links: token = HMAC(server key, link id), only SHA-256(token) stored, so the app can re-show a link without storing it; pay links: random 256-bit tokens, hash-only, cannot be re-shown. Both revocable, expiring, throttled; invalid/revoked/expired → 404; public responses are client-safe allow-lists; public quote responses and payments are audited. | MVP |
| Inbound webhooks | Raw body captured before parsing; HMAC verification with per-tenant secrets (Razorpay webhook secret, per-repository GitHub secret, both encrypted); dedupe in `inbound_webhook_events`; invalid deliveries logged and rate limited; the path id only selects the tenant's connection — authenticity comes from the signature. Payments are never recorded on the browser's word (Checkout signature + Razorpay API confirmation). | MVP (Beta connectors) |
| Third-party credentials | Token/API-key connectors (GitHub fine-grained PAT, Jira API token, Razorpay keys) validated before storing, encrypted, never returned; Jira passwords rejected; disconnect wipes credentials and webhook secrets; provider 401s are never passed through as Elqyra 401s. OAuth with least-privilege scopes Planned. | MVP (Beta) |
| Input validation | Zod schemas from `@splec/shared` on params, query and body; unknown keys stripped; strings trimmed and length-limited; enums validated; money bounded. | MVP |
| Output encoding | JSON only from API; React escaping in UI; DTO mappers whitelist fields (no password hashes, token hashes, `*_enc` columns ever serialized). | MVP |
| CSRF | Bearer access tokens; refresh cookie `SameSite=Strict`, path `/api/v1/auth`; custom header `X-Splec-CSRF: 1` on refresh/logout; strict CORS allow-list (credentials only for configured origins). | MVP |
| Rate limiting | `@nestjs/throttler` global + per-route (login, register, forgot password, search, webhook test); lockout. | MVP |
| Security headers | Helmet: CSP (`default-src 'self'`; no inline scripts; `connect-src` self), HSTS (1 year, includeSubDomains), `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, `frame-ancestors 'none'`, `Permissions-Policy` minimal. | MVP |
| File uploads | Stored in tenant tables with forced RLS; type sniffed from the bytes against an allow-list (images, PDF); 5 MB (idea images) or 10 MB (attachments) per file; per-company storage limit. Planned: signed URLs, tenant-prefixed keys, malware scan, private bucket. | MVP (database) / Planned (P5) |
| Encryption in transit | HTTPS only (platform TLS + HSTS); Postgres `sslmode=require`; outgoing webhooks https only. | MVP |
| Encryption at rest | Managed Postgres disk encryption (provider); application-level AES-256-GCM (`v1:` format, single `ENCRYPTION_KEY`) for MFA secrets, integration credentials and webhook secrets. Versioned keys, AAD row binding and KMS are Planned. | MVP |
| Credential storage | Passwords: Argon2id (`@node-rs/argon2`, memory-hard parameters per OWASP). Refresh tokens, email/reset/invite tokens: random ≥ 256-bit, stored as SHA-256 hashes only, single use, expiring. | MVP |
| Audit logs | `audit_logs` (tenant) and `platform_audit_logs`, written in the same transaction; viewer with `audit.view`; append-only by convention (no update/delete endpoints). Planned: hash chaining / export to immutable storage. | MVP |
| Backups | Provider automated backups (Neon PITR / Supabase daily). Planned: documented RPO/RTO, quarterly restore drill, encrypted off-site logical backups for paid tier. | Partial |
| Session expiry | Access 15 min; refresh 30 days sliding with rotation; revocation on logout, password change/reset, MFA disable, deactivation (membership check per request); reuse detection revokes family. Planned: idle timeout setting per tenant, active-sessions UI. | MVP |
| Login monitoring | `login_attempts` (email, IP, success, reason); `failed_login_count`, `locked_until`; audit entries for MFA/password changes. Planned: alerts on anomalies (new country/device), email notice on new sign-in. | MVP / Planned |
| Secrets management | Env vars on the host (Render secrets), never committed (`.env` git-ignored, `.env.example` documents keys); `JWT_SECRET` ≥ 32 bytes random; `ENCRYPTION_KEYS`; startup config validation fails fast. Planned: KMS. | MVP |
| Email security | Enumeration-safe responses for forgot password / register conflicts; links contain single-use tokens; SPF/DKIM/DMARC on sending domain (Planned with SMTP setup). | MVP / Planned |
| Error handling | Global filter: no stack traces/SQL in responses; `requestId` for correlation; 5xx logged with context. | MVP |
| Logging hygiene | No passwords, tokens, secrets or full request bodies in logs; PII minimised. | MVP |
| Dependency security | Lockfile committed; `npm audit` in CI; Dependabot/Renovate. | Planned (CI) |

## 4. Authentication details

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant DB as Postgres
  B->>A: POST /auth/login {email, password}
  A->>DB: user by email, check locked_until
  A->>A: argon2id verify (constant-ish time, dummy hash when user missing)
  alt MFA enabled
    A-->>B: {mfaRequired: true, mfaToken (5 min, purpose=mfa)}
    B->>A: POST /auth/mfa/login {mfaToken, code}
    A->>A: TOTP verify (±1 step window, decrypt secret)
  end
  A->>DB: insert user_sessions {family_id, sha256(refresh), expires 30d}
  A-->>B: {accessToken (JWT 15m)} + Set-Cookie splec_rt (HttpOnly, Secure, SameSite=Strict, Path=/api/v1/auth)
  Note over B: access token kept in memory only
  B->>A: POST /auth/refresh (cookie + X-Splec-CSRF: 1)
  A->>DB: find session by sha256(token)
  alt token already rotated (revoked_at set)
    A->>DB: revoke whole family (reason=reuse)
    A-->>B: 401 REFRESH_TOKEN_REUSED
  else valid
    A->>DB: revoke old, insert new session row in same family
    A-->>B: new access token + new cookie
  end
```

See [ADR 0004](adr/0004-auth-tokens-and-sessions.md).

## 5. Data protection & privacy

Elqyra acts as a **data processor** for the business data its customers (tenants) put in, and as a
**data fiduciary/controller** for account data of its own users (sign-up, billing).

### India — Digital Personal Data Protection Act, 2023 (DPDP)

| Obligation | Approach |
|---|---|
| Notice & consent for own users | Clear privacy notice at sign-up; terms acceptance recorded (`acceptTerms`). |
| Purpose limitation & minimisation | Collect only fields needed per module; optional fields stay optional. |
| Data principal rights (access, correction, erasure, grievance) | Profile edit (MVP); data export & deletion flows (Planned P8); grievance contact in privacy policy. |
| Security safeguards | Controls in §3. |
| Breach notification | Incident process (§6) includes notifying the Data Protection Board and affected principals as required, and tenant customers (as processor). |
| Processors / cross-border | Sub-processor list (hosting, DB, email, LLM) published; DPA with each; region choice documented (Planned: India region hosting option). |
| Retention | Defined retention per data class; deletion after tenant offboarding grace period. |

### GDPR (EU customers, later)

DPA with Standard Contractual Clauses; records of processing; data subject request handling via
tenant admins (export, rectify, erase employee/contact records); EU-region deployment option for
enterprise; DPIA for AI assistant before launch.

### Data export & deletion

- Export (Planned P8): owner-initiated, background job, tenant-scoped, signed download, audited.
- Deletion: soft delete for business records; tenant offboarding hard-deletes via cascade after a
  30-day grace period and removes object storage; backups expire per retention policy (disclosed).
- Individual erasure: removing an employee keeps business records but anonymises personal fields
  where legally permitted (financial records retained for statutory periods, e.g. GST record
  retention requirements in India).

## 6. Incident response basics

| Step | Action |
|---|---|
| 1. Detect | Alerts (Planned), error spikes, `REFRESH_TOKEN_REUSED`, lockout surges, customer reports. |
| 2. Triage | Severity: SEV1 (data exposure / cross-tenant), SEV2 (outage), SEV3 (degraded). Incident commander assigned. |
| 3. Contain | Rotate `JWT_SECRET` (forces re-login), revoke sessions (`user_sessions.revoked_at`), suspend tenant/user, disable webhook endpoints/integrations, rotate encryption keys or provider credentials. |
| 4. Eradicate & recover | Patch, redeploy, restore from backup/PITR if integrity affected; verify with isolation tests. |
| 5. Notify | Affected tenants without undue delay; regulators per DPDP / GDPR (72 h) where applicable. |
| 6. Learn | Blameless post-mortem, action items tracked, docs/tests updated. |

Keep an on-call contact list, a status page (Planned), and pre-written customer notification templates.

## 7. Pre-launch security checklist

- [ ] RLS coverage test passes; app DB role verified `NOSUPERUSER NOBYPASSRLS`; migrations run with a separate role.
- [ ] Two-tenant isolation e2e suite covers every module's list/get/update/delete and every foreign-ID field.
- [ ] Route-permission regression test green; any change to its member-level allow-list or public-route patterns reviewed by a second engineer.
- [ ] Portal isolation suite green (client A vs client B, other tenant, staff endpoints); manual check that no internal comment/notification reaches a client user.
- [ ] Public quotation / pay links: tokens hash-only, expiry and revocation verified; throttles tuned; no internal fields in public responses.
- [ ] Razorpay live keys entered by the customer only; webhook secret configured; signature rejection and duplicate delivery verified in live mode with a small real payment.
- [ ] GitHub/Jira tokens: least-privilege scopes documented for customers (fine-grained PAT repository selection; Jira API token owner); disconnect verified to wipe credentials.
- [ ] `JWT_SECRET`, `ENCRYPTION_KEYS`, DB URLs set as host secrets; `.env` not committed; secrets rotated from any dev values.
- [ ] HTTPS enforced, HSTS on, CSP verified in browser (no violations), CORS allow-list = production origins only.
- [ ] Cookies: `HttpOnly`, `Secure`, `SameSite=Strict`, path-scoped; CSRF header enforced.
- [ ] Rate limits and lockout tuned and tested; login error messages generic.
- [ ] Password policy (≥ 10 chars, mixed case, digit) and Argon2id parameters reviewed; MFA available to all, required for platform super admins.
- [ ] Swagger `/api/docs` disabled or protected in production (decision recorded).
- [ ] Logs reviewed for secrets/PII; error responses contain no stack traces.
- [ ] Webhook SSRF protections tested (private IPs, redirects, DNS rebinding).
- [ ] Backups enabled and one restore tested; RPO/RTO documented.
- [ ] Dependency audit clean of high/critical issues; base image updated.
- [ ] Audit log entries verified for all actions listed in [09-module-specs.md §24](09-module-specs.md#24-audit--security).
- [ ] Privacy policy, terms, DPA, sub-processor list published; grievance officer named (DPDP).
- [ ] GST invoice output reviewed by a qualified professional; financial figures labelled correctly.
- [ ] External penetration test completed and high findings fixed.
- [ ] Incident response contacts and runbook ready.
