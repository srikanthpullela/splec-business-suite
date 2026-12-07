# 12 · Deployment & sharing

Splec Business Suite ships as **one service**: the NestJS API serves `/api/*` and the built React app for every other route.
You need two things: that service and a **PostgreSQL 14+** database. Everything below works on free tiers.

> Redis/BullMQ is not required — background work uses the PostgreSQL outbox (see [ADR-0003](adr/0003-postgres-outbox-before-redis-bullmq.md)).

---

## 1. Run locally (no Docker needed)

```bash
nvm use 22                      # Node 22 (any ≥ 20.19 works)
npm ci
npm run db:start                # terminal 1 — embedded PostgreSQL 17 on :54329 (data in .local/pgdata)
cp apps/api/.env.example apps/api/.env      # already present in this repo checkout
npm run db:migrate -w @splec/api            # schema + Row-Level Security policies
npm run db:seed -w @splec/api               # platform admin, "Splec Developers", demo company
npm run dev                     # terminal 2 — API :4000 + web :5173 (Vite proxies /api)
```

Open http://localhost:5173. The seed prints the platform-admin password (generated once unless `SEED_ADMIN_PASSWORD` is set)
and the demo logins. API docs: http://localhost:4000/api/docs.

Production-like single process locally:

```bash
npm run build && npm run start:prod -w @splec/api   # serves web + API on :4000
```

### Share a live demo from your computer (temporary)

One command starts everything and prints a public HTTPS link anyone can open (Cloudflare quick tunnel — no account needed):

```bash
nvm use 22
npm run demo                 # http://localhost:4000 + https://<random-words>.trycloudflare.com
npm run demo -- --local      # local only
npm run demo -- --build      # rebuild first (after pulling new code)
```

It starts the local database if needed, builds the app if there's no build yet, applies migrations, runs the idempotent seed
(platform admin + demo company), runs a copy of the build from `.local/demo-<port>/` (so rebuilding the repo never disturbs
a running demo), restarts crashed processes and — on macOS — keeps the computer from idle-sleeping while it runs.
Logs: `.local/logs/`. **Ctrl+C** stops everything it started.

Run it in your own **Terminal** window: a demo started by another app (an IDE, an AI assistant session) stops when that app quits.

Limits of a computer-hosted link — use Render (below) for anything you share widely:

- It works only while the command runs and the computer is **awake and online** (closing the laptop lid stops it).
- The address is random and **changes every time the tunnel restarts**; old links then stop working.
- Your computer serves every visitor; it is fine for a demo, not for real customer data.

Security is per request: visitors on the HTTPS link get HSTS, `upgrade-insecure-requests` and `Secure` cookies, while
`http://localhost` keeps working without them. The command refuses to run a public demo with the well-known development
JWT secret (it generates a private one in `apps/api/.env`).

## 2. Free hosting options

| Option | Web service | Database | Persistence | Effort |
|---|---|---|---|---|
| **A. Render Blueprint** | Render free web service | Render free Postgres | DB expires after 30 days (+14-day grace) unless upgraded | ~10 min |
| **B. Render + Neon** (recommended) | Render free web service | Neon free Postgres (0.5 GB) | Permanent | ~10 min |
| **C. Render + Supabase** | Render free web service | Supabase free Postgres (500 MB) | Permanent (pauses after 7 days idle) | ~10 min |
| **D. Any Docker host** | `Dockerfile` (Koyeb, Fly.io, Railway, Cloud Run…) | Any Postgres | Depends | ~15 min |

Render free tier facts (checked December 2026): the web service has 0.1 CPU / 512 MB RAM and **sleeps after 15 minutes
without traffic** (Render shows a loading page and wakes it in about a minute); builds run on 2 CPU / 8 GB with 500 free
build minutes a month; a free Postgres database holds 1 GB, has no backups and **expires after 30 days** (14-day grace to
upgrade, then deleted); free web services **can't send email on ports 25/465/587** — use port 2525 (e.g. Brevo).
No credit card is needed for free services.

### A. Render Blueprint (fastest)

1. Sign in at <https://dashboard.render.com> with **GitHub**, using the account that owns this repository.
2. **New → Blueprint** → connect GitHub → give Render access to this repository (*Only select repositories* is fine) →
   select it. Render reads `render.yaml` and lists a web service (`splec-business-suite`) and a database (`splec-db`).
3. Enter **`SEED_ADMIN_PASSWORD`** — your password for `admin@splec.dev` (10+ characters with upper- and lower-case
   letters and a number). It is the only value you're asked for; secrets are generated automatically.
4. Click **Apply**. The first build and deploy take about 5–10 minutes (`npm ci --include=dev && npm run build`, then
   `prisma migrate deploy`; the server starts listening first and creates the demo company in the background).
5. Open `https://splec-business-suite.onrender.com` (Render adds a suffix if the name is taken) → click
   **Explore the demo company**, or sign in as `admin@splec.dev`. Every push to `main` redeploys automatically.

Optional environment variables (service → *Environment*): `SEED_DEMO_PASSWORD` (default `SplecDemo@2026`), `SMTP_URL` (e.g.
`smtp://USER:KEY@smtp-relay.brevo.com:2525`) and `MAIL_FROM` for real email, `DEMO_LOGIN_ENABLED=false` to hide the demo button.

