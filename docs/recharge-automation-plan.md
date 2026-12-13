# Recharge without typing: the plan (not built yet)

Written 12 October 2026 from the owner's request. Nothing here is built; it waits for his answers at the end.

## What the owner asked

Make paying for credits easier and more automatic: the dentist attaches the payment screenshot; the app reads it (OCR) so nobody has to
type a transaction id; the app tells the dentist how to get that screenshot from each payment app; the system approves at once when it is
sure, and holds for the owner when it is not; every rule is a switch in the Owner Console.

## What exists today

A recharge is a request: amount, method (InstaPay, Vodafone Cash), our reference code, the sender's phone, a typed transaction id, an
optional screenshot. A console person approves or rejects it by hand; credits land on approval. The app already has a text reader (OCR)
that runs on the device, offline, for photos; it can read a screenshot the same way, so the picture is read on the phone before it is sent.

## The flow proposed

1. **Attach** (one tap): "Add the payment screenshot". Under it, one line per app: "InstaPay: open the transaction → Share → Save as
   picture" / "Vodafone Cash: My transactions → the payment → Share screenshot" (exact wording checked on the real apps before release).
2. **Read on the device**: the text reader pulls out the amount, the date and time, the transaction id or reference, the receiving phone
   or account name and the sender's phone when they are printed. The fields are **pre-filled and editable**; nothing is mandatory to type.
   If the picture cannot be read, the dentist can still type the id (today's path).
3. **Send**: the request goes up with the picture and the read fields.
4. **Decide on the server** with switchable checks ("smart concepts"), each on/off and with its own threshold in the Owner Console:
   - amount read equals the request's amount;
   - our reference code or the clinic's receiving number appears in the picture;
   - the transaction id was never used before (by anyone);
   - the picture is not a copy of one seen before (a fingerprint of the bytes), and not an obvious edit (the text reader's confidence
     and the layout of the known apps);
   - the payment time is within N hours of the request;
   - the sender's phone matches the account's phone;
   - the dentist's history: first payment of a new account is always held; after K approved payments, auto-approve is allowed;
   - an amount above X is always held.
   All checks pass → **approved at once**, credits land, the owner sees it in a list "Approved automatically" with a one-tap undo for
   N days (undo takes the credits back if unused, or marks the account). Any check fails → **held**, with the reasons shown to the owner
   next to the picture, so his decision takes seconds.
5. **Console options** (Settings → Payments): auto-approve on/off per method; the thresholds above; "hold the first payment of a new
   dentist"; "hold above X EGP"; daily auto-approve cap per dentist; the undo window; and a dry-run mode that only labels what it would
   have done, so the owner can watch it for a week before trusting it.

## What it costs and what it risks

- The text reader runs on the device: no cost per picture. The server does small checks only.
- Risk: a forged screenshot that passes every check. The caps (first payment held, amount cap, daily cap, undo window) bound the loss
  to a known small amount; the dry-run week shows the real false-approve rate before money depends on it.

## Questions for the owner (pop-up)

1. Which payment apps to support first: InstaPay and Vodafone Cash only, or also Etisalat Cash, Orange Cash, WE Pay, bank transfers?
2. Auto-approve: start in dry-run for a week, or live at once with the caps?
3. The caps: hold the first payment of every new dentist? hold above which amount? daily cap per dentist?
4. Undo window for automatic approvals: 24 hours, 3 days or 7 days?
