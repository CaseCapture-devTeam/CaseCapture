# Deploying CaseCapture on Cloudflare

## For the owner (plain language)

CaseCapture runs as **one Cloudflare "Worker"**. That single thing serves both the website and the server, so there is one
link and nothing else to look after.

| Copy | Link | Database | Purpose |
|---|---|---|---|
| **Preview** | https://casecapture-preview.fayoum.workers.dev | `casecapture-db-preview` | Test copy. Safe to break. Has the test owner and test dentist accounts and skips two-step login. |
| **Production** | (created on the first `deploy:prod`) `casecapture.<your-subdomain>.workers.dev` | `casecapture-db` | The real one. Real two-step login for staff, no test accounts. |

- Receipts and the payment QR image are stored in Cloudflare KV (a private file store). R2 is not needed.
- The database is Cloudflare D1. It keeps a 7-day (30 on the paid plan) point-in-time restore.
- **Cost:** the Workers **Paid plan ($5/month) is needed**. Checking a password uses about 0.1 second of computer time, and the
  free plan only allows 0.01 second per request. Everything else fits easily.
- Nothing goes live on the real link until Claude runs the production deploy, and Claude only does that after you have tested the
  preview and said so.
- Secrets (the signing keys) live only inside Cloudflare. They are never printed or saved in the project.

## For Claude (exact commands)

Run all of these from the repo root (each is an npm script that runs wrangler inside `apps/api`).

```
npm run db:migrate:preview     # apply new SQL files in apps/api/drizzle to the preview database
npm run deploy:preview         # builds the web app in "preview" mode, then deploys casecapture-preview
npm run db:migrate:prod        # same for production (only after the owner approved)
npm run deploy:prod            # production web build + deploy (only after the owner approved)
```

**Order for a release:** `db:migrate:*` first (the migration is written to keep the old code working), then `deploy:*`.

## CI deploys (GitHub Actions)

Pushes to `staging` deploy automatically; production is **manual only** (see below).

| Push to | Runs | Target |
|---|---|---|
| `staging` branch | `.github/workflows/deploy-staging.yml` | migrate + deploy `casecapture-preview`, Pages branch `staging` → `preview.casecapture.pages.dev` |
| manual: Actions → "Deploy production" → Run workflow | `.github/workflows/deploy-prod.yml` | same, then migrates + deploys `casecapture` and Pages branch `main` → `casecapture.pages.dev` |

Both workflows: `npm ci` → typecheck → tests → D1 migrations → Worker deploy → Pages deploy. Opening or updating a PR never deploys. Merging to `staging` deploys preview; production only via the manual button. Auto-deploy on merge to `main` can be enabled later by adding a `push: branches: [main]` trigger once required reviewers are configured on the `production` environment (Settings → Environments → `production` → Required reviewers) — without reviewers there would be no approval pause.

### GitHub secrets (repo → Settings → Secrets and variables → Actions)
- `CLOUDFLARE_API_TOKEN` — account-scoped token: Workers Scripts Edit, Workers KV Storage Edit, D1 Edit, Cloudflare Pages Edit.
- `CLOUDFLARE_ACCOUNT_ID` — from the Workers dashboard sidebar.
- `VITE_LICENCE_PUBLIC_JWK_PREVIEW` / `VITE_LICENCE_PUBLIC_JWK_PRODUCTION` — the licence public key at web build time (same values that live in the git-ignored `apps/web/.env.preview.local` / `.env.production.local`; recover with `npx wrangler secret get LICENCE_PUBLIC_JWK [--env preview]` from `apps/api`).

Approval gate: repo → Settings → Environments → `production` → Required reviewers.

### Files
- `apps/api/wrangler.jsonc`: the Worker. Top level = production, `env.preview` = preview. D1 binding `DB`, KV binding `FILES`,
  static assets from `apps/web/dist` with SPA fallback; only `/v1/*` and `/health` run the API code first.
- `apps/api/src/worker.ts`: the Worker entry (D1 through `src/db/d1.ts`, KV files, WebAssembly Argon2).
- SQL migrations: `apps/api/drizzle/*.sql` (generated with `npm run db:generate -w @casecapture/api`).

### Secrets and settings (per environment; set with `wrangler secret put NAME [--env preview]`, piping the value)
`ACCESS_TOKEN_SECRET`, `LICENCE_PRIVATE_JWK`, `LICENCE_PUBLIC_JWK`, `ADMIN_EMAIL`, optional `RESEND_API_KEY`.
**Google Drive backup (optional, two more settings).** `GOOGLE_CLIENT_ID` (public, a plain variable: add it under `vars` in
`wrangler.jsonc`, in the `preview` block for the test copy) and `GOOGLE_CLIENT_SECRET` (a secret: `wrangler secret put
GOOGLE_CLIENT_SECRET --env preview`, omit `--env` for production). Without both, the Drive backup card is simply not shown and
`POST /v1/drive/token` answers 503 `drive_not_configured`. In Google Cloud Console create an OAuth client of type "Web
application", scope `https://www.googleapis.com/auth/drive.file` only, and register these authorised redirect URIs: `<APP_URL>/oauth/drive`
and, when it differs, `<WEB_ORIGIN>/oauth/drive` (e.g. `https://casecapture.pages.dev/oauth/drive`,
`https://casecapture-preview.fayoum.workers.dev/oauth/drive`, `http://localhost:5173/oauth/drive`). The server refuses any other
redirect address. The server only swaps Google codes and refresh keys for access passes; it never stores or logs them, and
patient data never reaches it (the browser talks to Google Drive directly).
Plain variables are in `wrangler.jsonc` (`NODE_ENV`, `WEB_ORIGIN`, `APP_URL`, and on preview `DEV_SKIP_STAFF_MFA`).
The web app needs the licence PUBLIC key at build time: `VITE_LICENCE_PUBLIC_JWK` in `apps/web/.env.preview.local` (preview) or
`apps/web/.env.production.local` (production). Both files are git-ignored.
Local copy of the preview secrets for `npm run worker:dev`: `apps/api/.dev.vars.preview` (git-ignored).

