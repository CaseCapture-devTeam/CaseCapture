# Assumptions Register

> **Last updated:** 2026-10-22
> **Purpose:** Single list of everything still needing attention. NOT an onboarding doc, and never
> linked from CLAUDE.md / AGENTS.md, though the root README may link it from open risks.
> Committed: it's the audit trail for docs that are themselves committed.

| ID | Item | Flag | Confidence | Impact if wrong | Source | Who can confirm | Why parked | Resolution / next step |
|---|---|---|---|---|---|---|---|---|

## Resolved

| ID | Item | Resolved to | By whom | Date |
|---|---|---|---|---|
| A-1 | Distinction between owner, admin and staff roles | Owner = all permissions, cannot be suspended; staff roles have configurable permissions; 'user' = dentist. | recon | 2026-10-22 |
| A-4 | 7 anonymous event types are the only sync payload | Confirmed: `app_opened`, `case_created`, `case_exported`, `case_counted`, `case_deleted`, `case_status_changed`, `feature_used`. | recon | 2026-10-22 |
| A-6 | Patient data never reaches server | Confirmed: no case-content endpoint; sync accepts only 7 strict anonymous event types. | recon | 2026-10-22 |
| A-7 | 134 test files / 0 TODO/FIXME markers | Contradicted: actual count is 331 test files and 16 TODO/FIXME markers in apps/packages. | recon (grep) | 2026-10-22 |
| A-2 | Wallet/credits pay-as-you-go track is live or experimental | Confirmed live: credits/wallet is enabled for users. | user (owner) | 2026-10-22 |
| A-5 | Production environment is config-only; only preview is deployed | Confirmed: only preview is deployed; production environment is not live yet. | user (owner) | 2026-10-22 |
| A-9 | Separate Cloudflare Pages front door vs Worker ASSETS | Confirmed: prod and preview GitHub Actions pipelines are configured but not currently used; Worker ASSETS is the active path. | user (owner) | 2026-10-22 |
| A-3 | Quota logic mirrored correctly between server SQL and shared licence math | Confirmed: server `chooseCharge`/`chargeChoiceSql` and device `nextChargeSource` both order trial → plan → bonus → wallet → blocked. `canCountCase` is a simpler create-gate check that omits wallet. | recon | 2026-10-22 |
| A-8 | Default trial size and offline grace days in fresh seed | Fresh migrated+seeded DB: trial_cases=1 (migration 0008 overrides seed's 2), count_rule='export', offline_grace_days=14. Code fallback if no row: trial_cases=2. | recon | 2026-10-22 |
| A-10 | Full canonical permission matrix per staff role | Discovered: 7 staff roles, 19 permissions, owner-only `team.manage` + `users.delete`, defaults in `DEFAULT_ROLE_PERMISSIONS`. | recon | 2026-10-22 |
