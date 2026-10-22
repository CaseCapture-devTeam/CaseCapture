# Sync & usage rules

> **Last updated:** 2026-10-22
> **Scope:** Rules governing device-to-server event sync and anonymous usage collection
> **Mode:** code-only
> **Status:** code-derived, not validated by a person — see ../../_discovery/assumptions-register.md

## Rules

- **Seven event types only** — `app_opened`, `case_created`, `case_exported`, `case_counted`, `case_deleted`, `case_status_changed`, `feature_used`. Unknown types are rejected. — source: `packages/shared/src/events.ts:19-27`
- **No free text in events** — All objects are strict; `patientName` or any extra key causes a 422. — source: `packages/shared/src/events.ts:7-8`
- **Specialty identifier constrained** — Must match `^[a-z][a-z0-9_~-]{1,40}$`. — source: `packages/shared/src/events.ts:11`
- **Event timestamp bounded** — `at` must be between 2000-01-01 and 2100-01-01 UTC ms. — source: `packages/shared/src/events.ts:71`
- **Batch size cap** — At most 50 events per sync request. — source: `packages/shared/src/events.ts:90`
- **Idempotency** — Server accepts an event only once per `(userId, eventId)`. — source: `apps/api/src/services/syncIngest.ts:66-79`
- **Device clock clamped** — Future event timestamps are capped to server `now`; rollback detection is limited to the offline grace window. — source: `apps/api/src/services/syncIngest.ts:97`
- **Case charge on sync** — `case_created` charges when `countRule === 'create'`; `case_exported` triggers free-window expiry checks. — source: `apps/api/src/services/syncIngest.ts:100-115`
- **Outbox retry** — Engine retries with exponential jitter backoff from 1 s to 5 min; poison events are dropped only on server 422 `invalid_event`. — source: `packages/shared/src/sync.ts:14-15`, `packages/shared/src/sync.ts:78-81`
- **Notifications limited** — Sync response includes up to 20 unread notifications. — source: `apps/api/src/routes/sync.ts:16`

## Where they're enforced

- Event schemas: `packages/shared/src/events.ts`.
- Shared engine: `packages/shared/src/sync.ts`.
- Device outbox: `apps/web/src/features/sync/events.ts`, `apps/web/src/features/sync/outbox.ts`, `apps/web/src/features/sync/engine.ts`.
- Server ingest: `apps/api/src/services/syncIngest.ts`, `apps/api/src/routes/sync.ts`.
