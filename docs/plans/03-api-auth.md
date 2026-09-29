# Branch plan: `feat/api-auth` — accounts, sign-in and offline sign-in

> The full master plan stays in the repo at `docs/PLAN.md`. This file is only the plan for this branch (step 3 of the roadmap).

## Context

The offline app works, but anyone can use it without an account, and there's nothing to attach subscriptions or the admin dashboard to. This branch adds:
- Dentist accounts: register, log in, forgot password.
- Our own server (API) and database.
- The **signed licence card** that lets the app keep working offline after a dentist has signed in once. This is the flow shown in the step-by-step diagram earlier.

Branch 4 (auto-sync) and branch 5 (plans and payments) build on this.

**Where it starts:** it branches from `feat/branded-exports`, the latest stacked branch, so it contains everything built so far.

## Decisions in plain words

| Topic | Decision | Why |
|---|---|---|
| Register | Name, phone, email, password (at least 8 characters, not only numbers). Egyptian mobiles are auto-formatted (`01…` → `+201…`); international numbers are accepted in `+` format. | What you asked for; clean phone numbers let you contact dentists later. |
| Log in | Email **or** phone, plus password. The error message is the same whichever part is wrong. | Stops attackers from finding out which emails are registered. |
| Forgot password | An email link, valid 30 minutes and usable once. Using it signs the account out everywhere. The screen always says "if this email exists, we sent a link". | Standard and safe. |
| Email verification | A verification email is sent, but it **doesn't block** using the app. A reminder banner shows until it's verified. | Dentists can start immediately; the reminder keeps the list of emails that actually work reliable. |
| Staying signed in | A 15-minute pass plus a 30-day "stay signed in" key. The key is replaced on every use; if an old one is reused, that login is shut down. | The industry-standard safe setup. |
| Offline | The **signed licence card** is kept on the device and checked locally. It works up to 14 days offline (adjustable later from the admin dashboard). Setting the device clock back is detected. | Works in clinics without internet, but can't be cheated forever. |
| Cases already on this device | The first dentist who signs in on a device automatically takes over the cases created before accounts existed. After that, each dentist on the device has a separate private space. | Nothing you've created so far is lost. |
| Log out | The dentist chooses "Keep my data on this device" or "Erase it". | Covers shared clinic computers. |
| Admin account | The email set as `ADMIN_EMAIL` in the server settings becomes the owner/admin when it registers. | The admin screens come in branch 6; the role exists from now. |
| Emails in development | Printed in the server console. Real emails go out through Resend once your domain exists. | Free, and no setup needed now. |

## What gets built

**1. `packages/shared`** (used by both the app and the server)
- Zod input rules: register, login, forgot, reset.
- User and licence data types.
- `normalizePhone()` for phone formatting.
- Licence card verification with Ed25519 public-key signatures via `jose` (the private key never leaves the server).

**2. `apps/api`** (Node 22 + Hono)
- **Database:**
  - Drizzle ORM migrations.
  - **PGlite** during development and tests: a real PostgreSQL that runs inside Node, so nothing to install. `pg` in production, chosen by `DATABASE_URL`.
- **Tables:**
  - `users`: id (UUID), name, email (unique, case-insensitive), phone (unique), password_hash, role (user/admin), status (active/suspended), email_verified_at, last_login_at, created_at/updated_at.
  - `sessions`: hashed refresh key, family ID, device label, user agent, expiry and revocation fields. Deleted with the user.
  - `password_resets` and `email_verifications`: hashed one-time tokens with expiry and a used-at time.
  - `app_settings`: key/value, seeded with `trial_cases=3`, `count_rule=export`, `offline_grace_days=14`.
- **Endpoints under `/v1`:**
  - `auth/register`, `auth/login`, `auth/refresh`, `auth/logout`, `auth/forgot`, `auth/reset`, `auth/verify-email`.
  - `me` and `licence`.
- **Security:**
  - Passwords hashed with Argon2id (`@node-rs/argon2`).
  - Access pass signed with `jose`.
  - The refresh key lives in an httpOnly, Secure, SameSite=Lax cookie scoped to `/v1/auth`.
  - Secure headers and a strict CORS allowlist.
  - Rate limits on login, forgot and register.
  - Every request body validated with Zod.
- **Mailer:** one interface with two versions: console output (development) and Resend (production).
- **Scripts:** `npm run dev:api`, `db:migrate`, `db:generate`, and `keys:generate` (creates the licence signing keys into `.dev.vars`/`.env`, never committed).

**3. `apps/web` — the sign-in experience**
- **Screens (English/Arabic, phone to desktop, with the brand logo):**
  - Welcome / Log in: email-or-phone field, show-password toggle.
  - Register: live checks with clear errors next to each field.
  - Forgot password and Reset password.
- **Sign-in gate:** with no account on the device, the app shows Welcome. With a remembered account plus a valid licence it opens straight away, **even offline**. When the grace period runs out, a friendly "connect to continue" screen appears; cases stay viewable.
- **Session store:**
  - The access pass is kept in memory only.
  - It refreshes silently when a request is refused, on app start and when the internet comes back.
  - The last server time is stored to catch clocks that were set back.
- **Private space per dentist:** one on-device database per user (`casecapture_<userId>`). The pre-accounts data is taken over automatically on the first sign-in.
- **Account area in Settings:**
  - Name, phone and email.
  - Email-verified status with a "resend" button.
  - A **Log out** dialog (keep or erase this device's data).
- **Offline badge:** a small indicator in the top bar.
- **Dev proxy:** Vite forwards `/api` to the local API, so the app and server share one address and the cookies work.

**4. Root:** `npm run dev` starts the app and the server together.

## How the work is split (your Opus → Sonnet rule)

1. **Sonnet agent A:** `packages/shared` and `apps/api`, with API tests. Opus reviews the security details (hashing, key rotation, reused-key detection, no account enumeration).
2. **Sonnet agent B:** the web sign-in experience, built against agent A's finished interface. Opus reviews it and tests it in the browser.

**Note on your usage limit:** with the ~18% left before your 90% cap, part 1 will probably fit today and part 2 next session. I'll commit part 1 on the branch before stopping.

## Verification

- **Server tests** (Vitest + in-memory PGlite):
  - register → log in with email and with phone
  - wrong password gets the same generic error
  - duplicate email or phone is rejected
  - refresh replaces the key; reusing an old key shuts down the whole login family
  - forgot/reset works and signs out all sessions
  - the licence card verifies with the public key and fails when altered
- **App tests:** phone formatting, and the offline licence checks (valid, expired grace, clock set back).
- **In the browser:**
  1. Register and see the dashboard.
  2. Reload: still signed in.
  3. Stop the server: the app still works offline and the badge shows it.
  4. Log out: keep and erase both work.
  5. Forgot password: the link appears in the server console, resetting works, and old logins are signed out.
  6. Check it all in Arabic, dark mode and on a phone.
- **Your checklist:** a plain-language list for you, as with every branch.