**The AI that reads payment screenshots (Recharge).** The Worker has an `ai` binding in `wrangler.jsonc` (Workers AI; top level and the
`preview` block). It needs no key and no secret: the default model is `@cf/moonshotai/kimi-k2.6`, which needs the Workers **Paid** plan
(about 5-7 seconds and a fraction of a cent per screenshot). Deploying with the binding is enough; the owner picks the reader in the
Owner Console, Settings, Payments ("Which AI reads the screenshots"). **Optional Anthropic reader:** only if the owner chooses it there
AND has set the key. The owner types the key himself, nobody else ever sees it: `wrangler secret put ANTHROPIC_API_KEY [--env preview]`
(paste the key when asked; never put it in a file, a chat or the repository). Without the key that choice simply does nothing and every
request waits for the owner. The Anthropic code is only loaded when that reader is chosen. Migration `0036_recharge_ai_read` must be
applied first (`db:migrate:*`); it only adds a column and a table.

### Creating the production Worker for the first time
1. Generate fresh keys: `npx tsx src/scripts/keysGenerate.ts` writes a NEW private/public pair to `.env` and the web `.env.local`;
   copy the public key to `apps/web/.env.production.local` as `VITE_LICENCE_PUBLIC_JWK`. Do not reuse the preview keys.
2. `npm run db:migrate:prod`, then `npm run deploy:prod` (this creates the Worker), then put the four secrets with
   `--env` omitted, set `WEB_ORIGIN`/`APP_URL` in `wrangler.jsonc` to the new link and deploy again.
3. Create the owner account by registering with `ADMIN_EMAIL` (the account with that email becomes the owner), then enter the real
   plans, packs and payment details in the Owner Console. There is no sample catalogue in production.

### Seeding a test environment (preview only)
`npm run db:seed:sql -w @casecapture/api -- <out.sql>` writes default settings, the sample catalogue and the two test accounts
(passwords from `apps/api/.env`, stored only as hashes). Apply with
`wrangler d1 execute casecapture-db-preview --remote --env preview --file <out.sql>`, then delete the file.

### Simplifying the catalogue to two tracks (one-off, safe to run twice)
Credits at 10 EGP per case with no bonuses, plus one plan "Monthly" (100 EGP, 15 cases, no yearly price). Every other plan and
every pack is only SOFT-removed (history stays; dentists who are subscribed now keep their plan until it ends). The credits
settings get the new defaults (the on/off switch and the reuse-guard values are kept). Release order: `db:migrate:*` first.
```
# local database (apps/api/.env DATABASE_URL)
npm run catalog:simplify -w @casecapture/api

# preview D1: write the SQL, apply it, delete the file
npm run catalog:simplify -w @casecapture/api -- --remote catalog.sql
cd apps/api && npx wrangler d1 execute casecapture-db-preview --remote --env preview --file catalog.sql && rm catalog.sql

# production D1 (only after the owner approved)
npm run catalog:simplify -w @casecapture/api -- --remote catalog.sql
cd apps/api && npx wrangler d1 execute casecapture-db --remote --file catalog.sql && rm catalog.sql
```
It does not write the audit log (it is a deployment step, not a console action).

### Switching on email campaigns (built, tested, OFF by default)
Marketing email needs three things the project cannot create by itself: **your own domain**, an account with the mail service (Resend)
with that domain verified (its SPF, DKIM and DMARC records added to the domain's DNS), and the key.
1. `wrangler secret put RESEND_API_KEY [--env preview]` (the Worker then really sends; without it the console mailer only writes emails to the log).
2. Set `MAIL_FROM` in `wrangler.jsonc` to an address on the verified domain, e.g. `CaseCapture <hello@yourdomain.com>`, and deploy.
3. In the Owner Console, Messaging > Email: fill in the sender name and postal address (shown in every marketing email), optionally a reply-to
   address, check the daily ceiling (90 by default: Resend's free plan allows 100 a day and the account emails share it), then turn the switch on.
No new secret is needed for the unsubscribe links: they are signed with a key derived from `ACCESS_TOKEN_SECRET`.
Only dentists who confirmed their email AND ticked "Send me tips and offers" are ever emailed (nobody was opted in by migration 0013).

### Limits to keep in mind
- D1 allows at most 100 bound values per statement and, on the free Workers plan, 50 D1 calls per request. The busiest request
  (a sync of 50 events) uses about 25 calls; login about 17; payment submit about 23. The sync batch is capped at 50 events
  (`MAX_SYNC_EVENTS`); the app sends more in several requests.
- Set the variable `LOG_DB_CALLS=1` to log the D1 call count of every request (`wrangler tail --env preview`).
- Rate limits are counted in memory per Worker instance (good enough for now; a Cloudflare rate-limit rule can be added later).
- No scheduled jobs are needed: subscription statuses are tidied lazily when a dentist or staff member looks at them.

## Addresses (Pages front door)

The website is served by the Cloudflare **Pages** project `casecapture` (`apps/pages`). It forwards `/v1/*` and `/health`
to the API Worker through a service binding, so everything stays on one address and the login cookie works.

| Branch deployed | Address | API Worker behind it |
|---|---|---|
| main address (test version until launch; switch to `casecapture` at launch) | https://casecapture.pages.dev | `casecapture-preview` → `casecapture` at launch |
| test version | https://preview.casecapture.pages.dev | `casecapture-preview` |

`npm run deploy:preview` deploys the preview Worker and then the Pages preview.
