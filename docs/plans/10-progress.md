# Branch 3 `feat/simple-plans` - progress

Plan: C:\Users\user\.claude\plans\1-you-have-a-pure-hollerith.md (Branch 3). Update the checkboxes as work lands.

## Server + shared
- [x] Shared: credits defaults (1000 / no tiers / min 5000), `topupAmounts` (validated), `engagement` group + `levelFor`, `LevelInfo`, optional `priceYearly`
- [x] Yearly optional: DB keeps NOT NULL with 0 = none (no risky D1 table rebuild); API/DTO show null; `offersBilling`/`yearlyOf`/`storedYearly` in `lib/billingMath.ts`; preview rejects yearly (422 `yearly_not_offered`)
- [x] Migration `0006_level_gifts` (notification type `level_reached`, unique index for level gifts)
- [x] Levels: gift + notice written inside `chargeCaseStmts` (same guarded batch); `GET /v1/wallet` and licence carry `level`
- [x] Engagement settings group (GET/PUT audited via the generic settings route) + public subset in `/v1/app-config`
- [x] Dev seed: one plan `monthly`, no packs
- [x] `scripts/simplifyCatalog.ts` (+ `services/simplifyCatalog.ts`) + `catalog:simplify` (local + `--remote <out.sql>`) + docs/DEPLOY-CLOUDFLARE.md
- [x] API + shared tests fixed/added (`routes/simplePlans.test.ts`; old tests use `test/legacyCatalog.ts` via `createTestContext()`, `{ simpleCatalogue: true }` = real new seed)

## Web  -- ALL DONE
- [x] `recommendTrack` + `casesInLast30Days` (features/subscription/recommend.ts, tested)
- [x] Plans page: StatusHero, "Choose what suits you" (BestForYou, two TrackCards, comparison table), "More plans" (only when extra plans/packs exist; yearly toggle only when a plan has a yearly price), requests, collapsed History
- [x] Recharge dialog: chips from `topupAmounts` ("EGP 100 = 10 cases"), bonus badge only when tiers exist
- [x] Console Plans & packs: Monthly / Credits / Engagement tabs; yearly switch; packs under Advanced; amounts chips editor; bonus tiers under Advanced; levels editor
- [x] Celebrations (canvas-confetti in its own lazy chunk, reduced-motion + owner switch), level badge/progress in the hero, `level_reached` notice
- [x] EN/AR strings (namespaces `tracks`, `engage`, console additions), render test of the two cards
- [x] Verify: npm test (api 408, shared 135, web 631), typecheck, eslint 0 errors, one vite build (confetti chunk 10 kB)

## Not done / notes
- Not checked in a browser (none requested).
- Apply D1 migration `0006_level_gifts` (preview/prod) BEFORE deploying; then run `catalog:simplify` (see docs/DEPLOY-CLOUDFLARE.md).
- Level gifts also pay existing dentists who already passed a level the next time they are charged.
