# ADR 0004 — Short-lived JWT access tokens + rotating refresh-token sessions

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

The SPA and (later) a mobile app call a REST API. We need secure, revocable sessions, protection
against XSS token theft and CSRF, multi-company users (company switching), and compatibility with
a single-origin deployment and future native clients.

## Decision

- **Passwords:** Argon2id via `@node-rs/argon2`; policy ≥ 10 chars with lower/upper/digit
  (`passwordSchema`).
- **Access token:** JWT HS256, **15 minutes**, claims `sub` (userId), `tid` (tenantId), `mid`
  (membershipId); kept **in memory** by the SPA, sent as `Authorization: Bearer`. No permissions in
  the token — loaded from the DB each request with membership re-validation.
- **Refresh token:** opaque random value, **30 days**, in an `HttpOnly; Secure; SameSite=Strict`
  cookie scoped to `Path=/api/v1/auth`; stored only as **SHA-256** hash in `user_sessions`.
  **Rotation on every refresh**; tokens belong to a `family_id`; presenting a revoked token
  revokes the whole family (reuse detection).
- **CSRF:** `POST /auth/refresh` and `/auth/logout` require `X-Splec-CSRF: 1`; strict CORS.
- **Email verification / password reset:** single-use, expiring, hashed tokens in `auth_tokens`.
  Reset revokes all sessions.
- **MFA:** TOTP (otplib), secret encrypted with AES-256-GCM (key from env); login returns
  `{mfaRequired, mfaToken}` then `POST /auth/mfa/login`.
- **Lockout & monitoring:** throttling, `failed_login_count` → `locked_until`, `login_attempts`.
- **Invitations:** single-use hashed token links; admins can copy the link if SMTP is not configured.
- **Company switch:** `POST /auth/switch-tenant` issues a new access token for the selected
  membership; `user_sessions.active_tenant_id` updated.

## Consequences

- ✅ XSS cannot read the refresh token; access token lifetime bounds damage; immediate revocation
  of permissions/membership through per-request DB checks.
- ✅ Stateless verification of access tokens, stateful revocable sessions.
- ⚠️ Page reload requires a refresh call (single-flight in the client) before the first API call.
- ⚠️ HS256 means one shared secret; moving to asymmetric keys (EdDSA/RS256 with `kid`) is planned
  if other services must verify tokens.
- ⚠️ Mobile apps need a cookie-less refresh variant (token in secure storage, device-bound) — Planned.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Long-lived JWT in localStorage | XSS-stealable, not revocable. |
| Server-side sessions only (cookie session id) | Requires CSRF protection on every mutating request and sticky/central session store; less suitable for mobile. |
| Third-party auth (Auth0/Clerk/Cognito) | Cost, data residency, multi-tenant membership model still needed; may add SSO via OIDC later. |
| Permissions inside JWT | Stale for up to token lifetime after role changes. |
