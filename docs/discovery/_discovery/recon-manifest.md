# Recon Manifest

> **Last updated:** 2026-10-22
> **Purpose:** Records what fed the recon so later runs can detect staleness. NOT an
> onboarding doc, but local process state, so git-ignoring this file is recommended.

## Run info

- **Mode:** code-only
- **Recon commit:** aa785d90b502cb0e9bf29ec146f63c1ca264f73a · **working tree:** clean
- **Available inputs:** git for freshness yes · sub-agents yes · stakeholder no
- **Exclusions in force:** none beyond .gitignore and defaults
- **Navigation tiers used:** declared manifests, repo toolchain, text search, LSP symbol overview

## Existing docs read (Phase 0)

| Doc | Path | Last modified |
|---|---|---|
| CLAUDE.md | ./CLAUDE.md | tracked |
| Master plan | docs/PLAN.md | tracked |
| Deploy guide | docs/DEPLOY-CLOUDFLARE.md | tracked |
| Architecture & code state report | docs/casecapture-architecture.html | tracked (partial) |
| Package manifests | package.json, apps/*/package.json, packages/*/package.json | tracked |

## Coverage ledger (Phase 1 onward)

| Area | Paths | Recon depth | Source tier | Interview | Docs written |
|---|---|---|---|---|---|
| identity/auth | apps/api/src/lib/authMiddleware.ts, apps/api/src/routes/auth.ts, apps/api/src/services/sessions.ts, apps/api/src/services/passwordResets.ts, apps/api/src/services/emailVerifications.ts, apps/api/src/services/permissions.ts, apps/api/src/services/staffMfa.ts, packages/shared/src/auth.ts, apps/web/src/features/auth | full | declared + text search + LSP | n/a | areas/identity-auth/* |
| billing/subscriptions | apps/api/src/services/quota.ts, billing.ts, subscriptions.ts, entitlement.ts, catalog.ts, simplifyCatalog.ts, wallet.ts, onlineCharge.ts, apps/api/src/routes/billing.ts, charges.ts, packages/shared/src/licence.ts, billing.ts, charges.ts, *.test.ts | full | declared + text search + LSP | n/a | areas/billing-subscriptions/* |
| sync/usage | packages/shared/src/events.ts, sync.ts, apps/api/src/services/syncIngest.ts, apps/api/src/routes/sync.ts, apps/api/src/services/usage.ts, notifications.ts, apps/web/src/features/sync/*, *.test.ts | full | declared + text search | n/a | areas/sync-usage/* |
| admin/owner console | apps/api/src/routes/admin*.ts, apps/api/src/services/admin*.ts, audit.ts, consoleSettings.ts, team.ts, permissions.ts, packages/shared/src/admin.ts, apps/web/src/features/admin | full | declared + text search + LSP | n/a | areas/admin-console/* |
| cases/export (device) | apps/web/src/storage/db.ts, metaDb.ts, backup.ts, apps/web/src/features/cases/*, apps/web/src/features/export/*, apps/web/src/features/photos/*, packages/shared/src/exportCatalog.ts | full | declared + text search | n/a | areas/cases-export/* |
| data model | apps/api/src/db/schema.ts, apps/api/drizzle/*.sql | full | declared | n/a | domain/domain-model.md, area docs |
| integrations | apps/api/src/services/mailer.ts, files.ts, filesNode.ts, qr.ts, apps/api/src/config.ts, apps/api/src/app.ts, server.ts, worker.ts, wrangler.jsonc, docs/DEPLOY-CLOUDFLARE.md | full | declared + text search | n/a | tech/current-architecture.md, tech/integrations.md |

## Files actually read (Phase 1)

| Path | Area |
|---|---|
| apps/api/src/db/schema.ts | data model |
| apps/api/src/lib/authMiddleware.ts | identity-auth |
| apps/api/src/routes/auth.ts | identity-auth |
| apps/api/src/services/sessions.ts | identity-auth |
| apps/api/src/services/staffMfa.ts | identity-auth |
| apps/api/src/services/permissions.ts | identity-auth |
| packages/shared/src/auth.ts | identity-auth |
| packages/shared/src/licence.ts | billing-subscriptions |
| packages/shared/src/billing.ts | billing-subscriptions |
| packages/shared/src/events.ts | sync-usage |
| packages/shared/src/sync.ts | sync-usage |
| apps/api/src/services/quota.ts | billing-subscriptions |
| apps/api/src/services/billing.ts | billing-subscriptions |
| apps/api/src/services/subscriptions.ts | billing-subscriptions |
| apps/api/src/services/entitlement.ts | billing-subscriptions |
| apps/api/src/services/syncIngest.ts | sync-usage |
| apps/api/src/routes/sync.ts | sync-usage |
| apps/api/src/services/adminUserActions.ts | admin-console |
| apps/api/src/services/adminCatalog.ts | admin-console |
| apps/api/src/services/consoleSettings.ts | admin-console |
| apps/api/src/services/audit.ts | admin-console |
| apps/web/src/storage/db.ts | cases-export |
| apps/web/src/storage/metaDb.ts | cases-export |
| apps/web/src/features/cases/repo.ts | cases-export |
| apps/web/src/features/export/generate.ts | cases-export |
| apps/web/src/features/photos/service.ts | cases-export |
| apps/api/src/app.ts | integrations |
| apps/api/src/worker.ts | integrations |
| apps/api/wrangler.jsonc | integrations |

## Freshness check log

| Date checked | Compared against | Files changed | Docs affected | User's decision |
|---|---|---|---|---|
| 2026-10-22 | aa785d90b502cb0e9bf29ec146f63c1ca264f73a | n/a (first run) | n/a | n/a |
