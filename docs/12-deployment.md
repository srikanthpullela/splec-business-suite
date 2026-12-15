# 12 · Deployment & sharing

Elqyra Business Suite ships as **one service**: the NestJS API serves `/api/*` and the built React app for every other route.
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
npm run db:seed -w @splec/api               # platform admin, "Elqyra" company, demo company
npm run dev                     # terminal 2 — API :4000 + web :5173 (Vite proxies /api)
```

Open http://localhost:5173. The seed prints the platform-admin password (generated once unless `SEED_ADMIN_PASSWORD` is set)
and the demo logins. API docs: http://localhost:4000/api/docs.
The seed gives the platform admin's companies (Enterprise) and the demo company an open-ended plan instead of the 14-day
trial; companies that sign up still start with the trial.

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
| **A. Render Blueprint + Neon** (recommended) | Render free web service (`render.yaml`) | Neon free Postgres (1 GB) | Permanent, no expiry | ~15 min |
| **B. Render + Supabase** | Render free web service (`render.yaml`) | Supabase free Postgres (500 MB) | Permanent (pauses after 7 days idle) | ~15 min |
| **C. Any Docker host** | `Dockerfile` (Koyeb, Fly.io, Railway, Cloud Run…) | Any Postgres | Depends | ~15 min |

Render free tier facts (checked December 2026): the web service has 0.1 CPU / 512 MB RAM and **sleeps after 15 minutes
without traffic** (Render shows a loading page and wakes it in about a minute); builds run on 2 CPU / 8 GB with 500 free
build minutes a month; free web services **can't send email on ports 25/465/587** — use port 2525 (e.g. Brevo).
No credit card is needed for free services. Render's own free Postgres isn't used: it holds 1 GB, has no backups and
**expires after 30 days** (14-day grace to upgrade, then it is deleted).

Neon free tier facts (checked December 2026): **no expiry**; per project 1 GB of storage, 100 CU-hours of compute a month
(about 400 hours at the smallest size, 0.25 CU), 5 GB of public network transfer a month and a 6-hour restore window.
The compute **scales to zero after 5 minutes idle** (can't be disabled on Free). While the Render service is awake the
outbox polls the database every 2 s, so Neon stays awake too and sleeps about 5 minutes after Render does. Keep the
compute size at 0.25 CU so the hours last. Files are stored in the database too: **Documents**, images in **Ideas**,
screenshots on tickets, receipts on expenses and photos or invoices on assets. The browser shrinks photos to at most 2000 px first; the API caps each file (5 MB
for idea images, 10 MB otherwise) and each company's total at `FILE_STORAGE_LIMIT_MB` (500 MB by default). They
count toward Neon's 1 GB, which every company on the server shares, so lower the limit if several companies use it.

### A. Render Blueprint + Neon (recommended)

**Database (Neon)**

1. Sign up at <https://neon.com> and create a project: **Postgres 18** (Render's default version) in **AWS Asia Pacific
   (Singapore)**, next to the Render service (`region: singapore` in `render.yaml`).
2. Click **Connect**, turn **Connection pooling** off and copy the URL — it signs in as the database owner. Give it the
   query string `?sslmode=require&connect_timeout=15` (the timeout leaves time for a sleeping compute to wake). A single
   long-running server needs no pooler: the app keeps its own pool of `DB_POOL_SIZE` (10) connections.
3. Create the tables, then the restricted role `splec_app`, which can't bypass Row-Level Security (Neon's owner role can).
   This needs PostgreSQL 18+ client tools. Moving an existing database? Restore it instead of running the migrations
   ([below](#move-an-existing-render-database-to-neon)), then run the role script.
   ```bash
   (cd apps/api && DATABASE_URL="<owner URL>" DIRECT_DATABASE_URL="<owner URL>" npx prisma migrate deploy)
   psql "<owner URL>" -v app_password='<strong password>' -f scripts/create-app-role.sql
   ```
4. The two connection strings for Render, both direct URLs ending in `?sslmode=require&connect_timeout=15`:
   - `DATABASE_URL` = `postgresql://splec_app:<strong password>@<host>/<database>?sslmode=require&connect_timeout=15`
     (host and database as in the owner URL; percent-encode any `@ : / ? #` in the password)
   - `DIRECT_DATABASE_URL` = the owner URL, used only by `prisma migrate deploy`

**Web service (Render)**

5. Sign in at <https://dashboard.render.com> with **GitHub**, using the account that owns this repository.
6. **New → Blueprint** → connect GitHub → give Render access to this repository (*Only select repositories* is fine) →
   select it. Render reads `render.yaml` and lists one web service (`splec-business-suite`).
7. Enter `DATABASE_URL` and `DIRECT_DATABASE_URL` (step 4) and **`SEED_ADMIN_PASSWORD`** — your password for
   `admin@elqyra.com` (10+ characters with upper- and lower-case letters and a number). Other secrets are generated
   automatically.
