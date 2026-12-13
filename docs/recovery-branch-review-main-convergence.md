Review the complete `chore/main-convergence` change against `main`. Review only; do not edit files, commit, merge, deploy, or reset branches.

Start by reading `AGENTS.md` and `docs/discovery/README.md`. Inspect:
- All commits and the full diff from `main` to `chore/main-convergence`
- Current staged and unstaged changes too; report whether they are absent from the remote PR
- Merge resolutions from `main`, `feat/social-picture-nudge`, and `chore/isolated-staging`

Review for correctness, regressions, security/privacy issues, data loss, migration safety, test quality, CI/deployment behavior, and staging/production separation. Pay special attention to:
- `apps/api/wrangler.jsonc`, D1/KV IDs, Worker bindings, production variables, and staging URLs
- `.github/workflows/*`, `package.json`, `apps/api/package.json`, and `apps/pages/wrangler.toml`
- Event/preference schema changes and migrations
- Social-picture and fifth-case card behavior, including patient-photo privacy and consent
- Changes to tests or lint configuration that may hide failures

Do not assume previous test claims are current. Check relevant test/build results yourself; distinguish failures introduced by this change from pre-existing or environment-dependent failures.

Return findings only, ordered Critical → High → Medium → Low. For each finding, include exact file/line, impact, reproduction or evidence, and a concrete fix. If no material findings, say so and list remaining verification gaps. Do not merge or deploy. 

---

Using review-pr to structure the review. Findings only, no edits.

---

PR #4 exists (open). Working tree clean → staged/unstaged absent; all changes are in the PR. Reading the hot-spot configs now.

---

Configs reviewed. Key facts: production D1/KV IDs unchanged; staging renamed `casecapture-preview` → `casecapture-staging` with new DB (c26c71...) and KV (3e5230...) IDs; journal has a genuine idx-50 gap. Dispatching parallel review subagents now.

---

check on subagents which are not done yet

---

Status: 2 of 5 done (silent-failure-hunter, security-auditor — both finished, findings in hand). 3 interrupted, no task id: code-reviewer, pr-test-analyzer, type-design-analyzer. Re-dispatching the 3 now.

---

2 task. First check if we can make npm test faster it takes a really long time to finish. Second check on subagents

---

Step 1 of 3: subagent status — type-design-analyzer done this round; code-reviewer and pr-test-analyzer still missing (interrupted twice). Re-dispatching both sequentially later. First, test speed.

---

Deterministic 5 failures confirmed (stale tooth-map assertions vs new `tabindex="0"` links, and one Arabic madeWith-missing in SocialPictureCard). Now A/B test the pool setting for speed.

---

Status first:

**Subagents: 3 of 5 done.** silent-failure-hunter, security-auditor, type-design-analyzer done (results in hand). code-reviewer + pr-test-analyzer keep getting interrupted when you message me mid-run — I'll re-dispatch them now you're free.

**npm test = 12 min 54 s.** Split: api+shared 4 min, **web 8 min 40 s**, scripts 2 s. I measured a fix:

| Run | Config | Time | Result |
|---|---|---|---|
| web, default (`forks`) | as-is | 520 s | 5 fails (branch bugs) |
| web | `--pool=threads` | **297 s** (−43%) | same 5 fails |
| api, `--pool=threads` | tested | 1524 s + **29 fails** | ✗ worse + flaky |

