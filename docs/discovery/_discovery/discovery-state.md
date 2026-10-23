# Discovery State

> **Last updated:** 2026-10-22
> **Purpose:** The evolving working memory for this extraction. Read at the start of every
> session; **rewrite** as understanding changes rather than appending. NOT an onboarding doc, but
> local process state, so git-ignoring this file is recommended.

## Run

- **Mode:** code-only
- **Options as resolved:** none (user asked to pull main then reverse engineer code to extract domain architecture and business rules)
- **Available inputs:** git yes · sub-agents yes · stakeholder answered selected items post-synthesis
- **Output root (agreed with user):** docs/discovery/
- **Docs-site tooling detected:** none
- **Pre-existing files at target paths:** none

## Facts (accepted, unmarked)

- CaseCapture is an offline-first dental case-presentation PWA that turns photos and clinical notes into PPTX, PDF and HTML exports. — source: CLAUDE.md:3
- Patient data (names, photos, clinical notes) never leaves the dentist's device; server stores accounts, subscriptions, payments and anonymous usage stats only. — source: CLAUDE.md:23-24
- Monorepo layout: apps/web, apps/api, packages/shared. — source: CLAUDE.md:29-32
- Production runtime is Cloudflare Workers + D1 SQLite; local dev uses Node + libsql. — source: docs/DEPLOY-CLOUDFLARE.md:5-6
- Sync protocol accepts exactly 7 anonymous event types. — source: packages/shared/src/events.ts:19-27
- Server data model has 30 tables across users, sessions, billing, quota, usage, admin and support. — source: apps/api/src/db/schema.ts

## Assumptions

- [assumption] The 2026-10-16 architecture HTML is materially current. — why: dated 6 days before this run. — impact if wrong: minor drift around latest UI pages.
- [assumption] Marketing insights and bulk messaging pages are intentionally deferred ("coming soon"). — why: nav items exist but are marked coming soon. — impact if wrong: roadmap docs misstate priority.

## Unknowns / open questions

None remaining in this run.

## Interview queue (top 5)

- **Progress:** 5 addressed · 0 open · last session 2026-10-22 · user answered selected items; recon answered the rest

## Decisions

- Output root set to `docs/discovery/` because `docs/` already contains project plans and guides and has no docs-generator config.
- Mode set to code-only because no stakeholder was made available for interview.
- Project-root `README.md` created because none existed.

## Existing-doc claims (from Phase 0)

| Claim | Source doc | Status after recon |
|---|---|---|
| Stack is React PWA + Node/Hono + PostgreSQL | CLAUDE.md:29-31 | [contradicted] — production uses Cloudflare D1, not PostgreSQL |
| Patient data never leaves device | CLAUDE.md:23-24 | accepted — no case-content endpoint exists |
| Access token 15 min + 30-day rotating refresh cookie | docs/PLAN.md:148-149 | accepted — 15 min user token, 30-day persistent session |
| Trial default 3 cases, counting on first export or creation | docs/PLAN.md:59,172-174 | [contradicted] — fresh migrated+seeded DB defaults to 1 trial case (migration 0008 overrides seed's 2); count_rule='export'; offline_grace_days=14 |
| Payment via InstaPay/Vodafone Cash with manual receipt approval | docs/PLAN.md:58,198-206 | accepted — wallet/credits track is live and not in PLAN |
| Admin dashboard: overview, insights, users, requests, plans, settings, audit log | docs/PLAN.md:211-237 | accepted — insights/messaging marked "coming soon" |
| Production deploy uses Contabo VPS + Cloudflare Pages | docs/PLAN.md:55 | [outdated] — current target is Cloudflare Workers + D1 + KV |
| Only preview environment is live; production is config-only | docs/casecapture-architecture.html | accepted — prod Worker/D1 not created |
| 134 test files, 0 TODO/FIXME markers | docs/casecapture-architecture.html | [contradicted] — actual count is 331 test files and 16 TODO/FIXME markers |
| Sync batch capped at 50 events | docs/DEPLOY-CLOUDFLARE.md:98 | accepted — packages/shared/src/events.ts:90 |
