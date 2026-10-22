# Integrations & Dependencies

> **Last updated:** 2026-10-22
> **Scope:** External systems and dependencies of CaseCapture
> **Mode:** code-only
> **Status:** code-derived, not validated by a person — see ../_discovery/assumptions-register.md

## External systems

| System | Purpose | Direction | Protocol / mechanism | Notes |
|---|---|---|---|---|
| Cloudflare Workers | Host the API and serve SPA assets | both | Workers runtime, ASSETS binding | One Worker; preview env live. Prod pipelines configured but unused. |
| Cloudflare D1 | Server database (SQLite) | outbound | D1 binding `DB` | Manual migrations; 50 calls/request on free plan. |
| Cloudflare KV | File storage for receipts and QR images | outbound | KV binding `FILES` | Replaces originally planned R2. |
| Cloudflare Pages | Front-door website (documented) | outbound | Pages + service binding | GitHub Actions pipelines configured for Pages but not used; Worker ASSETS is the active path. |
| Resend | Transactional email (reset, verification, notifications) | outbound | HTTPS API | Falls back to console logging when key absent. |
| Google Drive | Optional dentist backup destination | outbound | OAuth / file picker | User-driven `.ccbackup` zip upload. |

## Key dependencies

| Dependency | Why it matters |
|---|---|
| Drizzle ORM + drizzle-kit | Schema-first SQLite; same migrations run on libsql and D1. |
| argon2-wasm-edge | Password hashing on both Node and Workers runtimes. |
| jose | JWT access tokens and signed licence cards. |
| Dexie | Browser IndexedDB wrapper; the device's real database. |
| pptxgenjs / pdf-lib / jszip / tesseract.js | Heavy export engines, lazy-loaded. |
| Zod | Shared runtime validation across API and web. |

## Data feeds

- **Sync events:** dentist devices push anonymous events to `POST /v1/sync` in batches up to 50.
- **Content publishing:** owner console publishes JSON content catalog; devices pull when `contentVersion` changes.
- **Backup/restore:** user-initiated `.ccbackup` zip to/from dentist's own storage.

## Failure & coupling notes

- If Resend is down, emails are lost in dev (console) or fail in prod; password resets depend on it.
- If D1 is unavailable, login/sync fail; offline app continues until grace expires.
- KV loss would lose receipt/QR images; metadata remains in D1.
- Cloudflare Workers isolate restarts reset in-memory rate limiters.