Answer:
1. Add a tiny `apps/web/vitest.config.ts` with `pool: 'threads'` → whole `npm test` drops ~8:45 → ~6:30. Do NOT touch apps/api (threads breaks its 29 DB tests).
2. Optional extra: `fsModuleCache: true` (Vitest 5's own hint, transform cached between runs).
3. Bonus found while timing: 5 **deterministic test failures** on this branch — 4 are stale assertions (tests expect `<a class="gl" href=...>`; code now emits `tabindex="0"` before the attrs, `template.groups/teeth/build.test.ts`), 1 is real logic suspect: `SocialPictureCard.ui.test.tsx:413` — Arabic card's `madeWith.line` is `undefined` when generating a picture. This is a genuine review finding for PR #4.

Next: re-dispatch the 2 missing reviewers and compile the full ordered report. Want me to apply the `pool: threads` config change after the review closes?

---

first apply the pool: threads config (make it also run in the github workflows I need the actions faster too) then re-dispatch the 2 missing reviewers and compile the full ordered report

---

Config verified: web suite 294 s with `pool: 'threads'` (was 520 s). CI changes committed to working tree (lint / typecheck split into parallel jobs; `npm test` inherits the threads config on Actions too). Now re-dispatching the 2 missing reviewers.

---

All 5 reviewers done. Compiling the ordered report now.

---

# PR #4 review — `chore/main-convergence` vs `main`

**Review status:** 5 of 5 reviewers done. Working tree had staged/unstaged changes — none before my speed edits (diff base `f11e3207` == remote tip, so all reviewed content is in PR #4, none missing from it). My speed edits (`apps/web/vite.config.ts`, `.github/workflows/checks.yml`) are uncommitted and NOT part of the reviewed branch tip. Verified from the branch tip's clean worktree: full typecheck ✅, api 2778/2778 ✅, shared 954/954 ✅, web ❌ 5 failures (reproduced twice). No Critical findings.

## HIGH

**H1. CI red: 5 failing web tests — all stale assertions after deliberate source changes (merge-blocker)**
- `apps/web/src/features/patientPage/template.teeth.test.ts:115,580`, `template.groups.test.ts:112`, `build.test.ts:211-212`: commit `ada8e6b2` added `tabindex="0"` to SVG tooth/group links (`mouthMap.ts:641,672`) and updated its own tests but missed the patientPage consumers. Tests are stale; the a11y change itself is fine.
- `SocialPictureCard.ui.test.tsx:412-413`: commit `608835e5` made the patient-photo consent gate always-on (`SocialPictureCard.tsx:205-206` → always `setConsent(true)`); the Arabic test clicks "إنشاء الصورة" raw and never confirms consent, so `make()` never runs → `TypeError` at :413.
- Fix (15 min): insert `tabindex="0" ` into the 4 expected patterns (mirror what `ada8e6b2` did to `mouthMap.test.ts:27`); in the Arabic test add one click on `[data-testid="social-consent-confirm"]` (the English helper `makePicture()` already does). Do not touch source.

**H2. Production Pages binding targets an orphaned Worker**
- `apps/pages/wrangler.toml:11` — top-level service (used by `deploy-prod.yml:38` and `deploy.mjs` `pages deploy --branch main` → casecapture.pro) is still `casecapture-preview`, but `apps/api/wrangler.jsonc:53` renamed that worker to `casecapture-staging`; nothing deploys `casecapture-preview` anymore. Effect: prod `/v1` traffic either fails Pages deploy or routes to a stale frozen worker on the old preview DB. Lines 13-15 (`env.preview → casecapture-staging`) were updated, line 11 was missed — merge `4094ac2a` residue the "restore deploy IDs" commit (`608835e5`) did not restore.
- Fix: point line 11 at `casecapture-staging` (or `casecapture` at launch) and refresh the stale `casecapture-preview` comment; otherwise security fixes can never reach the live site.

## MEDIUM

**M1. Staging may sign tokens with a public repo constant if its secret is unset**
- `apps/api/src/config.ts:57-64` falls back to `'dev-only-access-token-secret-change-me'` whenever `NODE_ENV !== 'production'`; `wrangler.jsonc:77-82` pins staging to `NODE_ENV: "development"` — so that check never fires on the public staging worker (which also skips staff MFA). Whether `ACCESS_TOKEN_SECRET` exists on `casecapture-staging` is a dashboard fact I can't verify from source.
- Fix: owner runs `npx wrangler secret list --env preview` (2 min); if absent, `wrangler secret put ACCESS_TOKEN_SECRET --env preview`. Regardless, make the missing secret fail loudly unless explicitly opted in.

**M2. Silent swallow on the offline payment-request flush (money path)**
- `apps/web/src/features/billing/pending.ts:104-105`: `.catch(() => ({sent:0, failed:0, waiting:0}))` converts any rejection (e.g. IndexedDB failure in `run()` line 66, outside per-row try/catch) into "nothing sent", indistinguishable from success. Rows stay durable, but the failure is invisible.
- Fix: log it and return a distinguishable failure flag.

**M3. Licence claims never schema-validated**
- `packages/shared/src/licence.ts:119,125` (`as unknown as LicenceClaims`; the pure-JS fallback verifier is new in this PR, the cast pattern pre-existed). Signature-verified but malformed cards yield `undefined`/`NaN` in offline gating.
- Fix: ~10-line `licenceClaimsSchema` + `safeParse` on both verify paths.

**M4. e2e and OCR suites erected but nothing runs them (new CI gaps)**
- `playwright.config.ts:47` `testIgnore` excludes beta/update/preview/one-address suites; their separate configs have no npm script or CI step. `vitest.ocr.config.ts` is likewise unwired. Fix: wire `test:e2e:beta`/`update` + a scheduled OCR job, or accept manual-coverage consciously.

**M5. Announcement CTA parses `kind: string` into a typed union; gift credits only `typeof number`**
- `apps/web/src/features/announcements/logic.ts:49,57,59` — invalid state representable despite "never trusted" docblock. Fix: reuse `campaignCtaSchema` from `packages/shared/src/campaigns.ts` in a `safeParse` filter.

## LOW

- **L1** `apps/api/wrangler.jsonc:77-81` — staging `preview` env lost `MAIL_FROM` and `GOOGLE_CLIENT_ID` in merge `4094ac2a` (drive backup silently off, mail falls to default). Re-add or record as intentional.
- **L2** `apps/pages/wrangler.toml:3-4` — comment claims the main address runs on `casecapture-preview`; stale after rename. One-line fix with H2.
- **L3** `apps/web/src/features/share/store.ts:96-98,113-116` — share keys (server never has them) read failures silently return `[]`. Add a logged warning.
- **L4** `apps/api/src/db/schema.ts:292` — `quota_ledger_source_check` CHECK duplicates the TS union as a raw SQL literal list; drift risk. Derive from exported constant like `LEDGER_KINDS` one line up (:557).
- **L5** `apps/api/src/lib/period.ts:64` — pooled-window guard doesn't assert `billing === 'yearly'`; nothing DB-enforced (`schema.ts:587`). Add the one-line check.
- **L6** `packages/shared/src/settings.ts:530-534` — `pulseEveryMs`/`driveClientId`/`paymentsRead` typed required but the app defends with casts elsewhere (`billing/autoDecision.ts:41`); make them optional like sibling fields.
- **L7** Hand-rolled interfaces bridged with `as unknown as z.ZodType` (`prefs.ts:219-220,274`, `myToothOptions.ts:173,178`) — drift is runtime-only. Add a 4-line type-equality test per pair.
- **L8** `services/shareVisits.ts` contains literal NUL/0x1F bytes → git treats the file as binary and its diff is unreviewable. Escape as `\x00-\x1f`.
- **L9** Observability-only: pushNotify/insightsDigest failures are `console.error` only, no error sink (`pushNotify.ts:232-263`). Acceptable design today.

## Verified clean (evidence-backed)

Production D1 `f31e1867…` and KV `49bebc63…` IDs untouched. Migrations 0010-0056: no destructive statement without a data-preserving copy-rebuild; journal gap at 0050 is cosmetic. Consent gate complete (not defeatable via URL/hidden state/API-first; withdrawn consent atomically replaces stored photos; share ids 96-bit CSPRNG). Ciphertext-only patient bodies (`octet-stream`) upheld across share/team/patient surfaces — privacy rule respected. DEV_SKIP_STAFF_MFA impossible in production (triple-guarded, tested). `SameSite=None` refresh-cookie risk compensated by `X-CC-Auth` preflight header. Merge resolutions of `c652e492`/`792bc7bb` otherwise clean (both feature unions kept, tested flags intact). Test/lint changes: no weakened or skipped suites; no hidden failure configs typechecked from source. Speed edits done separately: `pool: 'threads'` (web 520 s → 294 s measured) + checks.yml split into lint/typecheck/check parallel jobs (~13 min serial → ~7 min wall on Actions).

## Verification gaps (not covered)

1. 4774-file diff on ~878k insertions overlaps heavily with 180+ open remote branches — the branch contains essentially the entire product (drive engine, video, marketing, teams, revenue). Untested logic paths inside new features beyond the hotspot split remain unexamined line-by-line.
2. Playwright e2e not executed locally (needs browsers); Worker runtime behavior (Durable Objects, crons firing, D1 apply against the renamed staging DB) unverified against a live account.
3. Whether `ACCESS_TOKEN_SECRET`/`VITE_LICENCE_PUBLIC_JWK` exist per GitHub Environment and on `casecapture-staging` — dashboard facts.
4. Money-adjacent AI receipt path (`rechargeAuto.ts`, `receiptReads.ts`) reviewed for correctness only, no dedicated pass.

Next: fix the 5 stale test assertions (H1, ~15 min) — say the word and I'll apply them.