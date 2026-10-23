# Quota, subscription & payment rules

> **Last updated:** 2026-10-22
> **Scope:** Rules governing plans, subscriptions, case counting, wallet/credits and payment requests
> **Mode:** code-only
> **Status:** code-derived, not validated by a person — see ../../_discovery/assumptions-register.md

## Rules

- **Money is integer piasters** — All prices and balances are stored and computed as whole piasters. — source: `apps/api/src/db/schema.ts:48-51`
- **Prices computed server-side** — The client never sets the amount; preview and submit recompute from `plans`/`packs`/credits settings. — source: `apps/api/src/routes/billing.ts:94`, `apps/api/src/services/billing.ts`
- **Trial default** — Fresh migrated+seeded DB: 1 case (`trial_cases` set to 1 by migration 0008, which overrides the seed's 2). Code fallback if no row exists: 2 cases. Overridable per user via `trialLimitOverride`. — source: `apps/api/src/db/seed.ts:7`, `apps/api/drizzle/0008_invite_on_first_export.sql:13-16`, `apps/api/src/services/settings.ts:17-18`, `apps/api/src/services/entitlement.ts:23-33`
- **Case counting rule** — `export` (default) or `create`. When `create`, a `case_created` event charges immediately if allowance exists. — source: `packages/shared/src/licence.ts:39`, `apps/api/src/services/syncIngest.ts:100-105`
- **Offline grace days** — Default 14 days. — source: `apps/api/src/db/seed.ts:9`, `apps/api/src/services/settings.ts:19`
- **Charge priority** — For each new cycle: trial → plan allowance → bonus credits → wallet (only if balance covers price) → overage. — source: `apps/api/src/services/quota.ts:48-66`, `packages/shared/src/wallet.ts:205-238`
- **Device/server mirror** — Server `chooseCharge`/`chargeChoiceSql` and device `nextChargeSource` follow the same charge order. `canCountCase` in `licence.ts` is a simpler create-gate check that does not consider wallet. — source: `apps/api/src/services/quota.ts:48-125`, `packages/shared/src/wallet.ts:198-238`, `packages/shared/src/licence.ts:104-115`
- **One charge per case cycle** — `quota_ledger` unique index on `(userId, caseUuid, cycle)` prevents double counting. — source: `apps/api/src/db/schema.ts:224`
- **Free re-export window** — Re-exports inside `credits.freeWindowDays` after the latest charge are free; after that a new cycle starts. — source: `apps/api/src/services/quota.ts:153-164`, `apps/api/src/services/onlineCharge.ts:71-77`
- **Wallet cannot go negative** — Charges are refused unless balance covers the price; manual adjustments are clamped. — source: `apps/api/src/services/quota.ts:64-65`, `apps/api/src/services/wallet.ts:130-137`
- **Subscription statuses settled lazily** — No background job; `active`/`scheduled`/`expired` are resolved on read. — source: `apps/api/src/services/subscriptions.ts:34-45`
- **Upgrade vs renewal** — Upgrade cancels current subscription and starts now; renewal queues behind current/queued subscriptions. — source: `apps/api/src/services/billing.ts:540-543`, `apps/api/src/services/billing.ts:588-616`
- **Payment request idempotency** — Same `(userId, clientRequestId)` returns the existing request on retry. — source: `apps/api/src/db/schema.ts:369`
- **Receipt mandatory** — Every payment request must include a receipt image (≤8 MB, validated by bytes). — source: `packages/shared/src/billing.ts:33-35`, `apps/api/src/routes/billing.ts:110-118`
- **Pack credits never expire** — Bonus credits from packs are consumed after plan allowance and do not expire. — source: `apps/api/src/db/schema.ts:233`, `apps/api/src/services/billing.ts:576`

## Where they're enforced

- Device-side licence/quota: `packages/shared/src/licence.ts` (create gate), `packages/shared/src/wallet.ts` (export charge source).
- Server-side quota: `apps/api/src/services/quota.ts`, `apps/api/src/services/onlineCharge.ts`.
- Billing lifecycle: `apps/api/src/services/billing.ts`, `apps/api/src/services/subscriptions.ts`.
- Payment requests: `apps/api/src/routes/billing.ts`.
