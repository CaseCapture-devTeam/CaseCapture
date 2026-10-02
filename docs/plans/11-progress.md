# Branch 6 `feat/growth-extras` - progress

Plan: C:\Users\user\.claude\plans\1-you-have-a-pure-hollerith.md (Branch 6). Update the checkboxes as work lands.

## A. Invite a colleague - server + shared
- [x] Migration `0007_referrals` (users.referral_code unique + referred_by, referral_rewards, notification type `referral_reward`, unique index on referral bonus rows)
- [x] Shared: `engagement.referrals {enabled, inviterCredits, inviteeCredits}`, `checklist`, `monthlySummary`; `referral.ts` (code alphabet, DTOs); register schema `ref`
- [x] `services/referrals.ts` (codes, inviter lookup, `getReferral`, `referralRewardStmts` inside the approval batch, console info/KPI)
- [x] `GET /v1/referral`, register stores `referred_by`, user detail `referral`, overview `referrals`
- [x] API tests `routes/referrals.test.ts` (16, incl. concurrent approvals, switch off, permissions)

## A. App + console
- [x] Register page `?ref=` + friendly line
- [x] Invite card (Dashboard + Plans), copy/share/WhatsApp, celebrate on `referral_reward`
- [x] Console: user detail "Invited by", Overview KPI, Engagement tab switch + numbers

## B. Checklist (device-only)
- [x] `checklistState` + tests, Dashboard card, dismiss per user

## C. Monthly summary (device-only)
- [x] `monthSummary` + tests, Dashboard card, share text, dismiss per month

## D. Owner console tap targets
- [x] pointer-coarse fixes (list in the task)

## E. Strings + verify
- [x] EN/AR strings, i18n parity green
- [x] Verify: npm test, typecheck, eslint, one vite build

## Done: everything above. Verified: npm test (api 424, shared 136, web 675), typecheck, eslint 0 errors, one vite build.

## Not done / notes
- Not checked in a browser (none requested).
- Checklist card is shown only while the dentist has fewer than 3 exported cases (so veterans are not nagged); step 4 uses a new optional case field `sharedAt` set on download/share/open.
- Dexie v4 adds an index on photos.createdAt (monthly summary counts photos without loading pictures).
- Apply D1 migration `0007_referrals` (preview/prod) BEFORE deploying (it rebuilds the `notifications` table like 0006).
