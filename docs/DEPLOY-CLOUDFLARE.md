# Deploying CaseCapture on Cloudflare

## For the owner (plain language)

CaseCapture runs on Cloudflare as a **Pages website in front of an API Worker**. Staging and production are fully separate copies: separate Workers, databases and file stores.

| Copy                             | Address                               | Database                                                 | Purpose                                                                                            |
| -------------------------------- | ------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| **Staging**                      | https://staging.casecapture.pages.dev | `casecapture-db-staging`                                 | Safe place to test changes. Has the test owner and test dentist accounts and skips two-step login. |
| **Live today**                   | https://casecapture.pro               | `casecapture-db-preview` (through `casecapture-preview`) | The current live site. It still runs on the preview Worker until launch.                           |
| **Production (not created yet)** | `casecapture.pro` after launch        | `casecapture-db`                                         | The real one. Real two-step login for staff, no test accounts.                                     |

- **Do not deploy `casecapture-preview` for staging work.** That Worker currently runs `casecapture.pro`. Staging deploys `casecapture-staging` only.
- The Pages project has two front doors: `main` → the live address, `staging` → the staging address.
- Receipts and payment QR images are stored in Cloudflare KV (a private file store). R2 is not needed.
- The database is Cloudflare D1. It keeps a 7-day (30 on the paid plan) point-in-time restore.
- **Cost:** the Workers **Paid plan ($5/month) is needed**. Checking a password uses about 0.1 second of computer time, and the free plan only allows 0.01 second per request. Everything else fits easily.
- Secrets (passwords and signing keys) live inside Cloudflare and GitHub environments. They are never printed or committed.
- The production Worker is created only during the production bootstrap, after you approve. The `casecapture-db` database already exists but has not been migrated yet.

## Deploy commands

Run these from the repo root:

```bash
npm run db:migrate:preview   # apply new SQL files to casecapture-db-staging
npm run deploy:preview       # build web + deploy casecapture-staging + Pages branch staging
npm run db:migrate:prod      # apply new SQL files to casecapture-db (production)
npm run deploy:prod          # build web + deploy production Worker + Pages branch main
```

**Release order:** migrate first (migrations keep the old code working), then deploy.

## CI deploys (GitHub Actions)

| Trigger                       | Workflow                               | Target                                                                                                                     |
| ----------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Push to `staging`             | `.github/workflows/deploy-staging.yml` | migrate `casecapture-db-staging` → deploy `casecapture-staging` → Pages branch `staging` → `staging.casecapture.pages.dev` |
| Push to `main`, or manual run | `.github/workflows/deploy-prod.yml`    | migrate `casecapture-db` → deploy `casecapture` → Pages branch `main` → `casecapture.pro`                                  |

Both workflows run `npm ci` → typecheck → tests → D1 migrations → Worker deploy → Pages deploy. Opening or updating a pull request never deploys.

### GitHub environments

| Environment  | Allowed branch | Used by             |
| ------------ | -------------- | ------------------- |
| `Staging`    | `staging`      | staging workflow    |
| `Production` | `main`         | production workflow |

The workflows take the licence public key from their environment:

- `Staging` has `VITE_LICENCE_PUBLIC_JWK` set to the staging key.
- `Production` does not have a key yet. Add one during the production bootstrap. Do not reuse the staging key, and do not run the production workflow until the key is set.

Add **Required reviewers** to `Production` before relying on it as an approval gate. Until then, a push to `main` deploys without a manual pause.

### Repository secrets

- `CLOUDFLARE_API_TOKEN` — account-scoped token with Workers Scripts Edit, Workers KV Storage Edit, D1 Edit and Cloudflare Pages Edit.
- `CLOUDFLARE_ACCOUNT_ID` — from the Workers dashboard sidebar.

## Cloudflare resources

| Resource     | Staging                                                           | Production                                                |
| ------------ | ----------------------------------------------------------------- | --------------------------------------------------------- |
| Worker       | `casecapture-staging` (Wrangler env `preview`)                    | `casecapture` (top level, not created yet)                |
| D1           | `casecapture-db-staging` (`c26c7151-5376-48a8-a7ba-88cb1e70aa86`) | `casecapture-db` (`f31e1867-59de-4420-b211-43eac73266ec`) |
| KV           | `casecapture-files-staging` (`3e52301569964e33aed0f223ab2b6511`)  | `casecapture-files` (`49bebc638c744eb6893accbc0e5e4801`)  |
| Pages branch | `staging`                                                         | `main`                                                    |

`apps/api/wrangler.jsonc`: top level = production, `env.preview` = staging. It carries the Cloudflare `account_id`; Pages configuration does not support that field.
`apps/pages/wrangler.toml`: top-level binding is the live Worker; `[env.preview]` is the staging binding. Change the top-level binding from `casecapture-preview` to `casecapture` only at launch.

## Worker secrets and variables

Per environment, set with `wrangler secret put NAME --env preview` for staging, or without `--env` for production:

- `ACCESS_TOKEN_SECRET`
- `LICENCE_PRIVATE_JWK`
- `LICENCE_PUBLIC_JWK`
- `ADMIN_EMAIL`
- optional `RESEND_API_KEY`

