# Admin console rules

> **Last updated:** 2026-10-22
> **Scope:** Rules governing owner/staff console actions
> **Mode:** code-only
> **Status:** code-derived, not validated by a person — see ../../_discovery/assumptions-register.md

## Rules

- **Owner has all permissions** — Owner role bypasses permission checks and cannot be locked out by permission edits. — source: `apps/api/src/services/permissions.ts:15`
- **Staff permissions re-read every request** — No stale authorization window; role/status changes take effect immediately. — source: `apps/api/src/lib/authMiddleware.ts:69`
- **Last active owner cannot be suspended or deleted** — Prevents account lockout. — source: `apps/api/src/services/adminUserActions.ts:85`, `apps/api/src/services/adminUserActions.ts:327`
- **Suspend signs out all devices** — Suspension revokes every session for that user. — source: `apps/api/src/services/adminUserActions.ts:86-92`
- **Staff-targeted actions require owner** — Suspending/signing-out/resetting/deleting a staff member is owner-only. — source: `apps/api/src/services/adminUserActions.ts:25-27`, `apps/api/src/services/adminUserActions.ts:115`
- **Plan code is immutable** — Code cannot be changed after creation. — source: `apps/api/src/services/adminCatalog.ts:120-149`
- **Removed plan/pack code cannot be reused** — Soft delete keeps history and blocks reuse. — source: `apps/api/src/db/schema.ts:272`, `apps/api/src/db/schema.ts:297`
- **Plan removal blocked by pending requests** — Cannot remove a plan/pack while pending payment requests reference it. — source: `apps/api/src/services/adminCatalog.ts:235-267`
- **Settings are atomic batches** — Writes include before/after audit snapshots and use guard-row concurrency control. — source: `apps/api/src/services/adminSettings.ts:13-37`, `apps/api/src/services/consoleSettings.ts:165-173`
- **Legal version auto-increments** — Changing terms/privacy text bumps the version. — source: `apps/api/src/services/consoleSettings.ts:235-242`
- **Audit log written in same batch** — Every staff mutation records actor, target, before/after and metadata atomically. — source: `apps/api/src/services/audit.ts:34-58`

## Where they're enforced

- Permissions: `apps/api/src/services/permissions.ts`, `packages/shared/src/admin.ts`.
- User actions: `apps/api/src/services/adminUserActions.ts`.
- Catalog: `apps/api/src/services/adminCatalog.ts`.
- Settings: `apps/api/src/services/adminSettings.ts`, `apps/api/src/services/consoleSettings.ts`.
- Audit: `apps/api/src/services/audit.ts`.
