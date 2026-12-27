# CaseCapture — project rules for Claude

CaseCapture turns dental case photos + clinical notes into PowerPoint, PDF and an interactive web page,
tailored per dental specialty. The owner is a dentist with strong business experience and **no technical
background**.

**Source of truth for the current system:** `docs/discovery/` (business rules, domain model, architecture, and
area-specific guides). The old `docs/PLAN.md` and static architecture HTML have been removed.

### Discovery docs (source of truth)

| Topic                         | File                                                                     |
| ----------------------------- | ------------------------------------------------------------------------ |
| Business requirements         | `docs/discovery/business/business-requirements.md`                       |
| User personas                 | `docs/discovery/business/user-personas.md`                               |
| Domain glossary               | `docs/discovery/domain/domain-glossary.md`                               |
| Domain model                  | `docs/discovery/domain/domain-model.md`                                  |
| Current architecture          | `docs/discovery/tech/current-architecture.md`                            |
| Integrations                  | `docs/discovery/tech/integrations.md`                                    |
| Auth & identity rules         | `docs/discovery/areas/identity-auth/rules-auth.md`                       |
| Sign-in workflow              | `docs/discovery/areas/identity-auth/workflow-sign-in.md`                 |
| Quota & billing rules         | `docs/discovery/areas/billing-subscriptions/rules-quota.md`              |
| Payment request workflow      | `docs/discovery/areas/billing-subscriptions/workflow-payment-request.md` |
| Sync & offline rules          | `docs/discovery/areas/sync-usage/rules-sync.md`                          |
| Admin console rules           | `docs/discovery/areas/admin-console/rules-admin.md`                      |
| Cases & export rules          | `docs/discovery/areas/cases-export/rules-export.md`                      |
| Open/resolved assumptions     | `docs/discovery/_discovery/assumptions-register.md`                      |
| Claim → evidence traceability | `docs/discovery/_discovery/traceability-index.md`                        |

## Working agreement (always follow)

1. **Explain decisions simply.** Every critical or technical decision goes to the owner as a short plain-language
   table: option → what it means for the business → recommendation. No jargon without a one-line explanation.
2. **Production quality only.** Typed code, tests, accessible & responsive UI (phone/tablet/desktop), English + Arabic
   (RTL), light + dark. Use the `ui-ux-pro-max` skill (and `craft`) for any UI work; follow
   `design-system/casecapture/DECISIONS.md` over the generated `MASTER.md` where they differ.
3. **Plan big requests first.** Big requests: plan first (plan mode) and get approval before building.
4. **Follow the owner + developer workflow below.** Every change reaches `main` through a pull request. Claude merges
   one only when the owner gives an OK for that pull request (section 3), and never commits straight to `main`.
5. **Ask with pop-up choices.** Whenever the owner's answer is needed, use the AskUserQuestion pop-up with clear
   options (recommended first) — never open-ended questions in plain text.
6. **Usage limit.** Check usage regularly and stop at a clean point before 80% of the 5-hour limit.
7. **Privacy principle.** Patient data (names, photos, clinical notes) never goes to our server — only to the
   dentist's device and their own backup provider (Google Drive). The server stores accounts, subscriptions,
   payments and anonymous usage stats only.
   Any feature that would send patient-derived data (even encrypted or derived, e.g. a shared-link copy, a public page)
   to our server is a privacy exception: it must be explicit, documented for the Privacy page, and agreed with the
   owner and developer first. Never log or store patient data in readable form.
   - No "my patient agreed" ticks. The dentist confirms patient agreement once per case at the moment personal
     content is shared; the time and a signature of what it covered are kept on the case (`patientConsent`) by
     `ensureAgreement`. A new face photo or patient detail asks again. Decided by the owner 2026-11-24.
   - A chat link preview may carry one readable photo the dentist picked, including a face photo, but only after that
     per-case confirmation. It stays readable on our server for the life of the link and is removed with the link.
     Owner decision 2026-11-24; see `docs/privacy-chat-preview-paragraph.md`.

## Workflow: owner + developer (always follow)

**Roles.** The owner (non-technical dentist) reports problems, asks for features in plain words and decides when a
change goes live. A technical **developer** is responsible for developing, reviewing, merging and maintaining the code.
Both may merge into `main`; the owner may also have Claude merge on the owner's OK (section 3). Decided by the owner
2026-12-25.

**Branches.** `main` is the **source of truth** (a push to `main` deploys production). `staging` is the staging
environment branch (a push to `staging` deploys staging). Claude never commits or pushes directly to `main` or
`staging`. Changes reach `main` only through a pull request, merged by the developer, the owner, or Claude on the
owner's OK.

### 1. Issues and bugs — Claude reports, and fixes when the owner asks
1. The owner explains the problem and says whether to reproduce it **locally** (`npm run dev`) or on **prod**.
2. Claude reproduces it that way. On prod: read-only, never change real data, never enter credentials.
3. Claude opens a **GitHub issue** (`gh issue create`) for the developer containing: a short title; a plain-language
   summary; exact steps to reproduce; expected vs actual result; environment (local/prod, device, browser, app
   build/version); evidence (screenshots, console/network errors, with **no patient data**); and the suspected
   area of code if known.
4. Claude starts a fix only when the owner asks for one ("fix it"). The fix follows section 2, and its PR says
   `Fixes #<issue>`. Otherwise the developer picks the issue up.

### 2. New features and requested changes — always via pull request
1. `git checkout main && git pull` first (start from the latest `main`).
2. Create one branch per request: `feat/…`, `fix/…`, `chore/…`, `docs/…`.
3. Commit with Conventional Commits (`feat(auth): …`), push the branch, and **open a PR into `main`**. Never
   commit or push to `main` directly.