8. Click **Apply**. The first build and deploy take about 5–10 minutes (`npm ci --include=dev && npm run build`, then
   `prisma migrate deploy`; the server starts listening first and runs the seed in the background).
9. Open `https://splec-business-suite.onrender.com` (Render adds a suffix if the name is taken) and sign in as
   `admin@elqyra.com`. Every push to `main` redeploys automatically.

The Blueprint seeds no demo company (`SEED_DEMO_DATA` and `DEMO_LOGIN_ENABLED` are `"false"`). Set both to `"true"` in
`render.yaml` to add **Nimbus Digital (Demo)** and the **Explore the demo company** button (demo users share
`SEED_DEMO_PASSWORD`, default `ElqyraDemo@2026`). Optional environment variables (service → *Environment*): `SMTP_URL`
(e.g. `smtp://USER:KEY@smtp-relay.brevo.com:2525`) and `MAIL_FROM` for real email. Set both in the dashboard only —
`render.yaml` doesn't declare them, because a value declared there replaces the dashboard's on every Blueprint sync (each
push that changes `render.yaml`). After changing either, choose **Save and deploy** and wait for **Live**.

#### Move an existing Render database to Neon

Earlier versions of `render.yaml` also created a free Render database (`splec-db`), which is deleted after 30 days plus the
grace period. To keep its data, create the Neon project (steps 1–2), then with PostgreSQL 18+ client tools
(`pg_dump --version`):

```bash
PGOPTIONS="-c app.system_context=on" pg_dump -Fc --no-owner --no-acl --enable-row-security "<Render External Database URL>" -f splec.dump
pg_restore --no-owner --no-acl --single-transaction -d "<Neon owner URL>" splec.dump
psql "<Neon owner URL>" -v app_password='<strong password>' -f scripts/create-app-role.sql
```

Plain `pg_dump` stops with "query would be affected by row-level security policy" because forced Row-Level Security
applies to the table owner too; `PGOPTIONS` sets the app's audited system context so the policies return every row, and
`--single-transaction` makes a failed restore leave nothing behind.

In Render open the service → **Environment**, set `DATABASE_URL` and `DIRECT_DATABASE_URL` (step 4) → **Save and deploy**.
Once the site works and its log shows `Row-Level Security enforced for database role "splec_app"`, delete the Render
database: `render.yaml` no longer manages it.

### B. Render + Supabase

Same as A using Supabase's *Transaction pooler* URL (port 6543, append `?pgbouncer=true&connection_limit=5`) for `DATABASE_URL`
and the *Session/direct* URL (port 5432) for `DIRECT_DATABASE_URL`.

### C. Docker

```bash
docker build -t elqyra-suite .
docker run -p 4000:4000 \
  -e DATABASE_URL=... -e DIRECT_DATABASE_URL=... \
  -e JWT_ACCESS_SECRET=$(openssl rand -base64 48) -e ENCRYPTION_KEY=$(openssl rand -base64 32) \
  -e APP_URL=https://your-domain -e CORS_ORIGINS=https://your-domain \
  -e SEED_ON_START=true -e SEED_ADMIN_PASSWORD='...' -e DEMO_LOGIN_ENABLED=true \
  elqyra-suite
```

