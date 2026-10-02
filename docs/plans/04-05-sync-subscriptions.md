# Branch plans 4 + 5: auto-sync, case counting and subscriptions

> Master plan: `docs/PLAN.md`. Accounts (branch 3) are done on `feat/api-auth`. This file covers the next two branches.

## Context

Dentists can now sign in and work offline, but nothing is counted or paid yet. These two branches:
- Turn the free trial and your paid plans into real limits.
- Let dentists upgrade by sending an InstaPay / Vodafone Cash receipt that you approve.
- Keep the server informed through **background auto-sync**, with only anonymous usage and never patient data. That data is what powers your marketing insights.

## Your decisions (from the pop-ups)

| Topic | Decision |
|---|---|
| Case allowance | **Per month**, on monthly and yearly plans alike. A yearly plan simply costs less per month. The allowance renews on each monthly anniversary of the subscription start. The trial is a one-time allowance (default 3). |
| Mid-subscription upgrade | The new plan **starts immediately on approval**, and the unused value of the old plan becomes **extra days** on the new one. The formula is below. |
| Out of cases | Dentists can still create and edit cases, but **exporting shows an "Upgrade or buy extra cases" screen**. You define **extra-case packs** (e.g. +5 cases for X EGP). Pack cases never expire and are used after the monthly allowance. |
| When a case counts | On its **first export**, as you chose earlier. The admin can switch this to "on creation". A case is counted **once, ever**, even if it's exported again. |

**The leftover-value formula:**
- leftover value = price paid × days remaining ÷ total days
- extra days = leftover value ÷ the new plan's daily price

The dentist sees the extra days before paying: "Includes 12 extra days from your current plan".

## Privacy rule applied to sync

The server only accepts a fixed list of fields:
- **For each event:** an event ID, the type, the time, and approved numbers or IDs such as specialty ID, case-type index, formats, photo count and slide count.
- **For each case:** its "fingerprint", keyed by a random case ID.

Any free text (names, complaints, findings, plan values) is **rejected by the server's validation**, so patient data cannot leak, even by accident.

---

## Branch 4 — `feat/offline-sync`

**Device (web)**
- **Outbox:** a table in each dentist's database holding `{id (UUID), type, at, data}`. Every action is saved locally first, so the screen never waits. Events:
  - `case_created`, `case_exported` (formats, slide count, photo count), `case_deleted`, `case_status_changed`
  - `feature_used` (OCR, web page, template, duplicate)
  - `app_opened`
- **Sync engine:** the core lives in `packages/shared` (batching, retry with backoff, idempotent IDs) so the mobile app can reuse it; the web connects it to Dexie. It runs:
  - on app start and when the internet comes back
  - 2 seconds after new activity
  - every 5 minutes while online, and when the tab is hidden
- **Sync indicator** in the top bar: *All synced* / *3 waiting* / *Offline*. It replaces the plain Offline pill.
- **Quota check before export:** a case that has never been counted checks the licence card: this month's used + pending on this device < allowance + extra-pack cases.
  - If allowed: export, and queue a `case_counted` event.
  - If not: show the upgrade sheet (built in branch 5; until then, a simple "You've used your N free cases" screen).
  - A **"N of 3 free cases left" chip** appears on the dashboard and the export screen.

**Server (API)**
- **`POST /v1/sync`** with `{deviceId, events[]}`:
  - Strict validation; unknown fields are rejected.
  - Idempotent inserts (unique event ID); returns the IDs accepted.
  - Returns a **fresh licence card** plus unread notifications.
- **New tables:**
  - `usage_events`: append-only, unique `(user_id, event_id)`.
  - `case_fingerprints`: `(user_id, case_uuid)` unique; specialty, case-type index, status, created, first and last exported, export count, formats, photo count, deleted_at.
  - `quota_ledger`: one row per counted case; unique `(user_id, case_uuid)`; source `trial | plan | bonus`; `period_start`; `overage` flag when two offline devices went over the limit.
- **Licence card v2:** plan (ID, name, billing), features, and quota:
  - limit per month, used this period, period start and end, bonus remaining
  - trial limit and used
  - subscription end, count rule, offline-until, server time
