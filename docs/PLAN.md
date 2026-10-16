# CaseCapture: combined master plan (v2 + accounts, subscriptions, admin, offline sync)

## Context

CaseCapture turns a dentist's case photos and clinical notes into a polished PowerPoint, a PDF and an interactive web page, tailored to each specialty.

**Where things stand:**

- The v1 prototype is a single 2.1 MB HTML file with no saving, no accounts and no way to get paid.
- I started rebuilding it as a proper app (plan v1). About 45 source files are written under `apps/web/src`:
  - Data model, on-device database, specialty catalog (14 specialties) and learning engine.
  - Photo pipeline, all three export engines, English/Arabic text.
  - Design system, app shell, dashboard, cases library and the editor frame.
- Nothing is committed to git yet.

**What you now want on top of that:**

- Real accounts: register, log in, forgot password.
- A dynamic subscription model: 3 free cases, then paid plans. Payment by InstaPay / Vodafone Cash receipt, approved by you.
- An owner/admin dashboard with usage and marketing insights.
- Full offline use with background auto-sync.
- A future mobile app, and a working method with git branches.

**Key principle you confirmed:**

- Patient data (names, photos, clinical notes) stays on the dentist's device, plus their own Google Drive if they connect it. The one exception is a link the dentist chooses to share: it keeps an encrypted copy of that case page on our server, which we cannot read (the key is only in the link), until the link dies or the dentist removes it.
- Our server only holds dentist accounts, subscriptions, payments and anonymous usage stats: which specialties, how many cases, which formats.
- That is enough to run the business and the marketing without holding medical data.

---

## Our working agreement

| Rule                                  | How I'll apply it                                                                                                                                                                                                       |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plain-language decisions              | Every important decision comes to you as a short table: option, what it means for the business, my recommendation.                                                                                                      |
| Production quality                    | Typed code, tests, accessible and responsive UI in English/Arabic and light/dark, and security reviews before each merge.                                                                                               |
| UI/UX skill                           | Install **ui-ux-pro-max** into the project with `npx ui-ux-pro-max-cli init --ai claude`. It needs Python 3, which is already on this PC. I'll use it for design-system decisions alongside the existing `craft` skill. |
| Opus plans and reviews, Sonnet builds | Big requests: Opus writes a plan for your approval. Small requests: Opus thinks, a **Sonnet** sub-agent writes the code, then Opus reviews the diff before I show you.                                                  |
| Git                                   | I own the repo. One branch per feature, clear commits. **I only merge into `main` when you say so, after your manual test.**                                                                                            |

I'll also write these rules into `CLAUDE.md` in the repo, so every future session follows them.

---

## Decisions in plain words