Before day 30 either upgrade the database (Render's smallest paid Postgres) or move to Neon (B) — free databases are deleted
after the grace period.

### B. Render + Neon (permanent free database)

1. Create a free project at neon.tech (region close to your users, e.g. Singapore / Mumbai). Copy two connection strings:
   the **pooled** one (host contains `-pooler`) and the **direct** one.
2. In `render.yaml` delete the `databases:` block and the two `fromDatabase` entries, then in Render set:
   - `DATABASE_URL` = pooled URL + `&pgbouncer=true&connection_limit=5`
   - `DIRECT_DATABASE_URL` = direct URL (used by `prisma migrate deploy`)
3. Deploy as in A.
4. Neon's default role can bypass Row-Level Security (the API logs a warning at startup). Create the restricted role with
   `scripts/create-app-role.sql` and use it in `DATABASE_URL` so PostgreSQL enforces tenant isolation as well as the app.

### C. Supabase

Same as B using Supabase's *Transaction pooler* URL (port 6543, append `?pgbouncer=true&connection_limit=5`) for `DATABASE_URL`
and the *Session/direct* URL (port 5432) for `DIRECT_DATABASE_URL`.

### D. Docker

```bash
docker build -t splec-suite .
docker run -p 4000:4000 \
  -e DATABASE_URL=... -e DIRECT_DATABASE_URL=... \
  -e JWT_ACCESS_SECRET=$(openssl rand -base64 48) -e ENCRYPTION_KEY=$(openssl rand -base64 32) \
  -e APP_URL=https://your-domain -e CORS_ORIGINS=https://your-domain \
  -e SEED_ON_START=true -e SEED_ADMIN_PASSWORD='...' -e DEMO_LOGIN_ENABLED=true \
  splec-suite
```

## 3. Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `DATABASE_URL` | ✅ | — | Runtime connection (pooled OK) |
| `DIRECT_DATABASE_URL` | ✅ | — | Direct connection for migrations |
| `JWT_ACCESS_SECRET` | ✅ | — | ≥ 32 chars, signs 15-min access tokens |
| `ENCRYPTION_KEY` | ✅ | — | 32 random bytes (base64) — encrypts integration credentials & MFA secrets. **Never change it after go-live** (existing secrets become unreadable). |
| `APP_URL` | prod | `RENDER_EXTERNAL_URL` or `http://localhost:5173` | Public URL used in email links |
| `CORS_ORIGINS` | prod | `RENDER_EXTERNAL_URL` | Comma-separated allowed origins (same-origin deploys don't need more) |
| `PORT` | | `4000` | HTTP port |
| `SMTP_URL` | | empty | e.g. `smtps://user:pass@smtp-relay.brevo.com:465`. Without it, emails (verification, reset, invites) are written to the server log; admins can still copy invite links in the UI. |
| `MAIL_FROM` | | `Splec Business Suite <no-reply@splec.local>` | Sender |
| `SEED_ON_START` | | `false` | Run the idempotent seed at boot |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | | `admin@splec.dev` / generated | Platform Super Admin (owner of "Splec Developers") |
| `SEED_DEMO_DATA` / `SEED_DEMO_PASSWORD` | | `true` / `SplecDemo@2026` | Demo company "Nimbus Digital (Demo)" + demo users |
| `DEMO_LOGIN_ENABLED` | | `false` | Shows **Explore the demo company** (signs in to the demo tenant only) |
| `REGISTRATION_ENABLED` | | `true` | Self-service company sign-up |
| `ACCESS_TOKEN_TTL_SECONDS` / `REFRESH_TOKEN_TTL_DAYS` | | `900` / `30` | Session lifetimes |
| `OUTBOX_POLL_MS` | | `2000` | Event dispatcher poll interval (`0` disables) |
| `SWAGGER_ENABLED` | | `true` | `/api/docs` |

Free SMTP: Brevo (300 emails/day) or Resend (3,000/month) — both provide SMTP credentials.

## 4. Security checklist before sharing publicly

- [ ] Strong `SEED_ADMIN_PASSWORD`; sign in once and enable two-factor authentication on the admin account (Account → Security).
- [ ] Unique `JWT_ACCESS_SECRET` / `ENCRYPTION_KEY` (the API refuses to start in production with the development defaults).
- [ ] Check the startup log line `Row-Level Security enforced for database role "…"`. If it warns that the role is SUPERUSER/BYPASSRLS,
      create the restricted role: `psql "$DIRECT_DATABASE_URL" -v app_password='…' -f scripts/create-app-role.sql`
      and point `DATABASE_URL` at `splec_app`. Tenant isolation is also enforced in the application layer either way.
- [ ] Demo login is intentionally public: it only reaches the demo company. Set `DEMO_LOGIN_ENABLED=false` for a private deployment.
- [ ] Configure SMTP so password resets and invitations are emailed.
- [ ] Enable provider backups (Neon/Supabase point-in-time restore) and keep `ENCRYPTION_KEY` in a password manager.

## 5. CI

`.github/workflows/ci.yml` spins up PostgreSQL 17 with a **non-superuser, NOBYPASSRLS** role (so RLS is really exercised) and runs
type-checking, unit tests, end-to-end tests (including cross-tenant isolation suites) and the production build.
