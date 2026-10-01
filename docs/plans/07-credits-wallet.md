# Branch 7 plan: pay-as-you-go credits and the reuse guard

> Owner decisions from 2026-09-30. Builds on branch 5 (subscriptions) and 6a/6b (Owner Console).

## What the dentist gets

Two ways to pay, chosen on the Subscription page:

| Path | How it works | Best for |
|---|---|---|
| **Monthly plan** (exists today) | Fixed number of cases each month | Busy clinics |
| **Pay as you go** (new) | Top up a wallet. Each case costs **5 EGP** when first exported. Credit **never expires**. | Occasional users |

- **The free trial cases are always used first.**
- **Plan and wallet together:** a dentist on a plan who runs out of monthly cases carries on from the wallet automatically, if the wallet has credit. This replaces the "extra-case packs".
- **Bonus on bigger top-ups**, with the tiers set by the owner. Example: pay 100 → get 110, pay 250 → get 290, pay 500 → get 600.
- **How to top up:** same as upgrading today. The dentist sends an InstaPay or Vodafone Cash receipt, the owner approves, and the credit is added. Both sides are notified.

## The reuse guard: one paid case = one patient

This applies to **both** credits and plans, because the same loophole exists in plans today.

1. **Patient lock.** After the first paid export, the patient name and file number can't be changed. For a new patient, the dentist uses **"Duplicate as new case"**.
2. **Photo check, done on the device.** At each paid export the app saves a tiny "fingerprint" of every photo. At the next export it compares:
   - If only some photos changed (fixes, extra shots), the re-export is free.
   - If **most photos were replaced** (more than half by default), the app says: *"This looks like a new case — it will use 1 case (5 EGP)."* The export is charged, and the owner sees a **"reused case"** flag.
3. **30-day free window.** Re-exports are free for 30 days after the paid export. After that the case is "closed", and the next export is a new charge.

**Privacy:** photos and fingerprints never leave the device. The server receives only case id, charge number and reason (first / window expired / photos replaced).

## How it works offline (updated: a new case is authorised online)

- **A new case needs the internet for a moment.** Exporting a NEW case (a new charge cycle: the first paid export, a new cycle after the free window, or a replaced-photos cycle) first calls `POST /v1/charges`. The server takes the allowance (free trial case, plan case, extra pack case or wallet credit, in that order) in one guarded step, answers with a fresh licence card, and only then does the app generate the file.
- **No offline spending at all** (trial, monthly plan and credits alike). Offline, the app shows "Connect to the internet for a moment to use a credit" with a Retry button; nothing is exported and nothing is charged.
- **Editing and free re-exports** (same cycle, inside the free window) stay fully offline.
- **Safe to retry.** The call is idempotent per (dentist, case, cycle): a network failure after the server charged is repeated safely and takes nothing twice. The server also applies the free window itself: if it knows the cycle was charged more than the window ago, it charges the next cycle.
- **Nothing covers it:** the server answers `402 no_allowance` and the app opens the "out of cases" dialog (Recharge / See plans). No overage row is written and the wallet can never go below zero.
- **Old app versions** may still sync queued `case_counted` events: each is accepted once and charged only if an allowance exists; otherwise it is recorded as a flagged overage (the wallet is never taken below zero). New app versions send no `case_counted`.

## Owner Console additions

- **Settings → Credits:**
  - Pay-as-you-go on or off
  - Price per case (default 5 EGP)
  - Bonus tiers
  - Free re-export window (default 30 days)
  - Photo-change threshold (default 50%)
- **Top-up requests** appear in Payment requests, alongside upgrades.
- **User detail:**
  - Wallet balance and full history (top-ups, bonuses, charges)
  - A manual adjustment with a reason, recorded in the audit log
  - Count of reused-case flags
- **Overview:** top-up revenue, total wallet credit held, and dentists with most reuse flags.

## Dentist screens

- **Subscription page:**
  - Two path cards
  - A wallet card showing the balance and "≈ N cases left"
  - A top-up dialog showing each tier's bonus
- **Export step:**
  - A clear line such as "Uses 1 case (5 EGP)" or "Free re-export until 30 Oct".
  - The reuse warning dialog.
  - Patient fields show a lock with "Duplicate as new case".
- **Home and case list:** a small wallet chip.

## Technical outline (for the record)

- **Money:** integer piasters.
  - Table `wallet_ledger` holds: top-up, bonus, charge, adjustment and refund entries.
  - A cached `wallet_balance` column on the user, updated under a row lock.
  - `payment_requests` gets `kind: 'upgrade' | 'topup'`.
- **Sync event `case_charged`:**
  - Fields: case fingerprint, charge cycle, reason enum, source (`trial` / `plan` / `wallet`).
  - Idempotent per case and cycle, and it extends today's `quota_ledger`.
- **Device side:**
  - A perceptual photo hash (64-bit), stored next to the case in the dentist's own database.
  - Comparison uses Hamming distance.
- **Licence card v3** adds wallet balance and credit settings.
- **Tests:**
  - Ledger maths and tier bonus
  - Idempotent charging
  - Negative-balance protection (never below zero)
  - Reuse detection threshold
  - Patient lock
  - Online-authorised charging (no offline spending)

## Build order

One branch, `feat/credits-wallet`, built in this order:
1. Server: ledger, top-ups, settings, charging and admin screens.
2. App: wallet, export charging, reuse guard and screens.
3. Opus review and browser test.
4. Your test checklist. **Nothing is merged without your test.**