| Topic                                  | Decision                                                                                                                                                                                                                                                      | Why                                                                                                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Where patient data lives               | Dentist's device (browser database). Optional backup to their Google Drive. More providers later (OneDrive, Dropbox) through one "backup provider" plug.                                                                                                      | Privacy and trust. No readable medical data on our server (only an encrypted copy of a case the dentist shares by link), so less legal risk and lower storage cost.                        |
| What our server stores                 | Dentist accounts, plans, subscriptions, payment requests and receipts, notifications, anonymous usage events and case "fingerprints": specialty, dates, exported yes/no, formats, photo count, plus encrypted copies of case pages shared by link (we cannot read them; they are deleted 7 days after the last open (7 days after creation if never opened), or when the dentist stops them; a follower is recorded only as account + link).                                                                | Enough for billing, admin control and marketing insights.                                                           |
| Frontend                               | React + TypeScript installable web app (PWA) that works offline. This is the one already in progress.                                                                                                                                                         | Fast, one codebase for desktop, tablet and phone, and easy to turn into a mobile app.                               |
| Backend                                | **Node.js + TypeScript API** using the Hono framework, **PostgreSQL** database, Drizzle for database migrations, Zod for input validation. The validation rules are shared with the frontend.                                                                 | Industry-standard and portable: the same code runs on your PC today, a free cloud tier tomorrow, and Contabo later. |
| Hosting now                            | You haven't bought a server, so we build and test **fully on your PC**. No Docker needed: the database runs embedded (PGlite) in development.                                                                                                                 | No cost until you're ready.                                                                                         |
| Hosting later                          | Contabo VPS (Docker: API + PostgreSQL + nightly backups). Domain from GoDaddy, pointed to **Cloudflare**, which provides SSL, speed and attack protection. Website files are served from Cloudflare Pages (free). Receipt images are stored in Cloudflare R2. | Cheap, fast and secure. Switching servers later is just a copy, not a rewrite.                                      |
| Optional free test site before Contabo | Free Neon PostgreSQL + a free Node host (Render/Fly), same Docker image. Only if you want to test on your phone over the internet.                                                                                                                            | Zero code change.                                                                                                   |
| Emails (password reset, notifications) | Resend (free tier: 3,000 emails a month). While in development, emails appear in the console.                                                                                                                                                                 | Reliable delivery once your domain is connected.                                                                    |
| Payment                                | InstaPay and Vodafone Cash, with a mandatory receipt upload. You approve manually. Built so an automatic gateway (Paymob/Kashier) can be added later.                                                                                                         | No public auto-confirm API exists for these two, so approval has to be manual.                                      |
| Case counting                          | Counted **on first export** by default. The admin can switch to "on creation" and set the trial size (default 3) from the dashboard.                                                                                                                          | Fair to users and controllable by you.                                                                              |
| Mobile app                             | Later, wrap the same web app with **Capacitor** into iOS/Android apps: ~95% shared code.                                                                                                                                                                      | Much faster and cheaper than building a second app.                                                                 |

---

## Project review

### The business (as I understand it)

The product is a specialist case-presentation tool:

- The dentist drops in photos, which are auto-sorted: X-ray vs photo, mouth vs face.
- They tick smart suggestions and get a professional deck for study clubs, patients, social media and portfolios.
- Revenue comes from subscriptions after a free trial.
- Growth comes from understanding which specialties and features drive usage.

### Defects found and how we fix them

| #   | Defect                                                                                             | Where                           | Fix                                                                                                                    |
| --- | -------------------------------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1   | Single 2.1 MB file mixing libraries, fonts, images and code                                        | v1 `CaseCapture Premium.html`   | ✅ Being split into modules; assets extracted (done).                                                                  |
| 2   | Nothing is saved: closing the tab loses the case                                                   | v1                              | ✅ On-device database with autosave, history and trash (done, needs finishing).                                        |
| 3   | Full-resolution photos held in memory and embedded as-is, making files huge                        | v1                              | ✅ Background resizing to ≤2560px, thumbnails, and PDF image de-duplication (done).                                    |
| 4   | Learned suggestions shared across specialties (a bug: ortho's "Skeletal" column fed endo's column) | v1 `learned` keys               | ✅ Per-specialty, per-field learning engine (done).                                                                    |
| 5   | No accounts, no payments, no admin                                                                 | v1 + v2                         | This plan: branches 3–5.                                                                                               |
| 6   | v2 plan assumed Cloudflare Workers + Google sign-in                                                | old plan                        | Replaced by our own auth plus a portable Node/PostgreSQL API. The Google Drive part is kept as a backup option.        |
| 7   | v2 data isn't tied to a user                                                                       | `apps/web/src/storage/db.ts`    | One private database per dentist on each device, plus sync fields: event IDs and an outbox.                            |
| 8   | PDF export cannot draw Arabic text (standard PDF fonts)                                            | `features/export/pdf/render.ts` | Short term: a note in the UI telling users to use PPTX/HTML for Arabic. Later: embed an Arabic font with text shaping. |
| 9   | OCR loaded from a public CDN at runtime                                                            | v1                              | Now bundled and loaded on demand. It also needs caching for offline use.                                               |
| 10  | Some text inserted without escaping (category labels via `innerHTML`)                              | v1 `renderPhotos`               | Gone in the React rewrite: React escapes by default.                                                                   |
| 11  | No tests, no CI, no git history                                                                    | whole project                   | Vitest unit tests, Playwright end-to-end tests, and GitHub Actions for type checks, tests and build on every branch.   |
| 12  | v2 work-in-progress not compiled or tested yet                                                     | `apps/web`                      | The first branch finishes it, builds it and tests it in the browser.                                                   |
| 13  | Very new toolchain versions (TypeScript 7, Vite 8)                                                 | `apps/web/package.json`         | Check they compile cleanly. If any plugin breaks, pin to the latest stable combination.                                |

