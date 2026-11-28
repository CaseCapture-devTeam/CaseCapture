# Share a case, paid

Owner's decision, 2026-11-28 (through the pop-up, all recommended options): when a colleague joins CaseCapture from a case a dentist shared,
the sharing dentist gets free cases, like the invite reward.

| Question | Owner's choice |
|---|---|
| When is the sharer paid? | At the same moment as invites (today: the colleague's first export), and only once the colleague's e-mail is confirmed |
| How many free cases? | 1 (console setting, 0 = off) |
| Monthly limit | One shared limit for invites and shares (today 10 per dentist per month) |
| Does the newcomer get a gift? | No, only the sharer |

## Stories

| # | Story | What happens |
|---|---|---|
| S1 | Dr A shares a case. Dr B opens it, signs up from it, confirms the e-mail, exports a first case | Dr A: +1 free case in the balance; bell and phone notice "A colleague who joined from your shared case exported their first case. You got 1 free case!". No name. |
| S2 | Dr B exports before confirming the e-mail | Nothing at the export. Paid the moment the e-mail is confirmed. |
| S3 | Owner chose "on sign-up" | Paid when Dr B confirms the e-mail (never for an unconfirmed account). |
| S4 | Owner chose "first payment" | Paid when Dr B's first payment is approved (or at the confirmation, if the payment came first). |
| S5 | Dr B also used Dr C's invite code | Only Dr C's invite pays. Dr A gets nothing. One reward per new colleague. |
| S6 | Dr A already earned the monthly limit (invites + shares) | Nothing paid; the reward row says "cap". |
| S7 | The owner stopped Dr A from inviting | Nothing paid; the row says "blocked". |
| S8 | Owner sets 0, or switches invites off | Nothing paid. |
| S9 | Dr B confirms again, exports again | Nothing more. |
| S10 | The owner saves Rewards from an old console tab that does not know the new field | The stored number stays (an owner's 0 is never switched back on). |

## One formula

`sharer gift (piasters) = shareCredits × price per case on the day it is paid`, written once in `rewardStmts` (apps/api/src/services/referrals.ts).

| Where the number appears | Must equal |
|---|---|
| `wallet_ledger` bonus row, reason `referral:sharer:<colleague id>` | the gift |
| `users.wallet_balance` of the sharer | previous balance + the gift (rebuilt from the ledger in the same batch) |
| `referral_rewards` row (`source` 'share') | inviter_amount = the gift (0 when held), invitee_amount = 0 |
| Bell notice `referral_reward` role 'sharer' | credits = shareCredits, amount = the gift |
| Licence card "gifts earned" | counts it (reason `referral:` is a gift) |
| Invite card "joined" / console invite counters | do NOT count it (invites only) |
| Monthly limit | counts it (all paid rows of the dentist) |

## Not in this change (follow-ups)

- The console invites log and Overview KPI list invites only; share rewards are not listed yet.
- On the licence-card gift list a share gift gets the neutral "A colleague joined" line when its bell notice is not on the device (a new gift kind would break older apps). Invite gifts from the card get the same line.
