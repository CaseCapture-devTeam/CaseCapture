# CaseCapture — agent guide

## Start here

Read `docs/discovery/README.md` first. It links to the current source-of-truth docs for business rules, domain model, and architecture.

## Important project facts

- **Owner:** non-technical dentist; keep explanations plain-language and business-focused.
- **Developer:** a technical developer owns development, review, merge and maintenance. Developer-side agents develop, review, merge and push as needed.
- **Owner agent workflow:** the owner's Claude reports bugs as GitHub issues (`gh issue create`) and fixes one only when the owner asks. Every change goes through a pull request; it merges a PR into `main` only on the owner's explicit OK for that PR, and never pushes to `main`/`staging` directly — see the "Workflow: owner + developer" section in `CLAUDE.md` (decided by the owner 2026-12-25). Those limits do not apply to developer-side agents.
- **Branches:** `main` is protected — a push to `main` deploys production; a push to `staging` deploys staging. Work in `feat/*`, `fix/*`, `chore/*`, or `docs/*` branches.
- **Merge policy:** merges happen in GitHub, by the developer or the owner, or by the owner's Claude on the owner's OK for that PR; agents never rewrite shared history.
- **Privacy rule:** patient data (names, photos, clinical notes) stays on the dentist's device and their backup provider (Google Drive). The server only sees accounts, subscriptions, payments, and anonymous usage stats. Any feature sending patient-derived data (even encrypted or derived, e.g. a shared link or public page) is a privacy exception: explicit, documented for the Privacy page, and agreed with owner and developer first. Never log or store patient data in readable form.

## Stack

- `apps/web` — React 18 + TypeScript + Vite PWA, Tailwind v4 (`src/styles/index.css`), Radix UI, Dexie (IndexedDB), i18next (en/ar).
- `apps/api` — Node + TypeScript, Hono, Cloudflare Workers, D1 (SQLite) via Drizzle, Zod validation. No interactive transactions: every multi-step write goes through one guarded batch (`apps/api/src/db/atomic.ts`).
- `packages/shared` - Zod schemas, types, licence/quota logic, sync engine core.
- `legacy/` — v1 single-file prototype. Reference only; do not edit.

## Discovery docs (source of truth)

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

## Key code areas

- Auth: `apps/api/src/routes/auth.ts`, `packages/shared/src/auth.ts`, `apps/web/src/features/auth`
- Licence / offline: `packages/shared/src/licence.ts`, `apps/web/src/stores/sessionStore.ts`
- Quota & wallet: `apps/api/src/services/quota.ts`, `packages/shared/src/wallet.ts`, `apps/api/src/routes/charges.ts`
- Sync: `packages/shared/src/sync/`, `apps/web/src/stores/sync/`, `apps/api/src/routes/sync.ts`
- Admin console: `apps/web/src/features/admin/`, `apps/api/src/routes/admin/`
- Database schema: `apps/api/src/db/schema.ts`, `apps/api/drizzle/`

## Commands

Run from repo root:

```bash
npm run dev          # start web + API dev servers
npm run build        # full production build
npm test             # run all test suites
npm run typecheck    # TypeScript across the monorepo
npm run lint         # lint all packages
```

API-only:

```bash
npm run dev:api
```

## Quality and security checks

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

> Current status: Gitleaks, Knip, jscpd, and dependency-cruiser report existing findings in the branch that are intentionally left for the repo review/cleanup phase. jscpd threshold is 4.5, so clones with more duplicate code fail the check.

## Coding conventions

- Use design tokens from `src/styles/index.css`. No hard-coded colours or spacing.
- Use logical CSS properties (`ms-`, `me-`, `start-`, `end-`) for RTL support.
- Icons: Lucide only. No emojis in the UI.
- Touch targets: 44px minimum.
- Money: integer piasters. Times: UTC. IDs: UUID.
- Every async surface needs loading, empty, and error states.
- Every DB change needs a Drizzle migration.
- Add tests for new routes, services, and shared logic.
- **Automatic saves are not edits.** When the app changes a case by itself (patient page or shared link refreshed, chat preview, charge memory, team work folded in, a plan-locked design swapped), save it with `saveCase(c, { auto: true })` or `useEditor.getState().update(fn, undefined, { auto: true })`. Anything that shows or sorts by "last edited" reads `editedOf(c)` (`apps/web/src/domain/edited.ts`), never `c.updatedAt`. Otherwise old cases jump to the top of Home as if just edited (issue #57).

## Working with this codebase

- The app is offline-first. The device keeps its own IndexedDB per dentist and syncs events to the server.
- Quota is decided on the server (`apps/api/src/services/quota.ts`) and mirrored on the device (`packages/shared/src/wallet.ts`).
- The licence card controls offline access; clock rollback is detected.
- There are 8 staff roles in the admin console; default permissions are in `packages/shared/src/admin.ts`.

## Knowledge graph (.ua/)

- A code knowledge graph lives at `.ua/knowledge-graph.json` (built by `/understand`, snapshot of a commit in `.ua/meta.json`) — currently on the `staging` branch, not on `main`. Onboarding guide: `docs/UA_ONBOARDING.md`.
- Use it to orient before changes: query with `node -e` slices (`layers`, `tour`, per-node `summary`/`tags`, `imports` edges for impact radius, `tested_by` to find covering tests, fan-in for hub files). Do not feed the 9.9 MB file wholesale to a model.
- After merging significant changes, re-run `/understand` (incremental by default) to refresh the graph; the guide's snapshot claim goes stale otherwise.

## Git

- Conventional commits: `feat(auth): ...`, `fix(quota): ...`, `docs(readme): ...`
- One branch per request.
- Merges happen in GitHub by the developer or the owner, or by the owner's Claude on the owner's OK for that PR (`CLAUDE.md`, section 3). `main` is protected; never push to it directly except via a reviewed PR.
- Provide a plain-language test checklist with every branch.
- **The test site is not the finish line.** A fix is done only when it is merged into `main`. Never leave a fix only on a test branch (`preview/next`, `staging`): open its PR into `main` in the same work. Before a release, check `git log origin/main..origin/<test-branch>` and bring anything missing to `main`.
