# Trusted implementation: the sorter learns from users

- [x] Journey map (spec.md S1–S10), owner decisions by pop-up 2026-11-27 (plan + privacy line)
- [x] Real code read first: device learn/share/decide, server sorter service + model, route, schema, Console card
- [x] One formula in shared code; number table in spec.md
- [x] Additive migration (0058, nullable column)
- [x] Unit tests: extras, strict schema, gate on/off, too few dentists, careless dentist, repeatable
- [x] Route/server tests: extras stored only with their version; 12 dentists → kinds ON; 4 dentists → waiting "dentists"; nightly repeatable; stored columns pinned
- [x] Device tests: silent yes once, with extras; moved / unsure skipped; switch off sends nothing; shared brain used only for ON kinds
- [x] Cost measured: ~2 s CPU at full size
- [ ] Full suite + typecheck + lint + knip + jscpd vs baseline
- [ ] Replay in the real app (local): many test dentists with the owner's consented photos, sort, correct, export, nightly job, Console card, phone + PC, Arabic + English; delete test data after
- [ ] security-review + code-review on the diff
- [ ] Evidence to the owner; PR for the developer (privacy paragraph must be pasted into Settings → Legal by the owner)