- `getUsage` stops being a placeholder and reads the ledger.

## Branch 5 — `feat/subscriptions`

**Server (API)**
- **Tables:**
  - `plans`: code, name/description in English and Arabic, monthly and yearly price in piasters, cases per month (empty = unlimited), features (JSON: allowed formats, watermark, clinic branding, Drive backup, templates, max devices, priority support), badge, sort, active.
  - `packs`: English/Arabic name, cases, price, active, sort.
  - `subscriptions`: user, plan, billing, status (`active | scheduled | expired | cancelled`), start, end, price paid, extra days, source request. Full history is kept.
  - `payment_requests`: kind `plan | pack`, plan or pack, billing, amount, method `instapay | vodafone_cash`, unique reference code (e.g. `CC-7F3K2`), sender phone, transaction ref, receipt file, status `pending | approved | rejected | cancelled`, admin note, decided by/at.
  - `files`: owner, MIME type, size, SHA-256, storage key. **Storage:** a local folder now, Cloudflare R2 later, behind the same interface.
  - `bonus_credits` and `notifications`: in-app, pulled with sync.
- **Endpoints:**
  - `GET /v1/plans` (active plans and packs plus payment instructions from settings).
  - `POST /v1/payment-requests` (multipart with a **mandatory receipt**: JPG/PNG/WebP/PDF up to 8 MB, checked by its real file type).
  - `GET /v1/payment-requests` (history) and `GET /v1/subscription` (current, scheduled and history).
- **Approval logic** (one transaction, audited):
  - **Plan upgrade:** ends the current subscription now, creates the new one with the converted extra days, and resets this month's period.
  - **Renew, same plan or a cheaper plan:** if the dentist still has cases left this month, it is queued to start when the current one ends (they lose nothing). If all the monthly cases are already used up, see "Renewing when the cases are used up" below.
  - **Pack:** adds bonus cases.
- **Renewing when the cases are used up** (owner decision, no question asked to the dentist):
  - **The rule, in plain words.** A dentist on a monthly plan who has used all of this month's cases and renews does not have to wait. The moment the owner approves the payment, the old subscription ends, the new one starts right then with a full new set of cases, and the new period (30 or 365 days) is counted from that moment. Nothing from the old period is carried over (no unused days are added).
  - **If cases are left,** nothing changes: the renewal waits for the current period to end, so the dentist loses nothing they paid for.
  - **What counts as "used up".** The current subscription is billed monthly; its plan has a limit (unlimited plans are never used up); the plan's own cases counted in the current month have reached that limit. Extra-pack cases and wallet credits do not count: the dentist is renewing because the plan's cases ran out. A yearly subscription is never renewed early (it still holds paid months), and neither is a subscription that still has more than 7 days left after this month's allowance (for example an upgraded plan with many extra days: a fresh month of cases is coming anyway).
  - **Same for a cheaper plan or switching monthly/yearly on the same plan.** An upgrade keeps its own rule (starts now, leftover value becomes extra days).
  - **When it is decided.** At approval time, from fresh data, in the same all-or-nothing database write that creates the subscription. That write also checks that no case was charged, and the plan limit was not edited, since it was read; if one was, nothing is written and the decision is made again.
  - **Queued renewals behind it** keep their order and length and simply move to follow the new period.
  - **A renewal that is already paid and waiting starts when the cases run out (monthly and yearly pool).** If the dentist renewed while cases were left, the renewal waits in the queue. The moment the plan's last case is counted (a monthly plan's cases, or the whole yearly pool), the waiting renewal starts: the old subscription ends then, the new one gets a full new set of cases, and the renewal after it moves up behind it. This happens inside the same request that counts the last case (a charge from the app or a sync), so the licence card the app receives already shows the new cases and the app never meets a "0 left" while a paid renewal waits. The renewal starts one millisecond after the last case, so that case does not count again in the new period. The same "used up" definition and the same 7-day protection for upgraded plans apply. A case that arrives when the plan is already used up and a renewal waits is charged to the renewal, never to an extra pack or the wallet.
  - **Two requests at the same moment** (a charge and an approval, two charges, a sync and a console action): every step that decides from the dentist's subscriptions first reads a short "fingerprint" of them and writes only if it is unchanged; a request that was overtaken writes nothing and decides again from the new state, at a later moment than before. The result is always one subscription in force, no hole, no paid case lost or counted twice.
  - **What the dentist and the owner see.** The checkout says "Your new month starts as soon as we confirm your payment, with 15 new cases" or "Starts on 30 Oct, when your current month ends. You still have 3 cases until then." The Requests queue tag says "Starts now (cases used up)" or "Starts <date>" for what approving does right now; the request itself keeps the preview from when it was made. The approval notice and email describe what really happened, even if the dentist used their last case after asking.
  - **Records.** The old subscription is stored as cancelled with reason `renewed_early` and ends at the approval time; the audit entry says `renewedEarly: true`. No database migration was needed.
  - **Owner-granted plans** (console "Give a plan") do not use this rule: by default they replace the current plan at once, or are queued only when the owner chooses "queue".
