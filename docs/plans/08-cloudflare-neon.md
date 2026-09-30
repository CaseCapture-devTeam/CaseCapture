# Branch 8 plan: go online on GitHub + Cloudflare, database on Neon (Contabo later)

> Owner decisions, 2026-09-30:
> - First they chose D1.
> - Then they switched to **Neon Postgres** (hosted from Cloudflare), moving to a Contabo VPS later.
>
> The D1 route was dropped because it meant rewriting the database layer twice.

## What goes where

| Piece | Service | Cost |
|---|---|---|
| Website (dentist app + Owner Console) | Cloudflare **Pages**, auto-built from GitHub | Free |
| Server (accounts, subscriptions, payments, content) | Cloudflare **Workers** | Paid plan, ~$5/month (secure password checking needs more CPU than the free plan allows) |
| Database | **Neon Postgres**. It is the same kind of database as today and as Contabo later, so our code and tests stay as they are. | Free tier (0.5 GB, plenty: no photos are stored) |
| Fast database connection from Workers | Cloudflare **Hyperdrive** (connection pooling) | Included |
| Receipts, QR images | Cloudflare **R2** storage | Free tier |
| Emails (verify, forgot password, notices) | **Resend** | Free tier: 3,000 emails/month |
| Scheduled jobs (renewals, clean-ups) | Workers **Cron Triggers** | Included |

**Test links for every branch:**
- Each pushed branch gets its own preview site on Pages, on a separate Neon **branch database**. Neon can copy the database per branch, so tests never touch real data.
- Only `main` deploys to your real domain, so nothing goes live without your test and merge approval.

## What changes in the server (small)

| Area | Today | On Cloudflare |
|---|---|---|
| Database connection | Local PGlite / `pg` | Neon through Hyperdrive. Transactions, row locks and advisory locks all keep working, so **the money flows are unchanged**. |
| Password hashing | Native Argon2 library | WebAssembly Argon2, same strength and compatible hashes |
| Receipt and QR files | Database / disk | R2 storage |
| Rate limits (login, sync) | Server memory | Cloudflare rate-limit binding |
| Emails | Logged in development | Resend |
| Server start-up | Node server | A Worker entry is added. Node stays for local development and for Contabo later. |
| Migrations | Run at start-up | Run by a deploy command (Workers can't run them at start-up) |

Everything else stays: Hono, Zod, the signed licence card, all tests and the privacy rule (patient data never reaches the server).

## Your steps (click-by-click guide provided)

For safety you create the accounts and paste the keys yourself. I can't type passwords or keys into those sites.
1. **Cloudflare:** add your domain, then change the nameservers at GoDaddy (see the guide).
2. **Neon:** create a free account and a project in region **Frankfurt (eu-central-1)**, the closest to Egypt. Copy the connection string into Cloudflare Hyperdrive.
3. **Cloudflare Pages:** connect the GitHub repo ("Connect to Git").
4. Turn on **Workers Paid** ($5/month).
5. **Resend:** create a free account and verify the domain. Cloudflare adds the DNS records.
6. Paste the secret keys into the Worker settings: signing keys, Resend key and admin email.

## Build order (branch `chore/cloudflare-deploy`)

1. **Worker entry and adapters:** database via Hyperdrive, WASM password hashing, R2 files, rate limits, Resend, cron. The whole existing test suite must still pass.
2. **Config:** `wrangler` config, the Pages build with its API address, security headers, and a migration command for deploy.
3. **Owner guides:** `docs/DEPLOY-CLOUDFLARE.md` (plain language), plus `docs/MOVE-TO-CONTABO.md` for later (a database copy with `pg_dump`/restore, and swapping the Worker for the Node server in Docker).
4. **Opus review** (security, secrets, privacy), then a test deploy on a preview link, then your test checklist.

After this, the credits wallet (plan 07) is built next.
