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
4. **Follow the owner + developer workflow below.** It replaces any older habit of committing straight to `main` or
   merging on the owner's say-so.
5. **Ask with pop-up choices.** Whenever the owner's answer is needed, use the AskUserQuestion pop-up with clear
   options (recommended first) — never open-ended questions in plain text.
6. **Usage limit.** Check usage regularly and stop at a clean point before 80% of the 5-hour limit.
7. **Privacy principle.** Patient data (names, photos, clinical notes) never goes to our server in readable form — only to the
   dentist's device and their own backup provider (Google Drive). The server stores accounts, subscriptions,
   payments and anonymous usage stats only. The one exception is "Share a link": it keeps an **encrypted** copy of the shared
   case page that we cannot read (the key is only in the link) until the link dies or the dentist removes it. A second, stated exception
   concerns **payment screenshots only** (a dentist's InstaPay / Vodafone Cash confirmation, never patient data): an AI service
   (Cloudflare Workers AI, or Anthropic if the owner chooses it) reads it on our server to confirm the payment, and the picture is kept
   readable for the owner's review. The paragraph for the Privacy page is in `docs/privacy-receipt-ai-paragraph.md`.
   A third, stated way is the **instant mirror** between a dentist's own devices: small changes of a case (ticks, text) pass through our live line
   **locked on the sending device with the dentist's account key**; the live line only relays the locked text to that account's other open devices,
   we cannot read it, and we do not keep it (no storage, no log, never in an address). Google Drive stays the store. The paragraph for the Privacy page is in
   `docs/privacy-instant-mirror-paragraph.md`.
   A fourth, stated exception is the **public portfolio** (a dentist's page at `/dr/<handle>`, opened after 10 finished cases): the pictures
   (before / after, at most 4 per case) and the plain-words highlights (a short title, the plan, what was done, month and year) of the finished cases the
   dentist chose are kept **readable** on our server, so anyone with the address can see them. If the dentist also switches on "Show my patient rating" (off by default), the page carries an **overall patient rating and patient-approved comments, without names**: two numbers (the average and the patient count, only from 5 patients on) that the dentist's device works out from the locked ratings, and the few words a patient ticked "the doctor may show my words on their public page, without my name" for and the dentist chose (a month and year only; shortened at most, never rewritten). It is the dentist's own choice, each case needs the tick
   "The patient agreed to show this case in public" (its time is stored), the patient's name, age, date of birth, file number, phone and notes never leave the
   device, and everything is removed at once when the dentist takes a case or the page down or deletes the account. The paragraph for the Privacy page is in
   `docs/privacy-portfolio-paragraph.md`.
   A fifth, stated way is the app's own **problem reports** (on by default, one switch in Settings → Data → Privacy): when something goes wrong (a slow or failed sync, a broken screen, a failed update or video) the app sends numbers, the kind of problem, its own scrubbed error words, the device type, the app version and the account id, plus Cloudflare's country, region, internet provider and data center for the request (never an IP address), and never a patient's name, a photo, a case, a note or a Google e-mail; they are kept 30 days (a dentist's own "Report a problem", 90) and removed with the account, and the paragraph for the Privacy page is in `docs/privacy-issue-reports-paragraph.md`.
   A sixth, stated way is the **patient page that brings patients back**: what a patient taps on their page ("I will come", "I feel fine", "Please call me", a star rating, a private note) is **locked on the patient's phone with the dentist's account key**; our server keeps only the locked text, the page's random id and the time (we cannot read it; 180 days). Patient answers are locked with the dentist's account key (a patient's own tick "may show my words" travels inside the same lock); the patient's phone push address is kept per page and removed with the page. A push to a patient or to the dentist carries no word about the patient, and which patients are due is decided on the dentist's device. The paragraph for the Privacy page is in `docs/privacy-patient-reminders-paragraph.md`.
   A seventh, stated way is **photo sorting**: a short numeric fingerprint of a photo (never the photo) with its kind and specialty is sent so the shared sorter learns; it carries no patient data, can be switched off in Settings, and is removed with the account. The paragraph for the Privacy page is in `docs/privacy-photo-sorter-paragraph.md`.
   An eighth, stated way is **chat link previews**: so that a chat app (WhatsApp, Telegram, iMessage ...) can show a card when a shared-case link or a patient-page link is pasted, the title (specialty, case type, the dentist's name), an optional patient **first name** the dentist switched on, and an optional **teeth-only photo** the dentist picked with the patient's tick (never a face) are kept **readable** on our server for the life of the link (a few text columns of the link's own row, migration 0056, and one small card picture in the file store); nothing else about the patient; removed with the link (stopped, ended, replaced) or when the dentist unticks the photo (a backstop expiry of 100 days covers a deleted account). A chat app's look at a link never counts as an open. The paragraph for the Privacy page is in `docs/privacy-chat-preview-paragraph.md`.
   Any feature that would send patient-derived data (even encrypted or derived, e.g. a shared-link copy, a public page)
   to our server is a privacy exception: it must be explicit, documented for the Privacy page, and agreed with the
   owner and developer first. Never log or store patient data in readable form.

8. **What's new.** There is no "What's new" list inside the app any more (anyone could copy it). A big feature a dentist should
   learn about gets a scene in the "How it works" story (`apps/web/src/features/howItWorks`, bump the story version; team-only
   things are marked team-only). Small changes are only recorded in that round's checklist under `docs/`.

## Workflow: owner + developer (always follow)

**Roles.** The owner (non-technical dentist) reports problems and asks for features in plain words. A technical
**developer** is responsible for developing, reviewing, merging and maintaining the code.

**Branches.** `main` is the **source of truth** (a push to `main` deploys production). `staging` is the staging
environment branch (a push to `staging` deploys staging). Claude never commits or pushes directly to `main` or
`staging`, and never merges a PR — the developer/owner does that in GitHub.

### 1. Issues and bugs — Claude reports, does not fix
1. The owner explains the problem and says whether to reproduce it **locally** (`npm run dev`) or on **prod**.
2. Claude reproduces it that way. On prod: read-only, never change real data, never enter credentials.
3. Claude opens a **GitHub issue** (`gh issue create`) for the developer containing: a short title; a plain-language
   summary; exact steps to reproduce; expected vs actual result; environment (local/prod, device, browser, app
   build/version); evidence (screenshots, console/network errors, with **no patient data**); and the suspected
   area of code if known.
4. Claude does not start a fix unless the owner explicitly asks for one; the developer picks the issue up.

### 2. New features and requested changes — always via pull request
1. `git checkout main && git pull` first (start from the latest `main`).
2. Create one branch per request: `feat/…`, `fix/…`, `chore/…`, `docs/…`.
3. Commit with Conventional Commits (`feat(auth): …`), push the branch, and **open a PR into `main`**. Never
   commit or push to `main` directly.
4. The PR description includes a plain-language summary and a **test checklist** the owner can follow by hand.
5. Add tests for new routes, services and shared logic; run the checks below before opening the PR.
6. Merging is the developer's/owner's decision after review and manual testing — Claude does not merge.

### Quality and security checks
- These tools are defined on `staging` (`package.json`, `lefthook.yml`, `.github/workflows/checks.yml`) and apply on
  `main` once that work is merged; if a script is missing in your checkout, run `npm run lint`, `typecheck` and `npm test`.

Install Gitleaks once (Windows):

```powershell
winget install --id Gitleaks.Gitleaks --exact --accept-package-agreements --accept-source-agreements
```

After cloning or after `npm install`, install the Git hooks:

```bash
npx lefthook install
```

Manual checks:

```bash
npm run check:secrets         # gitleaks — scans git history for secrets
npm run check:unused          # knip — unused dependencies, exports, files
npm run check:duplicates      # jscpd — copy/paste detection
npm run check:architecture    # dependency-cruiser — enforces monorepo boundaries and detects circular imports
```

Report commands (outputs are gitignored):

```bash
npm run check:architecture:report  # err-html report of all violations
npm run check:architecture:graph   # archi/dot high-level dependency graph
```

Local hooks:

- `pre-commit`: runs Gitleaks on staged changes.
- `pre-push`: runs Knip and jscpd in parallel.

CI runs all five checks (Gitleaks, Knip, jscpd, OSV-Scanner, dependency-cruiser) on every pull request. OSV-Scanner also runs weekly and on pushes to `main`.

> Current status: Gitleaks, Knip, jscpd, and dependency-cruiser report existing findings in the branch that are intentionally left for the repo review/cleanup phase. jscpd threshold is set to 0% so every clone fails the check. Do not add new findings.

### Shared agent guide
`AGENTS.md` (repo root) mirrors this file except the discovery-docs section above, which only this file carries.
Developer-side agents develop, review, merge and push as needed; the owner's agent follows the restricted
workflow above. Keep the two files consistent.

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
- `apps/api` — Node + TypeScript, Hono, Drizzle on SQLite (Cloudflare D1 in production; a libsql file in development and tests), Zod validation. There are no interactive transactions: every multi-step write goes through one guarded batch (see `apps/api/src/db/atomic.ts`).
- `packages/shared` — Zod schemas, types, licence/quota logic, API client, sync engine core.
- `legacy/` — the v1 single-file prototype (reference only, never edit).

## Working with this codebase

- The app is offline-first. The device keeps its own IndexedDB per dentist and syncs events to the server.
- Quota is decided on the server (`apps/api/src/services/quota.ts`) and mirrored on the device (`packages/shared/src/wallet.ts`).
- The licence card controls offline access; clock rollback is detected.
- There are 7 staff roles in the admin console; default permissions are in `packages/shared/src/admin.ts`.

## Conventions

- Colours/spacing only from tokens in `src/styles/index.css`; logical CSS (`ms-/me-/start-/end-`) for RTL.
- No emoji icons in UI (Lucide icons). 44px minimum touch targets. Every async surface has loading/empty/error states.
- Motion: never read `prefers-reduced-motion` / `useReducedMotion` directly; use `features/motion` (`useMotionMode`, modes full / gentle / off). The owner's phones report "less motion", so every animation needs a gentle mode that still moves; only the in-app setting "Off" freezes it (a guard test enforces this).
- Money as integer piasters; times in UTC; local (on-device) ids are 12-character random strings, server ids are UUIDs; every DB change through a migration.
- Commands (from repo root): `npm run dev`, `npm run build`, `npm test`, `npm run typecheck`, `npm run lint`, and `npm run dev:api` for the API only.
  The web tests use half the cores by default (`VITEST_MAX_WORKERS=<n> npm test` overrides it, e.g. 2 on a busy machine); test time limits are 15 s (`apps/web/vite.config.ts`).

## Knowledge graph (.ua/)

- A code knowledge graph lives at `.ua/knowledge-graph.json` (built by `/understand`, snapshot of a commit in `.ua/meta.json`); the `.ua/` folder currently lives on the `staging` branch, not on `main`. Onboarding guide: `docs/UA_ONBOARDING.md`.
- Use it to orient before changes: query with `node -e` slices (`layers`, `tour`, per-node `summary`/`tags`, `imports` edges for impact radius, `tested_by` to find covering tests, fan-in for hub files). Do not feed the 9.9 MB file wholesale to a model.
- After merging significant changes, re-run `/understand` (incremental by default) to refresh the graph; the guide's snapshot claim goes stale otherwise.