- **Notifications:** the admin gets an email plus an in-app notice for every new request; the dentist gets an email plus an in-app notice on approve or reject (with the reason).
- **Minimal admin API and page** at `/admin/requests`: a pending list with receipt viewer, Approve, and Reject with a reason. It's needed so the flow can be tested end to end; the full dashboard comes in branch 6.
- **Dev seed:** two sample plans (Basic 20 cases/month, Pro unlimited), one +5 pack, and sample InstaPay/Vodafone Cash details. All of these become editable in branch 6.

**Device (web)**
- **Subscription page** (`/subscription`, linked from the rail/menu and from the trial chip):
  - A current-plan card: trial "2 of 3 cases left", or plan, billing, start/end, days left, a usage bar for this month and bonus cases.
  - Actions: **Upgrade**, **Renew**, **Switch monthly/yearly**, **Buy extra cases**.
  - A plan comparison grid with a monthly/yearly toggle showing the saving %.
- **Checkout sheet (3 steps):**
  1. **Summary:** the price, plus any extra days from the current plan.
  2. **Pay:** InstaPay / Vodafone Cash tabs, copy buttons, QR code and the reference code.
  3. **Receipt:** a required upload with preview, the transaction ID and sender phone, then **Submit**.
  - If the dentist is offline, the request is saved and sent automatically when back online, shown as "Waiting to send".
- **Request history:** status badges (Pending / Approved / Rejected + reason) and a receipt preview.
- **Upgrade sheet at export:** when out of cases, it offers "Upgrade plan" or "Buy +5 cases".
- **Plan features applied to exports:** allowed formats (a format a plan doesn't include shows a lock and an upgrade hint), watermark, and clinic branding.
- **Notification bell** in the rail, with the approved/rejected messages.

## How it's built (Opus plans and reviews, Sonnet builds)

- **Branch 4:** Sonnet agent A (shared sync core + API) → Opus reviews privacy and idempotency. Then Sonnet agent B (web outbox, events, indicator, quota gate) → Opus reviews and tests in the browser.
- **Branch 5:** the same pattern, API first, then web. Opus reviews the approval maths and the security of receipt uploads.
- Each branch comes with its own commit and your plain-language checklist. **Nothing is merged without your test.**

## Verification

- **API tests:**
  - A repeated sync batch is counted only once.
  - Free text in events is rejected.
  - Quota maths: trial, monthly reset, bonus order, and an overage flag when two offline devices exceed the limit.
  - Upgrade conversion maths, with real numbers checked.
  - A renewal is queued when approved before expiry.
  - Receipts: type and size checks, and a request without a receipt is rejected.
  - Only admins can approve.
  - Notifications are created for both sides.
- **Web tests:** outbox retry and backoff, the quota gate (offline allowed/blocked, pending counts), and the conversion preview.
- **Browser, full journey:**
  1. New dentist: create 3 cases and export them (the chip counts down).
  2. The 4th export is blocked and the upgrade sheet appears.
  3. Request the Basic plan with a receipt.
  4. As admin, approve it.
  5. The dentist gets a notice and the limit becomes 20/month.
  6. Go offline, export, come back online: synced once.
  7. Buy a +5 pack.
  8. Upgrade to Pro mid-month: the extra days appear.
  9. Check it all in Arabic, dark mode and on a phone.
