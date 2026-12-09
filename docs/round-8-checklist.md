# Round 8: pen first, phone notifications, the smart tooth pop-up: how to test it

Everything below is on the **test site** (casecapture.pages.dev, build 5e1ec1e). Nothing is on `main`. Built and checked on 2026-10-08
from your decisions of that day. Database update 0028 is applied to the test database. Use made-up cases, not real patients.

Pictures: `docs/round-8-preview/` (13 pictures).

## 1. Photo viewer in the web page: the pen is first

| What you asked | What it does now |
|---|---|
| "Make the default tool the pen, keep the gesture to zoom on phones and tablets" | Open any photo in the exported web page (or a shared link): the **pen is already selected**, so one finger draws at once. **Two fingers still zoom and move** the photo on a phone or tablet at any time, whichever tool is selected. On a PC the mouse wheel zooms. The tools are now in this order: Pen, Move, Highlighter, Laser |

**Test:** export a case as a web page, open it on your phone, tap a photo, draw with one finger, zoom with two fingers, draw again.

## 2. Notifications on the phone for team cases

| What you asked | What it does now |
|---|---|
| "Comments in the team page should be real pushed notifications, to appear on the other dentists' phones, not only inside the app" | Every team event now reaches the phone as a real notification, **even when CaseCapture is closed**: a comment, a mention, "it's your turn", a step ticked, a photo added, a suggestion, being added to a case or removed from it. Tapping the notification opens that case (a mention opens that stage's comments) |
| Your choice: ask "when they first share or open a team case" | A card **Get notified on this phone** appears on the team page (Overview) and in "Team on this case". **Turn on notifications** → the phone asks once → done. **Not now** hides the card for 30 days |
| | Settings → Profile & branding → **Notifications on this phone**: the switch for this device. Each device is switched on its own (your phone and your laptop are separate) |

What a notification says: only **who did something on a shared case** ("Dr Karim commented on a shared case."). Never a patient name, a tooth,
a stage name or the comment itself. Signing out on a phone stops its notifications.

**How to test (two phones, two accounts):**
1. Phone A (the lead): open a shared case → tap **Turn on notifications** → allow.
2. Phone B (the colleague): open the same case → turn it on there too.
3. Close CaseCapture on phone A. On phone B write a comment. Phone A should show the notification within a few seconds. Tap it.

**Important for iPhone and iPad:** Apple only allows notifications for an app that is **added to the Home Screen**. In Safari the card says
"Add CaseCapture to your Home Screen first" and shows the steps; after that, open CaseCapture from the Home Screen icon and turn
notifications on there. Android phones and PCs (Chrome, Edge) work straight from the browser.

**What I could not test:** a real notification arriving on a real phone. My test browser on this PC cannot receive them. Everything
around it is tested (the server's side with the official test examples of the standard, the card, the switch, the wording in both
languages, sign-out), but the first real proof is your two-phone test above. If nothing arrives, tell me which phone and browser.

Two more things to know:
- When the app is open and in front, there is no pop-up from the phone; the bell inside the app updates at once instead.
- A phone that already had CaseCapture open must take this update first (the app does it by itself, or shows "Refresh"); only then
  can it show notifications. On the live test site I checked that the app's background part installs correctly with the notification
  part inside it.

## 3. Both tooth charts: a smarter pop-up (your choice "C + D together")

| What you asked | What it does now |
|---|---|
| "Crown, bridge abutment and bridge pontic are not the daily words… make the main thing the specialty" and then "more creative, smarter, as simple as possible" | Tap a tooth. The first screen thinks for you, top to bottom: **On this tooth** (what it already has, tap to remove) → **Suggested for this tooth** → **You use most** → **Search** → **Browse all by specialty** |
| Suggested for this tooth (treatment plan) | Comes from what you **recorded** on that tooth in Clinical records. Deep caries → Root canal, Restoration. Missing → Implant, Bridge, Denture. A defective bridge → New bridge. Peri-implantitis → treat it. Each chip says why underneath. One tap adds it. For several teeth it suggests only what fits all of them |
| Clinical records chart | The same screen, with **Common in (your case's specialty)** instead of suggestions |
| You use most | Learns from your own cases on this device (it also read your existing cases once), so your daily choices rise to the top |
| Search | Type a few letters in English or Arabic ("impl", "زرع", also everyday words such as "filling", "bleaching", "loose"). While you type, the search box stays at the top and the results are under it |
| Browse all by specialty | Nine big tiles: Prosthodontics, Restorative, Endodontics, Periodontics, Implant, Surgery, Orthodontics, Children, Other. Your case's specialty comes first and is highlighted. Tap a tile → its items → its kinds |
| "Prosthodontics: Crown + one Bridge item" (your choice) | Prosthodontics holds Crown, **Bridge**, Veneer, Onlay, Post & core, Denture… **Bridge** is one item; it then asks **Abutment (supporting tooth)** or **Pontic (replaced tooth)** |

The page never jumps when you tap a tooth, and Back / Escape go one step back at a time.

**Test:** in Clinical records mark tooth 16 "Caries, deep" and tooth 46 "Missing". Go to Treatment plan, tap 16, then 46: look at the
suggestions. Type "impl" in the search. Open Browse all by specialty → Prosthodontics → Bridge → Pontic. Do the same on a phone in Arabic.

Things to know:
- Nothing already saved changes. In the lists, the files and the patient page a bridge tooth is still written "Bridge abutment" or
  "Bridge pontic" (that is what makes the bridge drawing and the old cases keep working). Only the choosing is simpler. If you also want
  those printed words changed, tell me which words you prefer.
- The reason under a suggestion is the finding's short name ("Caries · deep"), not a sentence.
- "You use most" is per device for now; it is not copied to your other devices.

## Things I changed myself while checking (tell me if you disagree)

- The specialty tiles are 3 across everywhere (at 4 across the word "Prosthodontics" did not fit its tile on a PC).
- While you type in the search, the box moves to the top with the results under it (before, the results pushed the box down under the
  keyboard on a phone).
- On the Clinical records chart, "Common in Prosthodontics" shows one **Bridge** chip instead of "Bridge abutment" and "Bridge pontic".
- The plan option "Peri-implantitis treatment" was shown short as "Implant · peri-implantitis", which read like a problem, not a treatment.
  It now reads "Implant · treat peri-implantitis".
- Two small faults I found in the notifications and fixed: in one situation (the app's start running twice in a row) the card never
  appeared; and on a brand-new phone, where the app needs up to a minute to settle after the first opening, **Turn on notifications**
  gave a plain "could not turn on". It now waits, and if the phone is still not ready it says "CaseCapture is still getting ready on
  this phone. Try again in a minute."

## Please review

- The Arabic names of the nine specialty groups and of the Bridge texts ("دعامة (السن الحامل)", "وسيط (السن المعوَّض)").
- The wording of the notifications in both languages.
- Whether the suggestions match what you would really plan. The rule list is easy to change: tell me "for X, suggest Y".

## Waiting for you

- The two-phone notification test above.
- The e-mail key for the test site (round 7): team e-mails and "verify your e-mail" are still not delivered there.
- `docs/own-cases-anywhere-plan.md`: your own cases on any device with only your e-mail and password (five decisions).
- Rounds 2 to 8 are on the test site waiting for your test. Say "merge" when you are happy.