### What "production-level and deployable" requires (checklist)

- **Security:**
  - Argon2id password hashing and rate-limited login and reset.
  - Rotating refresh tokens in httpOnly cookies.
  - Input validation, secure headers, strict CORS and audit logs.
  - Admin two-step login (authenticator app).
  - Uploaded receipts: type and size checked, then stored privately.
- **Data:**
  - Migrations under version control.
  - Foreign keys, unique constraints, check constraints and indexes.
  - Money stored as integer piasters.
  - All times in UTC.
  - Soft delete where history matters.
  - Nightly backups with restore tested.
- **Reliability:** health checks, error tracking (Sentry, free tier), uptime monitor and structured logs.
- **Quality:** unit, API and end-to-end tests; CI on every branch; preview builds.
- **Legal and trust:** Terms and Privacy pages in Arabic and English, and a clear statement that patient data stays on the device, except for the encrypted copy of a case the dentist shares by link (we cannot read it; it is deleted when the link dies or is removed).
- **Operations:** one-command deploy to Contabo, environment secrets kept out of git, and a written runbook for you.

---

## Architecture

```
┌──────────── Dentist's device (works offline) ────────────┐        ┌──────── Our server (later: Contabo) ─────────┐
│ React PWA                                                 │        │ Node API (Hono)          PostgreSQL           │
│  • Private per-user database (IndexedDB):                  │  sync  │  • auth, sessions         users, plans,        │
│    cases, photos, learning, outbox, licence card           │ ─────► │  • plans & subscriptions  subscriptions,       │
│  • Export engines (PPTX / PDF / HTML) run locally          │ ◄───── │  • payment requests       payment_requests,    │
│  • Backup providers: Google Drive (+ more later)           │        │  • usage events & stats   usage_events, ...    │
│  • Licence card = signed plan/limits for offline checks    │        │  • admin API + audit      Receipts → R2        │
└───────────────────────────────────────────────────────────┘        └───────────────────────────────────────────────┘
        Patient data never leaves the device readable (except to the dentist's own Drive, exported files, or an encrypted shared link we cannot read)
```

**Repo layout:**

- `apps/web`: the dentist app plus the admin area at `/admin` (same app, role-protected).
- `apps/api`: the server.
- `packages/shared`:
  - Zod schemas and types.
  - Plan/licence logic.
  - API client.
  - Sync engine core, reused by the future mobile app.
- `legacy/`: the v1 prototype, kept for reference.

---

## Authentication and offline (the flow shown in the interactive diagram above)