## 3. Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `DATABASE_URL` | ✅ | — | Runtime connection — in production the restricted `splec_app` role (pooled OK) |
| `DIRECT_DATABASE_URL` | ✅ | — | Direct connection as the database owner, for migrations |
| `DB_POOL_SIZE` | | `10` | Database connections the app keeps open (unless `DATABASE_URL` sets `connection_limit`) |
| `JWT_ACCESS_SECRET` | ✅ | — | ≥ 32 chars, signs 15-min access tokens |
| `ENCRYPTION_KEY` | ✅ | — | 32 random bytes (base64) — encrypts integration credentials & MFA secrets. **Never change it after go-live** (existing secrets become unreadable). |
| `APP_URL` | prod | `RENDER_EXTERNAL_URL` or `http://localhost:5173` | Public URL used in email links |
| `CORS_ORIGINS` | prod | `RENDER_EXTERNAL_URL` | Comma-separated allowed origins (same-origin deploys don't need more) |
| `PORT` | | `4000` | HTTP port |
| `SMTP_URL` | | empty | e.g. `smtp://login:KEY@smtp-relay.brevo.com:2525`. With Brevo use the **SMTP** login and key from *Settings → SMTP & API → SMTP* (not an API key, not your account email). Use `smtp://` (STARTTLS) for ports 2525/587 and `smtps://` only for implicit-TLS port 465. Render's free plan blocks 25, 465 and 587, so use 2525 there. Connections give up after 15 s (override with `?connectionTimeout=…`). Without it, emails (verification, reset, invites) are written to the server log; admins can still copy invite links in the UI. |
| `MAIL_FROM` | | `Elqyra <no-reply@elqyra.com>` | Sender. Providers such as Brevo accept the message and then block it (*Transactional → Logs*: "the sender you used … is not valid") unless this address is validated (*Senders*) or its whole domain is authenticated with DNS records. A free-mail sender such as `@gmail.com` can be validated but cannot be authenticated, so expect spam filtering; authenticate your own domain for real use. Set it in the Render dashboard, not in `render.yaml`. The startup log line `Sending email through … as …` shows the sender in use. |
| `SEED_ON_START` | | `false` | Run the idempotent seed at boot |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | | `admin@elqyra.com` / generated | Platform Super Admin (owner of the "Elqyra" company). The password is only used when the seed creates the admin. If no user has this email but a platform admin exists, the seed uses that admin and creates no second admin or company. |
| `SEED_DEMO_DATA` / `SEED_DEMO_PASSWORD` | | `true` / `ElqyraDemo@2026` | Demo company "Nimbus Digital (Demo)" + demo users (`render.yaml` sets `false`) |
| `DEMO_LOGIN_ENABLED` / `DEMO_LOGIN_EMAIL` | | `false` / `demo@demo.elqyra.com` | Shows **Explore the demo company**, which signs in as `DEMO_LOGIN_EMAIL` to the demo tenant only |
| `REGISTRATION_ENABLED` | | `true` | Self-service company sign-up |
| `ACCESS_TOKEN_TTL_SECONDS` / `REFRESH_TOKEN_TTL_DAYS` | | `900` / `30` | Session lifetimes |
| `OUTBOX_POLL_MS` | | `2000` | Event dispatcher poll interval (`0` disables) |
| `FILE_STORAGE_LIMIT_MB` | | `500` | Most file storage per company (documents, idea images, ticket screenshots, expense receipts, asset files), lowered further by a plan with a smaller `storageGb`. Files are stored in the database. |
| `DATABASE_STORAGE_LIMIT_MB` | | `1024` | Size of the database plan (Neon free: 1 GB). Only shown on the platform overview's *Database storage* meter. |
| `SWAGGER_ENABLED` | | `true` | `/api/docs` |

Company owners and administrators can enable the weekly director summary in **Company settings → Profile**.
It is off by default and runs Monday at 09:00 Asia/Kolkata, with catch-up on the next service wake-up.
The repository's `Wake weekly digest` GitHub Actions schedule wakes the Render free service on Mondays;
GitHub Actions must be enabled and scheduled jobs can run late. Immediate director alerts are independent
of this toggle. Alerts and summaries use a member's secondary email when set, otherwise their primary
email, and omit information the member's role cannot view. Successful SMTP acceptance is not a delivery
guarantee; inspect Brevo's Transactional logs for rejected or blocked messages.

Tickets are emailed to the optional secondary address set in Account settings of the person
responsible for them: the **assignee**, or, while a ticket has no assignee, its **reporter**. An
email goes out when a ticket is created (in a sprint or not) and when it is updated: one email per
save or board move, listing what changed (status, assignee, priority, due date, other fields) above
the ticket's details and its sprint's start, end and duration. Saves that change nothing, comments
and bulk sprint operations (adding work to a sprint, carry-over) send nothing. The address is not
verified; users should check it carefully. Delivery uses the outbox and requires `SMTP_URL` and a
nonzero `OUTBOX_POLL_MS`; without SMTP the outbox retries and eventually marks the event failed. SMTP
delivery is at-least-once, so duplicates are possible after an interruption.

To check that email works, save a secondary address in Account settings and choose **Send test
email**. It sends a real message and, when delivery fails, reports the mail server's reason (login
rejected, host unreachable or blocked). A sender the provider has not validated is only reported by
the provider *after* it accepts the message, so "Test email sent" is not proof of delivery: also open
the provider's log (Brevo: *Transactional → Logs*) and look for the message's status. The test email
bypasses the event outbox that ticket emails use, so also create or edit a ticket and check the
inbox (and spam). A ticket email is only sent when the person responsible has saved a secondary
address, is active and is not a client. In the server log, search for `SprintTaskEmail` (the email
was sent, or why it was skipped), `EventBus` (a failed attempt; it is retried with backoff for about
20 minutes) and `Mail`.

To authenticate your own domain in Brevo (*Settings → Senders, Domains, IPs → Domains → Add a domain →
Authenticate the domain yourself*), add the TXT and DKIM records Brevo lists at your DNS host
(e.g. GoDaddy → DNS → Add New Record) and keep them for as long as you use Brevo. Keep a single DMARC
record; if Brevo asks for a `rua` address, append `,mailto:rua@dmarc.brevo.com` to the existing one
instead of adding a second record. Brevo's *Ask someone else* option emails these steps to whoever
holds the DNS login. Every address on the domain is then valid as `MAIL_FROM`.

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
