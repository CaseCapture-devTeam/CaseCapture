# Trusted implementation: share a case, paid

- [x] Journey map (spec.md S1-S10), owner decisions by pop-up 2026-11-28
- [x] Real code read first: shareSignups attribution, invite reward (`rewardStmts`, three triggers), e-mail confirmation (two paths), push probes, console Rewards page
- [x] One formula in one place; number table in spec.md
- [x] Additive migration 0059 (`referral_rewards.source`, default 'invite')
- [x] Every money write in the existing guarded batch (settings guards, reward row by id, ledger unique index, balance rebuilt)
- [x] Route tests: paid (3 triggers, owner amount), export before confirm, capped, blocked, duplicate with invite code, never twice, unconfirmed, 0 / off, invite card not counting it, console default / validation / old-tab save
- [x] Unit tests: settings schema, ledger reason, bell wording English + Arabic, console field
- [x] Privacy: the sharer's notices and invite card never contain the colleague's name, e-mail or id (tested)
- [x] Local run (real Node API, scratch DB, HTTP only): sharer balance 0 -> 2000 piasters after the colleague's first export; local data deleted
- [x] code-review on the diff: 4 findings, 2 fixed, 2 listed as follow-ups
- [ ] Full suite vs baseline (see PR)
- [ ] Owner: test on the test site after the developer merges
