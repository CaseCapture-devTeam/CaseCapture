# Round 12: patient page groups, no What's new list, share before export, the Plan guide on the team page, photos on diagnosis points and steps

Everything below is on the **test site** (casecapture.pages.dev). Nothing is on `main`. Built on 2026-10-09 from your six points and your
pop-up answers. No database change. Use made-up cases.

Pictures: `docs/round-12-preview/` (the design pictures you chose from are `photos-1…3`).

## 1. Patient page: an arch is one entry

| Before | Now |
|---|---|
| A treatment on the upper arch listed 16 teeth (32 for the full mouth) | One entry: **"Your upper teeth · Night guard"**, with one soft band around that arch on the mouth map and one story |

- Works for the full mouth, an arch and a quarter. Only teeth with a treatment of their own keep their own chip and story; their story adds
  "Also part of: Your upper teeth".
- The counts say "Areas finished / Areas still to treat" when the page has such an entry, so it never says "32 teeth to go".
- The same in your own lists beside "Progress in the mouth" (Track and the team page): a whole group is one chip.

Things to know: a page already sent that had such a treatment shows "changes not sent yet" once. A treatment on "almost" a group (31 of
32 teeth) still lists the teeth.

**Please review the patient wording:** All your teeth / Your upper teeth / Your lower teeth / Your upper right teeth… and the Arabic:
كل أسنانك، أسنانك العلوية، أسنانك السفلية، أسنانك العلوية اليمنى…

## 2. The What's new list is gone

Removed from Home and from How it works, and it is no longer inside the app at all. The small "See what's new" chip stays and plays the
new motion scenes directly. How it works is untouched. From now on I announce a big feature with a scene only; small changes are written
only in these checklists.

## 3. Share a link before exporting

- **Share a link** is always in the "…" menu (Cases list and inside the case), also for a case never exported.
- The first link of a case that was never charged **uses 1 case, once**, from the usual source (trial, plan, credit). The dialog says so
  before you press Create link, with the date until which more links and re-exports of that case are free.
- A failed upload followed by "Try again" does not charge twice. Out of cases → the usual Recharge card inside the dialog.
- The case is **not** marked as exported (no files were made). The patient's name and file number lock after the first link, as after a
  first export.

One thing I left as it was (tell me if you want it changed): a case charged long ago (its 30 days are over) can still get a new link for
free; only a new export of it costs a case.

**Test:** a new case with a photo → Cases list → "…" → Share a link → read the cost line → Create link.

## 4. The Plan guide on the team page

In the team page's Plan chapter, every problem without a treatment has **Choose a treatment**, and every tooth badge is a button:

| Who | What happens |
|---|---|
| A colleague you allowed on the tooth charts | The pop-up opens on those teeth. His choice is sent as before and the row says "You chose Root canal · waiting for the lead" |
| You (the lead) | The row says "Dr Karim chose Root canal · waiting for your approval". Your own **Choose a treatment** takes you to your case at Plan with the pop-up already open |
| A viewer, or a colleague without the charts permission | Reads the rows; no buttons |

Also fixed: one tooth now reads "Tooth 12 is not planned yet" (was "Teeth 12 are…").

## 5. A photo on each Track step

- Every step has a **camera button** with its photo count. One tap opens "Add a photo to: <step>": choose Before / During / After, then
  **Camera or files** or **From this case's photos**.
- The step's photos sit **under the step**. Tap one to change Before / During / After, take it off the step, or delete it.
- Photos of the "Treatment-step photos" group that are on no step wait in **Not on a step yet** at the end of Track.
- On a phone the date (or "Next") moves under the step name so everything fits.

## 6. A photo on each diagnosis point

- In Diagnose, every key finding and every problem has a **camera button** with its count, and its photos under it (the first three, then
  "+n"). The same point in both lists shows the same photos.
- The sheet "Add a photo to: <finding>": **Camera or files**, or tap any of **this case's photos**.
- **Inside the tooth pop-up** (findings chart): a row "Photos of the findings" with a camera for each finding on that tooth.
- One photo can belong to several findings (an X-ray often shows more than one). A new photo taken from a finding goes into a new group
  "Diagnosis photos".
- Tap a photo: view it, **take it off this finding** (it stays in the case) or delete it.

## 7. The album arranges itself

Photos step → the switch **By type | By case story**. "By case story" shows **Diagnosis** (one box per finding), **Treatment steps** (one
box per step, with Before / During / After) and **Not linked yet**. From either view a photo can be linked with "Link to a finding…" or
"Which step?".

## 8. Where the diagnosis photos also appear (all three, as you chose)

| Place | What you see |
|---|---|
| **PowerPoint, PDF, web page** | A part **"Findings in pictures"**: each finding with its photos beside it, key findings first. It is in the slide list of the export screen; hide it like any slide. Not in the short "Highlights" share link, not in the patient-friendly files, not in stories |
| **Team page** | In Diagnose, the photos sit under each finding for every colleague; "All" photos has a "Photos by finding" group. They travel inside the same encrypted copy as the rest: our server cannot read them |
| **Patient's page** | In the tooth's story under "What we found". **None is ticked by default**: in the page dialog, the new group "By finding" lets you tick the ones the patient may see |

## Things I decided myself (tell me if you disagree)

- Diagnose now shows the key findings and the problem list as rows (not small pills), because a pill cannot hold photos.
- "By case story" is tap-only (no dragging); "By type" keeps drag, cover picking and the rest.
- On the patient's page, cover and before/after photos are never moved into a tooth's story.
- A colleague's waiting choice is shown to everyone on the team page's Plan rows, viewers included.
- The team page shows a finding's photos only when the finding is written as a key finding or a problem chip (it almost always is).
- When a shared case has more than 60 photos, the ones linked to findings are kept before ordinary ones.
- I fixed two things on the way: the lead's "Choose a treatment" from the team page lost its pop-up while his case loaded; and the
  problem columns in Diagnose now go two-up only when there is room for the photos.

## How I checked

- On my local copy, with made-up cases, at tablet size with simulated touch and at PC size; the patient page at phone size; the team page
  with two accounts (a lead and a colleague).
- All tests: web 11,131 of 11,132 passed in the last full run (the one failure is a chance failure in an old test that passes on rerun;
  not related to this work), shared 663, server 1,643.

## Not proven

- A real camera on a real phone or tablet, and real touch on the new rows.
- A real exported PowerPoint / PDF opened by hand (the web page I looked at; the slides are covered by fit tests).
- "Create link" on the test site with a real account (I checked the dialog and the cost line, and the charge by tests).

## Please review

- The Arabic of the new words (patient groups above; "حسب الحالة" for "By finding"; "النتائج بالصور" for "Findings in pictures").

## Waiting for you

- Rounds 2 to 12 are on the test site waiting for your test. Say "merge" when you are happy.
- From earlier rounds: the two-phone notification test, the e-mail key for the test site, the own-cases plan decisions.
