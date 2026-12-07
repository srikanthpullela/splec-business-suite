# ADR 0007 — Free-tier single-service deployment

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

The founder needs to share a live demo with prospects at zero cost while the product is built.
Free tiers typically offer one web service (with sleep on idle) and a small managed Postgres; no
Redis. The app must still run as a real SaaS (HTTPS, RLS, secure cookies).

## Decision

- Build **one Docker image** that runs **one NestJS process** serving:
  - the API under `/api` (`/api/v1/*`, Swagger at `/api/docs`), and
  - the built React SPA (`apps/web/dist`) for all other routes with history fallback.
- Host on **Render free web service**; database on **free managed Postgres — Neon or Supabase**
  (Render Postgres free works but expires after 30 days). Use the pooled URL for `DATABASE_URL` and
  the direct URL for migrations (`DIRECT_DATABASE_URL`).
- Run `prisma migrate deploy` (including the RLS migration) on start (`start:prod`).
- **Same origin** for SPA and API → no CORS needed in production, `SameSite=Strict` cookies work.
- **SMTP optional** (Brevo / Resend free tiers); without it, verification/reset/invite links are
  logged and invite links can be copied by admins.
- Background work (outbox dispatcher) runs in-process (ADR 0003).
- Details in [12-deployment.md](../12-deployment.md).

## Consequences

- ✅ Zero cost, one URL to share, simple ops.
- ⚠️ Free web services sleep when idle → cold start of tens of seconds; background jobs pause while
  asleep (outbox catches up on wake).
- ⚠️ Free Postgres limits (storage, compute hours); not for production customer data without a
  paid tier, backups and monitoring.
- ⚠️ Same-process background work competes with requests — split into a worker service on paid tiers.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Separate static host (Vercel/Netlify) + API host | Cross-origin cookies (`SameSite=None`), CORS complexity, two deployments. |
| Kubernetes / multiple services | Cost and complexity unjustified for a demo. |
| Serverless API | Cold starts + Postgres connection handling with per-transaction RLS settings. |
