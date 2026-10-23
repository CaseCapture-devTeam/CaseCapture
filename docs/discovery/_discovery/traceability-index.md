# Traceability Index

> **Last updated:** 2026-10-22
> **Purpose:** Maps each substantive claim in the docs to its evidence. Keeps citations out of
> the onboarding prose while preserving the audit trail. NOT an onboarding doc, but committed, so
> anyone with a clone can check where a claim came from.

| Claim ID | Claim (short) | Evidence (path:line / symbol / stakeholder) | Confidence | Used in doc |
|---|---|---|---|---|
| C-1 | CaseCapture converts dental case photos + notes into PPTX/PDF/HTML | CLAUDE.md:3 | H | README.md |
| C-2 | Patient data stays on dentist's device | CLAUDE.md:23-24 | H | README.md, domain/domain-model.md, areas/cases-export/rules-export.md |
| C-3 | Monorepo: apps/web, apps/api, packages/shared | CLAUDE.md:29-32, package.json:5-8 | H | tech/current-architecture.md |
| C-4 | Production runtime is Cloudflare Workers + D1; dev is Node + libsql | docs/DEPLOY-CLOUDFLARE.md:5-6, apps/api/package.json:22-39 | H | tech/current-architecture.md, tech/integrations.md |
| C-5 | Original plan targeted PostgreSQL/Node VPS | docs/PLAN.md:55 | H | business/business-requirements.md |
| C-6 | 7 sync event types only | packages/shared/src/events.ts:19-27 | H | areas/sync-usage/rules-sync.md |
| C-7 | No free text in sync events | packages/shared/src/events.ts:7-8 | H | areas/sync-usage/rules-sync.md |
| C-8 | Sync batch cap 50 events | packages/shared/src/events.ts:90 | H | areas/sync-usage/rules-sync.md |
| C-9 | Quota charge priority: trial → plan → bonus → wallet → overage | apps/api/src/services/quota.ts:48-66 | H | areas/billing-subscriptions/rules-quota.md |
| C-10 | One charge per case cycle | apps/api/src/db/schema.ts:224 | H | areas/billing-subscriptions/rules-quota.md |
| C-11 | Free re-export window before new cycle | apps/api/src/services/quota.ts:153-164 | H | areas/billing-subscriptions/rules-quota.md |
| C-12 | Subscription upgrade cancels current; renewal queues | apps/api/src/services/billing.ts:540-543, 588-616 | H | areas/billing-subscriptions/rules-quota.md |
| C-13 | Payment request idempotent by clientRequestId | apps/api/src/db/schema.ts:369 | H | areas/billing-subscriptions/rules-quota.md |
| C-14 | Receipt mandatory, max 8 MB | packages/shared/src/billing.ts:33-35, apps/api/src/routes/billing.ts:110-118 | H | areas/billing-subscriptions/rules-quota.md |
| C-15 | Staff require TOTP; preview can skip | apps/api/src/lib/authMiddleware.ts:58, apps/api/src/config.ts | H | areas/identity-auth/rules-auth.md |
| C-16 | Refresh rotation with grace window; reuse revokes family | apps/api/src/services/sessions.ts:78 | H | areas/identity-auth/rules-auth.md |
| C-17 | Password reset revokes all sessions | apps/api/src/routes/auth.ts:309 | H | areas/identity-auth/rules-auth.md |
| C-18 | Owner has all permissions and cannot be locked out | apps/api/src/services/permissions.ts:15 | H | areas/admin-console/rules-admin.md |
| C-19 | Last active owner cannot be suspended/deleted | apps/api/src/services/adminUserActions.ts:85, 327 | H | areas/admin-console/rules-admin.md |
| C-20 | Audit log written in same atomic batch | apps/api/src/services/audit.ts:34-58 | H | areas/admin-console/rules-admin.md |
| C-21 | Per-user IndexedDB | apps/web/src/storage/db.ts:137, 152-160 | H | areas/cases-export/rules-export.md |
| C-22 | Snapshot limit 20; trash purge 30 days | apps/web/src/features/cases/repo.ts:166-169, 173-178 | H | areas/cases-export/rules-export.md |
| C-23 | Export engines lazy-loaded | apps/web/src/features/export/generate.ts:46,59,64 | H | areas/cases-export/rules-export.md |
| C-24 | Only preview Worker is live; prod is config-only | docs/DEPLOY-CLOUDFLARE.md:11, apps/api/wrangler.jsonc | H | README.md |
| C-25 | D1 50 calls/request limit on free plan | docs/DEPLOY-CLOUDFLARE.md:97-98 | H | tech/current-architecture.md |
| C-26 | Fresh DB default trial size = 1 (seed 2, migration 0008 sets 1) | apps/api/src/db/seed.ts:7, apps/api/drizzle/0008_invite_on_first_export.sql:13-16 | H | areas/billing-subscriptions/rules-quota.md |
| C-27 | Default offline grace days = 14 | apps/api/src/db/seed.ts:9, apps/api/src/services/settings.ts:19 | H | areas/billing-subscriptions/rules-quota.md |
| C-28 | Device/server quota mirror via `nextChargeSource`/`chooseCharge` | packages/shared/src/wallet.ts:205-238, apps/api/src/services/quota.ts:48-125 | H | areas/billing-subscriptions/rules-quota.md |
| C-29 | Staff roles and default permission matrix | packages/shared/src/admin.ts:16-66 | H | areas/identity-auth/rules-auth.md |

## Resolved

| Claim ID | Claim (short) | Resolution | Date |
|---|---|---|---|
| — | — | — | — |
