# Authentication & session rules

> **Last updated:** 2026-10-22
> **Scope:** Rules governing identity, registration, login, sessions and staff MFA
> **Mode:** code-only
> **Status:** code-derived, not validated by a person — see ../../_discovery/assumptions-register.md

## Rules

- **Registration gate** — Anyone can register only if sign-ups are open in console settings, or if their email matches `ADMIN_EMAIL`. — source: `apps/api/src/routes/auth.ts:96-99`
- **Unique identity** — Email and phone must be unique; email is normalized to lowercase. — source: `apps/api/src/db/schema.ts:63-67`, `packages/shared/src/auth.ts:14`
- **Password policy** — 8–128 characters; cannot be digits-only. — source: `packages/shared/src/auth.ts:19`
- **Phone normalization** — Phones are normalized before uniqueness check. — source: `packages/shared/src/auth.ts:10`
- **Rate limits** — Login 10/15 min per IP+identifier; register 5/hour per IP; forgot password 5/hour per IP; MFA verify 10/15 min per user. — source: `apps/api/src/routes/auth.ts:32-38`
- **Session lifetime** — Persistent sessions last 30 days; non-persistent or staff sessions last 12 hours. — source: `apps/api/src/services/sessions.ts:14-28`
- **Refresh rotation** — Each refresh mints a new session; a 60-second grace window allows replay. Reusing a revoked token outside grace revokes the whole family. — source: `apps/api/src/services/sessions.ts:78`
- **Password reset invalidates sessions** — Resetting a password revokes all active sessions for that user. — source: `apps/api/src/routes/auth.ts:309`
- **Staff MFA required** — Staff must enable TOTP to log in; preview environment can skip it via `DEV_SKIP_STAFF_MFA`. — source: `apps/api/src/lib/authMiddleware.ts:58`, `apps/api/src/config.ts`
- **TOTP replay protection** — The same 30-second TOTP code cannot be used twice. — source: `apps/api/src/services/staffMfa.ts:89`
- **Permissions re-read every request** — `requirePermission` checks current role/status/MFA/permissions from the DB on every call. — source: `apps/api/src/lib/authMiddleware.ts:69`
- **Roles** — `user` (dentist), `owner`, `manager`, `payments`, `support`, `content`, `marketing`, `viewer`. — source: `packages/shared/src/admin.ts:16-19`
- **Owner-only permissions** — `team.manage` and `users.delete` cannot be assigned to non-owner roles. — source: `packages/shared/src/admin.ts:53`
- **Default role permissions**
  - `owner`: all 19 permissions.
  - `manager`: all permissions except `team.manage` and `users.delete`.
  - `payments`: `overview.view`, `requests.view`, `requests.decide`, `subscriptions.view`, `users.view`, `users.grant_plan`.
  - `support`: `overview.view`, `users.view`, `users.edit`, `requests.view`, `support.reply`.
  - `content`: `content.edit`, `overview.view`.
  - `marketing`: `insights.view`, `messaging.send`, `users.view`, `overview.view`.
  - `viewer`: all `.view` permissions. — source: `packages/shared/src/admin.ts:58-66`

## Where they're enforced

- Validation: `packages/shared/src/auth.ts` (shared), `apps/api/src/lib/validate.ts`.
- Auth flows: `apps/api/src/routes/auth.ts`.
- Sessions: `apps/api/src/services/sessions.ts`.
- Staff MFA: `apps/api/src/services/staffMfa.ts`.
- Middleware: `apps/api/src/lib/authMiddleware.ts`.
