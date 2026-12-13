# Round 3: what changed, and how to test it

Everything below is on the **test site** (casecapture.pages.dev). Nothing is on `main`. Built and checked on 2026-10-07 from
your notes of that day. Use made-up cases, not real patients.

Pictures of every new screen: `docs/round-3-preview/` (14 pictures) and `docs/patient-page-preview/` (12 pictures: phone, PC,
Arabic, dark mode).

## 1. Your admin account is the Console only

| What you asked | What it does now |
|---|---|
| "As admin, Back to app takes me to the normal user view: remove this" | A staff account (owner, manager, support …) never sees the dentist app. After login you land on **Overview**, which starts with **What the numbers say**. Any dentist address (Home, Cases, Settings …) sends you back to the Console |
| "Take care how to log out from the admin dashboard" | Top right: your name opens a small menu with **Log out**. The side menu also ends with **Log out** (on a phone: open the menu, it is at the bottom). On a phone the same menu holds the language and light/dark buttons |

Test: log in with your admin account → Overview. Type `/cases` after the site address → you are back on the Console. Log out
from the name menu, log in again, log out from the side menu.
Good to know: with this account you can no longer make cases. To work as a dentist, use an ordinary dentist account.

## 2. Treatment journey: remove any stage

1. Open a case → **Treatment journey** → the "…" of a built-in stage (for example "Delivery & polish") → **Remove stage** → confirm.
2. A small message "Stage removed" appears with **Undo**: tap it, the stage is back with its steps and ticks.
3. Remove it again, then tap **Add stage**: the first group is **Bring back a removed stage**. It comes back empty.
A removed stage is gone from this case's files and from the patient page; the specialty template itself is not changed.

## 3. Team cases

| What you asked | What it does now |
|---|---|
| "Invite a colleague has no field to type his name" | **Invite a dentist on CaseCapture**: type two letters of the name, pick the dentist, choose what they may do, **Invite**. They are on the case at once, get a bell notice, and the case is in their **Shared with me** with no link |
| "Why is a link mandatory?" | It is not any more. The link is now the second way, **"Not on CaseCapture yet? Send a link"**, for people who still have to sign up |
| "Remove 'colleagues can find me by name'" | Removed. Every active dentist can be found by name (only name, specialty and governorate are shown) |
| "For each colleague, select or deselect the stages he can edit, or view only" | Under each colleague: **Can edit / Can only view**, and a tick list **Stages … can edit**. Ticked = they tick steps and add photos there. Not ticked = they only see it (they can still comment and suggest). Saved as you tap |
| "A button in this tab that takes the lead to the detailed sharing page" | Treatment journey now has **Team page** beside "Patient page" (with the number of new things), or **Share with colleagues** when the case is not shared yet |
| "Shared with me should show the picture of the case" | The cards now have the case's cover picture and photo count, like your own cases |

Test with two accounts on two devices:
1. Lead: open a case → Treatment journey → **Share with colleagues** → share it → type the colleague's name → pick → **Invite**.
2. Colleague (already logged in on their phone): within about 20 seconds the bell shows "Dr … added you to a shared case" and the
   case is in **Cases → Shared with me**, with its picture. No link was sent.
3. Lead: in the same window tick one stage for the colleague. Colleague: reload the case; only that stage has "Add photo".
4. Colleague's second device (for example the PC): the card first says **"Almost ready"**; open the app on the phone again (or
   let the lead open the case) and it opens by itself on the PC.
5. Someone who is not on CaseCapture: use "Not on CaseCapture yet? Send a link" and WhatsApp, as before.

How it stays private (short): the case is still locked on the lead's device and our server still cannot read it. Each device has
its own lock; the lead's device hands the case key to the colleague's devices in a sealed form that only those devices can open.
This is the same kind of promise WhatsApp makes. A link remains for anyone who wants nothing to pass through us.

## 4. The patient page

| What you asked | What it does now |
|---|---|
| "Let the lead choose whether the specialist's name shows" | Switch **Show the specialists' names** in "Your patient's page", off by default |
| "The Your plan part has no benefit: remove it" | Gone. "What we found" stays. What is planned for a tooth is inside that tooth's story |
| "Link the tooth chart to the progress and the first situation; make it nice and interactive; tell the patient what is done and what remains" | A progress ring ("3 of 7 steps done") with an encouraging line; **Your mouth**: both arches drawn as a real mouth that fits a phone (no sideways scrolling), with three views: **At the start**, **Today**, **The plan**; tap a tooth and its story slides up: what we found, what is done, what is still to do, its photos; **Done so far / Still to do** with counts; then **Step by step**, with finished stages folded and tooth numbers on the steps |

Test:
1. Take a case that has the planned-treatment tooth chart filled and a few steps ticked (teeth on steps help: the pencil beside a
   step). Open **Patient page** → look at the preview → Create (or Update).
2. Open the patient's link on a phone. Tap **At the start / Today / The plan**. Tap a coloured tooth, read its story, tap **Close**.
   Tap a tooth number under a step. Open a folded finished stage.
3. Tick another step in the case, update the page, reload the link: the ring and the tooth change.
The page still has no program code inside it (same safety as before), works in WhatsApp's browser, in Arabic and in dark mode.
One-time effect: every patient page made before today shows "changes not sent yet" once; **Update** sends the new design under
the same link.

## What I checked myself on this PC

Real server code and throwaway accounts, PC size and phone size, English and Arabic: the Console landing and both ways to log
out; remove / Undo / bring back a stage; invite by name with three browsers (the lead, the colleague's two devices) plus a
stranger who sees nothing, and a check that the case key never appears in anything sent to the server; the stage ticks; the Team
page button; the pictures on the shared cards; the patient page in a fresh phone browser.
Automatic tests: shared, server and app suites all pass.

## What only you can check

- Real phones and real WhatsApp for the patient page and for the link invite.
- The Arabic wording of the new sentences (say which ones sound wrong).
- Whether the mouth map reads well for YOUR patients: if a view or a word confuses them, tell me which.

## Still open

| Decision | Recommendation |
|---|---|
| Merge to `main` | After you test rounds 2 and 3 and Team cases; say "merge" |
| Cloudflare plan before launch | Decide together with the launch date (shared cases are stored there) |