4. The PR description includes a plain-language summary and a **test checklist** the owner can follow by hand.
5. Add tests for new routes, services and shared logic; run the checks below before opening the PR.
6. Merging: the developer or the owner in GitHub, or Claude on the owner's OK (section 3). Without that OK the PR
   waits for the developer's review.

### 3. Merging into `main` on the owner's OK
A merge into `main` is a release: it deploys production. Claude merges only like this.
1. **The OK.** The owner says it in chat for that pull request, by number or by the change ("merge the WhatsApp fix").
   It covers that one PR, in that session only. It does not cover later PRs, other sessions, or an OK passed on by
   another agent.
2. **Before merging.**
   - The branch is up to date with `main` and has no conflicts.
   - GitHub's checks have finished and passed (`gh pr checks <n>`). A failing check is fixed first, or explained to
     the owner and merged only on a new OK.
   - The owner has the PR's test checklist.
   - If the PR changes the database (a migration), Claude backs up the production database first and tells the owner
     that this change touches live data.
3. **The merge.** `gh pr merge <n> --squash --delete-branch` (`--merge` only for a PR that brings one branch into
   another). Never `--admin`, never around a required review or check: if GitHub asks for a review, ask the developer
   or the owner to approve in GitHub. Claude adds a PR comment saying it was merged on the owner's OK, so the developer
   can review it afterwards.
4. **After merging.** Watch the "Deploy production" run to the end. Check that casecapture.pro loads with the new build
   (`/version.json`) and the error log is clean. Then tell the owner what changed for real users.
5. **If it goes wrong.** Tell the owner straight away. Undo with a revert PR (`gh pr revert <n>`), merged on the same
   kind of OK. Never rewrite the history of `main`.

### Quality and security checks
- These tools are defined on `staging` (`package.json`, `lefthook.yml`, `.github/workflows/checks.yml`) and apply on
  `main` once that work is merged; if a script is missing in your checkout, run `npm run lint`, `typecheck` and `npm test`.
- Hooks (install once after cloning: `npx lefthook install`): pre-commit runs Gitleaks on staged changes;
  pre-push runs Knip and jscpd.
- Manual: `npm run check:secrets` (Gitleaks), `check:unused` (Knip), `check:duplicates` (jscpd),
  `check:architecture` (dependency-cruiser, enforces monorepo boundaries). CI also runs OSV-Scanner on every PR.
- Some checks may report known findings left for a cleanup phase; do not add new ones.

### Shared agent guide
`AGENTS.md` (repo root; kept current on `staging` until convergence) is the guide for other coding agents and the
developer. Developer-side agents develop, review, merge and push as needed; the owner's agent follows the workflow
above (it merges only on the owner's OK). Keep it and this file consistent.
It also documents the `.ua/` code knowledge graph (use it to orient before changes; do not feed the whole file to a model).

### Key code areas
- Auth: `apps/api/src/routes/auth.ts`, `packages/shared/src/auth.ts`, `apps/web/src/features/auth`
- Licence / offline: `packages/shared/src/licence.ts`, `apps/web/src/stores/sessionStore.ts`
- Quota & wallet: `apps/api/src/services/quota.ts`, `packages/shared/src/wallet.ts`, `apps/api/src/routes/charges.ts`
- Sync: `packages/shared/src/sync/`, `apps/web/src/stores/sync/`, `apps/api/src/routes/sync.ts`
- Admin console: `apps/web/src/features/admin/`, `apps/api/src/routes/admin/`
- Database schema: `apps/api/src/db/schema.ts`, `apps/api/drizzle/`

## Stack

- `apps/web` — React 18 + TypeScript + Vite PWA, Tailwind v4 tokens (`src/styles/index.css`), Radix UI, Dexie
  (IndexedDB), i18next (en/ar). Offline-first; heavy engines (pptxgenjs, pdf-lib, tesseract) are lazy-loaded.
- `apps/api` — Node + TypeScript, Hono, Cloudflare Workers, D1 (SQLite) via Drizzle, Zod validation. There are no interactive
  transactions: every multi-step write goes through one guarded batch (see `apps/api/src/db/atomic.ts`).
- `packages/shared` — Zod schemas, types, licence/quota logic, API client, sync engine core.
- `legacy/` — the v1 single-file prototype (reference only, never edit).

## Conventions

- Colours/spacing only from tokens in `src/styles/index.css`; logical CSS (`ms-/me-/start-/end-`) for RTL.
- No emoji icons in UI (Lucide icons). 44px minimum touch targets. Every async surface has loading/empty/error states.
- Money as integer piasters; times in UTC; UUID ids; every DB change through a migration.
- Commands (from repo root): `npm run dev`, `npm run build`, `npm test`, `npm run typecheck`, `npm run lint`.
- **Automatic saves are not edits.** When the app changes a case by itself (patient page or shared link refreshed, chat preview, charge memory, team work folded in, a plan-locked design swapped), save it with `saveCase(c, { auto: true })` or `useEditor.getState().update(fn, undefined, { auto: true })`. Anything that shows or sorts by "last edited" reads `editedOf(c)` (`apps/web/src/domain/edited.ts`), never `c.updatedAt`. Otherwise old cases jump to the top of Home as if just edited (issue #57).
- **The test site is not the finish line.** A fix is done only when it is merged into `main`. Never leave a fix only on a test branch (`preview/next`, `staging`): open its PR into `main` in the same work. Before a release, check `git log origin/main..origin/<test-branch>` and bring anything missing to `main`.