1. **Register:** name, phone (normalised to +20…), email, password. Email and phone must be unique.
2. **Log in:** with email _or_ phone, plus password.
3. **Forgot password:** a one-time email link, valid 30 minutes. Using it cancels all existing sessions.
4. **What the server returns on sign-in:**
   - A 15-minute access token.
   - A 30-day rotating refresh token in an httpOnly cookie (on mobile later: the phone's secure storage).
   - A **signed licence card** (Ed25519): plan, limits, cases used, trial remaining, subscription end, and an offline grace until N days.
5. **Offline:**
   - The app runs from its cache and checks the licence card locally.
   - Every action applies instantly to the local database and appends an event (with a unique ID) to the **outbox**.
   - Exports consume the local quota.
6. **Back online:**
   - The token refreshes silently.
   - The outbox is pushed; it is idempotent, so nothing is ever double-counted.
   - A fresh licence card and notifications are pulled.
   - The UI never blocks; a sync indicator shows _Synced / N waiting / Offline_.
7. **Safety:**
   - Offline grace defaults to 14 days, set by the admin.
   - Device clock rollback is detected.
   - The server has the final say on quota.
   - On logout the dentist chooses "keep data on this device" or "erase".
   - Each dentist's data on a shared device is kept separate.
   - An optional app PIN comes later.

---

## Subscriptions (controlled from the admin dashboard)

- **Settings the admin controls:**
  - Trial cases: default 3.
  - Counting rule: on first export, or on creation.
  - Offline grace in days.
  - Payment accounts: InstaPay IPA/link/QR and Vodafone Cash numbers.
  - Instructions in Arabic and English.
- **Plans the admin can create, edit or archive. Each plan has:**
  - Name (Arabic/English) and description.
  - Monthly price and yearly price (EGP).
  - Cases per period, or unlimited.
  - Features:
    - Allowed formats (PPTX/PDF/HTML).
    - Watermark on/off.
    - Google Drive backup.
    - Custom templates.
    - Clinic branding (logo on slides).
    - Maximum devices.
    - Priority support.
  - A "Most popular" badge and display order.
  - My suggestions: yearly discount label, and extra case packs (a one-off purchase of +N cases).
- **Dentist's Subscription page:**
  - Current plan, or trial with cases remaining.
  - Start and end date, days left, cases used out of the limit.
  - Request history with statuses, and receipts.
  - Actions: **Upgrade**, **Renew the same plan**, **Switch monthly/yearly**.
  - A renewal made before the end date is queued to start when the current one ends.
- **Upgrade flow:**
  1. The dentist chooses a plan and a period.
  2. They see the amount, your InstaPay/Vodafone Cash details (copy buttons and QR) and a reference code.
  3. They upload the receipt (**mandatory**) and enter the transaction ID and sender phone, then submit.
  4. The request shows as **Pending**.
  5. **The admin is notified** (in-app badge + email).
  6. The admin approves or rejects with a reason.
  7. **The dentist is notified** (in-app + email) and the new licence card applies on the next sync.
- **Admin request view:** dentist name and phone, current package (or "Free trial, X cases left"), requested package and period, amount, method, receipt image, transaction ID, and time.

---

## Admin / owner dashboard (`/admin`)

1. **Overview:**
   - Users: total, new this week and month, active in the last 7 and 30 days.
   - Trial → paid conversion and revenue this month (approved payments).
   - Pending requests and subscriptions expiring in 7 days.
2. **Marketing insights (anonymous):**
   - Specialties ranked by cases and exports, most and least used.
   - Format popularity and feature usage (OCR, web page, themes, templates).
   - Funnel: registered → first case → first export → paid.
   - Weekly retention, busiest days and hours, device types.
   - Governorate/city distribution, from an optional profile field asked during onboarding.
   - Automated suggestions, for example:
     - "Endodontics users rarely export: improve that template."
     - "40 trial users hit 3/3 cases this week: send an offer."
3. **Users:** searchable and filterable table (plan, status, specialty, last active, cases used).
4. **User detail (full screen):**
   - Profile.
   - Current and past subscriptions.
   - Payment requests and receipts.
   - Quota usage.
   - **Activity timeline:** logins, cases created and exported, requests, plan changes, devices.
   - **Case list:** specialty, case type, created and first-exported dates, formats, photo count. No patient info.
   - Admin actions: approve, extend, change plan, add bonus cases, suspend or reactivate, send a password-reset link, private notes.
5. **Requests queue:** one-tap approve or reject.
6. **Plans and settings.**
7. **Admin audit log:** who changed what, and when.

## Database (PostgreSQL) — main tables

| Group                   | Tables                                                                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Accounts and security   | `users`, `sessions` (refresh tokens, hashed), `password_resets`, `devices`, `admin_totp`                                           |
| Plans and billing       | `plans`, `subscriptions`, `payment_requests`, `payment_receipts`                                                                   |
| Quota and usage         | `quota_ledger` (one row per counted case, unique per event ID), `case_fingerprints`, `usage_events` (append-only, unique event ID) |
| Notifications and admin | `notifications`, `app_settings`, `admin_notes`, `admin_audit_log`                                                                  |

Rules applied throughout:

- UUID keys.
- Foreign keys with explicit on-delete behaviour.
- Unique constraints on email and phone.
- Check constraints on statuses and money ≥ 0.
- Indexes on every lookup path.
- `created_at`/`updated_at` in UTC.
- Money in piasters.

---

## Mobile-app readiness (applied from now on)

- Business logic stays out of the screens: the shared package holds the domain, API client and sync engine.
- Every browser-only feature goes behind a small adapter, so Capacitor can swap in the native version later:
  - Files and saving, sharing, camera, secure token storage.
  - Push notifications, and background sync.
- The UI is touch-first: 44px touch targets and bottom navigation on phones, with safe-area support.
- The API is versioned (`/v1`) and token-based, not tied to one browser.

---

## Delivery roadmap (one branch each; merged only after your test)

| #   | Branch                    | Delivers                                                                                                                                                                                                                                                      |
| --- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | `main` (first commit)     | Import the v1 prototype and `.gitignore` as the baseline.                                                                                                                                                                                                     |
| 1   | `chore/project-setup`     | `CLAUDE.md` rules, ui-ux-pro-max skill, linting/formatting, GitHub Actions CI (type check, test, build).                                                                                                                                                      |
| 2   | `feat/web-app-foundation` | Finish the offline app. Commits the current work in progress as its first commit, then adds:<br>• editor steps, export screen, settings<br>• learning UI, backup/restore file<br>• build + browser test (phone, tablet, desktop; English/Arabic; light/dark). |
| 3   | `feat/api-auth`           | API skeleton, database schema v1, register/login/forgot/reset, sessions, licence card, web auth screens, per-user device database.                                                                                                                            |
| 4   | `feat/offline-sync`       | Outbox, usage events, case fingerprints, sync indicator, idempotency, reconnect logic.                                                                                                                                                                        |
| 5   | `feat/subscriptions`      | Plans, quota ledger, Subscription page, upgrade request with receipt upload, notifications (in-app + email).                                                                                                                                                  |
| 6   | `feat/admin-dashboard`    | Overview, insights, users, full-screen user detail, requests queue, plans editor, settings, audit log, admin 2-step login.                                                                                                                                    |
| 7   | `feat/backup-providers`   | Google Drive backup through a provider interface, so more providers can be added later.                                                                                                                                                                       |
| 8   | `feat/specialist-tools`   | Clinical widgets (tooth chart, ceph, perio, implant…), template editor, photo editor, live slide preview.                                                                                                                                                     |
| 9   | `chore/deployment`        | Dockerfiles, Contabo setup script, GitHub Actions deploy, Cloudflare + GoDaddy DNS guide, backups, monitoring. Only when you buy the server.                                                                                                                  |
| 10  | `feat/mobile-shell`       | Capacitor iOS/Android wrapper (later).                                                                                                                                                                                                                        |

## Verification (every branch)

- **Automated:** unit tests (licence/quota rules, sync idempotency, auth flows, plan maths), API tests against an embedded PostgreSQL, and Playwright end-to-end tests. Examples:
  - register → create case → go offline → export is blocked with a Retry (a new case needs the internet to be authorised) → come back online → export charges exactly once
  - upgrade request → admin approves → the dentist's licence updates
- **Visual:** I check every screen in the built-in browser at phone, tablet and desktop sizes, in both languages and both themes, then report findings with screenshots.
- **You:** I give you a short manual test checklist per branch in plain words. You test, then tell me to merge.
