# Branch 8 plan: go online on GitHub + Cloudflare (D1 now, Contabo later)

> Owner decision, 2026-09-30: host on Cloudflare with the D1 database now, and move to a Contabo VPS (Postgres) later.

## What goes where

| Piece | Cloudflare service | Cost |
|---|---|---|
| Website (dentist app + Owner Console) | **Pages**, auto-built from GitHub | Free |
| Server (accounts, subscriptions, payments, content) | **Workers** | Paid plan, ~$5/month (secure password checking needs more CPU than the free plan allows) |
| Database | **D1** (Cloudflare's SQLite database) | Free tier: 5 GB, plenty for years |
| Receipts, QR images | **R2** storage | Free tier |
| Emails (verify, forgot password, notices) | **Resend** (sends through the Worker) | Free tier: 3,000 emails/month |
| Scheduled jobs (renewals, clean-ups) | Workers **Cron Triggers** | Included |

**Test links for every branch:**
- Each pushed branch gets its own preview site on Pages, using a separate test database.
- Only `main` deploys to your real domain, so nothing goes live without your test and merge approval.

## The key design choice: one code, two databases

We don't rewrite for D1 and then rewrite again for Contabo. The server code becomes **database-neutral**:
- Services use only database commands that work the same on SQLite (D1) and Postgres.
- One table definition produces both the D1 and the Postgres migrations.
- A small adapter picks D1 (Cloudflare) or Postgres (Contabo, and local tests).
- **The later move to Contabo** means switching the adapter, exporting D1 and importing it into Postgres with a script I'll write and test. There are no code changes.

## What must change in the server (honest size)

| Area | Today | On D1 |
|---|---|---|
| **Multi-step safety** (35 places: approving payments, counting cases, login refresh, publishing content) | Postgres transactions and row locks | D1 has no long transactions. These become **single atomic batches** and **"only if unchanged" updates**, so two clicks at once can never double-approve or double-count. Each gets a race test. |
| Postgres-only commands (133 small spots) | JSON columns, big numbers, date maths | Neutral equivalents (JSON as text, integers, dates as ISO text / epoch) |
| Password hashing | Native Argon2 library | WebAssembly Argon2, the same strength. Existing test passwords keep working. |
| Receipt and QR files | Database / disk | R2 storage |
| Rate limits (login, sync) | Server memory | Cloudflare's rate-limit feature |
| Emails | Logged to the console in development | Resend |
| Server start-up (Node) | Node server | Worker entry. Node stays for local development and for Contabo later. |

Everything else stays: Hono, Zod checks, the signed licence card and the privacy rule. Patient data still never reaches the server.

## Your steps (I'll give a click-by-click guide with screenshots)

For safety, you create the accounts and paste keys yourself. I can't type passwords or keys into those sites.
1. Create a free **Cloudflare** account and **add your domain**, then change the nameservers at GoDaddy to Cloudflare's two. It takes about 10 minutes, plus up to a day to take effect.
2. In Cloudflare, connect the **GitHub** repo to Pages (one click, "Connect to Git").
3. Turn on **Workers Paid** ($5/month).
4. Create a free **Resend** account and verify the domain. Cloudflare adds the DNS records.
5. Paste the secret keys I tell you into the Worker settings: signing keys, Resend key and admin email.

I prepare everything else: config files, database creation commands, migrations, first owner account setup and a health check.

## Build order (branch `chore/cloudflare-deploy`, from the latest branch)

1. **Database-neutral layer:** a dual schema and migrations, the adapter, and the conversion of the 35 multi-step flows with race tests. The whole existing test suite must pass on **both** SQLite and Postgres.
2. **Worker entry:** password hashing, R2 files, rate limits, Resend, cron.
3. **Pages build config:** the API address and security headers.
4. **Owner guide:** `docs/DEPLOY-CLOUDFLARE.md` (plain language), plus `docs/MOVE-TO-CONTABO.md` for later.
5. **Opus review** (security, money flows, privacy), then a test deploy on a preview link, then your test checklist.

Credits wallet (plan 07) is built on the new layer afterwards, so it works on D1 from day one.

## Risks and how they're handled

| Risk | Handling |
|---|---|
| A money flow breaks during conversion | Every flow keeps its existing tests, plus new "two requests at the same moment" tests on both databases |
| D1 limits (size, queries) | Our data is small (no photos). Limits are far above our needs for years. |
| Moving to Contabo later | Export and import script tested in this branch against a copy of the data |
