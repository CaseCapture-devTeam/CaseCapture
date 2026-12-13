# Current Architecture

> **Last updated:** 2026-10-22
> **Scope:** As-is architecture of CaseCapture
> **Mode:** code-only
> **Status:** code-derived, not validated by a person — see ../_discovery/assumptions-register.md

## Overview

CaseCapture is a monorepo with an offline-first React PWA on the dentist's device and a Hono API that runs on Node locally and on Cloudflare Workers in production. Patient data lives in browser IndexedDB; the server only sees accounts, billing and anonymous usage events.

## Context diagram

```mermaid
graph LR
  dentist[Dentist / browser PWA] --> worker[CaseCapture API Worker]
  staff[Owner / staff] --> worker
  worker --> d1[(Cloudflare D1 / SQLite)]
  worker --> kv[Cloudflare KV / files]
  worker --> resend[Resend email]
```

## Components

| Component | Area | Responsibility | Key tech |
|---|---|---|---|
| apps/web | cases-export | React PWA: case editor, photo pipeline, export engines, settings | React 18, Vite, Dexie, Zustand, Tailwind v4 |
| apps/api | identity-auth, billing-subscriptions, sync-usage, admin-console | HTTP API, auth, billing, sync ingest, admin routes | Hono, Drizzle ORM, Zod |
| packages/shared | cross-cutting | Zod schemas, types, licence/quota math, sync core | Zod, jose |
| legacy/ | — | v1 single-file prototype (reference only) | — |

## Data & persistence

- **Device:** per-user IndexedDB (`casecapture_<userId>`) holds cases, photos, snapshots, learned corrections, outbox and pending requests. A device-wide meta DB holds accounts and the licence JWT.
- **Server dev:** SQLite file via `@libsql/client` (`./.data/dev.db`), migrations and seeds auto-run.
- **Server prod:** Cloudflare D1 (`casecapture-db`), 10 SQL migrations applied manually.
- **Files:** receipt and QR bytes in Cloudflare KV (prod) or local folder (dev).

## Entry points & runtime

| Runtime | Entry | Notes |
|---|---|---|
| Local dev | `apps/api/src/server.ts` | dotenv, libsql, auto migrations/seeds, Resend or console mailer |
| Production | `apps/api/src/worker.ts` | Argon2 WASM init, app cached per isolate, `/v1/*` and `/health` to API, rest to ASSETS SPA |
| Web dev/build | `apps/web/src/main.tsx` | Vite PWA with service worker precaching |

## Cross-cutting concerns

- **Auth:** access token 15 min (user) / 10 min (staff) in memory; rotating refresh cookie `cc_refresh` httpOnly `Path=/v1/auth`. Staff require TOTP; `DEV_SKIP_STAFF_MFA` skips it in preview.
- **Config/secrets:** validated in `config.ts`; production secrets set via `wrangler secret put`. Web build needs `VITE_LICENCE_PUBLIC_JWK`.
- **Audit:** every staff mutation writes an `admin_audit_log` row in the same atomic batch.
- **Error handling:** central `onError` maps `ApiError`; unexpected errors return generic 500.

## Notable constraints & risks

- **Mirrored quota logic:** device (`packages/shared/src/licence.ts`) and server (`apps/api/src/services/quota.ts`) must stay aligned; any divergence breaks offline/online agreement.
- **D1 limits:** no interactive transactions; multi-step writes use `db.batch` + atomic guard. Free plan 50 D1 calls/request; paid plan 1000. A per-invocation budget (default 45 free / 1000 paid) is observed or enforced through `D1_BUDGET_MODE`. Sync batch capped at 50 events.
- **Background work:** scheduled maintenance runs through Cloudflare Queues when `MAINTENANCE_DELIVERY=queue`; otherwise it runs inline in the Worker. Queue consumers and DLQ recovery are part of the deployment.
- **Rate limiting:** short 60-second limits may use Cloudflare's managed binding (per location); longer windows use a `RateLimitWindow` Durable Object for global consistency. In-memory limiting remains the Node/test fallback. Rate limiting is a throttle, not the sole security boundary.
- **Prod not deployed:** only the preview Worker/D1/KV is live. Production GitHub Actions pipelines exist but are not used yet; prod Worker/D1 has not been created.