Cloudflare never returns secret values. Back up the private licence key in your password manager; it cannot be recovered from the dashboard or Wrangler.

Plain variables are in `apps/api/wrangler.jsonc`:

- Production: `NODE_ENV=production` (also needs `WEB_ORIGIN` and `APP_URL`, currently missing).
- Staging: `NODE_ENV=development`, `DEV_SKIP_STAFF_MFA=true`, `WEB_ORIGIN` and `APP_URL` set to `https://staging.casecapture.pages.dev`.

## Licence keys

The web app verifies licence cards offline with a **public** key baked into the build. The matching **private** key signs licences in the Worker.

- Staging uses a separate key pair from live. Staging licences will not validate against `casecapture.pro`.
- Local development keys live in the git-ignored `apps/api/.env` and `apps/web/.env.local`.
- Generate a pair with `npm run keys:generate -w @casecapture/api`. It writes `ACCESS_TOKEN_SECRET`, `LICENCE_PRIVATE_JWK`, `LICENCE_PUBLIC_JWK` to `apps/api/.env` and `VITE_LICENCE_PUBLIC_JWK` to `apps/web/.env.local`.
- After generating, set the Worker secrets and put the public key in the matching GitHub environment secret. Do not put the private key in GitHub.

## Creating the production Worker for the first time

1. Add top-level `WEB_ORIGIN` and `APP_URL` to `apps/api/wrangler.jsonc` (the live address). Confirm the top-level Worker name is `casecapture`.
2. Generate a **new** production key pair. Do not reuse the staging keys.
3. Add the production public key to the `Production` GitHub environment as `VITE_LICENCE_PUBLIC_JWK`.
4. Run `npm run db:migrate:prod`.
5. Run `npm run deploy:prod` to create the Worker, then set the Worker secrets without `--env preview`, then run `npm run deploy:prod` again so the final assets and configuration are live.
6. Change the top-level `service` in `apps/pages/wrangler.toml` from `casecapture-preview` to `casecapture`, then deploy Pages branch `main`.
7. Register the owner account with `ADMIN_EMAIL` (the account with that email becomes the owner), then enter the real plans, packs and payment details in the Owner Console. There is no sample catalogue in production.
8. Add required reviewers to the `Production` environment before the first real release.

## Seeding staging

Staging test accounts are created from `DEV_ADMIN_PASSWORD` and `DEV_DENTIST_PASSWORD` in `apps/api/.env`. Set both before generating the seed file.

```bash
npm run db:seed:sql -w @casecapture/api -- staging-seed.sql
cd apps/api
npx wrangler d1 execute casecapture-db-staging --remote --env preview --file staging-seed.sql
rm staging-seed.sql
```

Do not copy the preview or staging database into production, and never seed production.

## Simplifying the catalogue to two tracks (one-off, safe to run twice)

Credits at 10 EGP per case with no bonuses, plus one plan "Monthly" (100 EGP, 15 cases, no yearly price). Every other plan and every pack is only SOFT-removed (history stays; dentists who are subscribed now keep their plan until it ends). The credits settings get the new defaults (the on/off switch and the reuse-guard values are kept). Release order: `db:migrate:*` first.

```bash
# local database (apps/api/.env DATABASE_URL)
npm run catalog:simplify -w @casecapture/api

# staging D1: write the SQL, apply it, delete the file
npm run catalog:simplify -w @casecapture/api -- --remote catalog.sql
cd apps/api && npx wrangler d1 execute casecapture-db-staging --remote --env preview --file catalog.sql && rm catalog.sql

# production D1 (only after the owner approved)
npm run catalog:simplify -w @casecapture/api -- --remote catalog.sql
cd apps/api && npx wrangler d1 execute casecapture-db --remote --file catalog.sql && rm catalog.sql
```

It does not write the audit log (it is a deployment step, not a console action).

## Addresses (Pages front door)

The website is served by the Cloudflare Pages project `casecapture` (`apps/pages`). It forwards `/v1/*` and `/health` to the API Worker through a service binding, so everything stays on one address and the login cookie works.

| Pages branch                | Address                                                                             | API Worker behind it                            |
| --------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------- |
| `main` (live until cutover) | https://casecapture.pro, https://www.casecapture.pro, https://casecapture.pages.dev | `casecapture-preview` → `casecapture` at launch |
| `staging`                   | https://staging.casecapture.pages.dev                                               | `casecapture-staging`                           |

Cloudflare does not allow custom domains on Pages preview branches, so staging uses the `staging.casecapture.pages.dev` address.

## Limits to keep in mind

- D1 allows at most 100 bound values per statement and, on the free Workers plan, 50 D1 calls per request. The busiest request (a sync of 50 events) uses about 25 calls; login about 17; payment submit about 23. The sync batch is capped at 50 events (`MAX_SYNC_EVENTS`); the app sends more in several requests.
- Set the variable `LOG_DB_CALLS=1` to log the D1 call count of every request (`wrangler tail --env preview`).
- Rate limits are counted in memory per Worker instance (good enough for now; a Cloudflare rate-limit rule can be added later).
- No scheduled jobs are needed: subscription statuses are tidied lazily when a dentist or staff member looks at them.
