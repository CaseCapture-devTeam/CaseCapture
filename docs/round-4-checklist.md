# Round 4: the tooth charts and the tooth's story: what changed, and how to test it

Everything below is on the **test site** (casecapture.pages.dev). Nothing is on `main`. Built and checked on 2026-10-07 from
your six notes of that day and your pop-up answers. Use made-up cases, not real patients.

Pictures of every new screen: `docs/round-4-preview/` (English on a PC, Arabic on a phone).

## 1. Both tooth charts (Clinical records and Treatment plan)

| What you asked | What it does now |
|---|---|
| "Do not change the shape we have for the tooth charts" | The tooth drawings are exactly the same. One fix only: on a PC the whole chart now fits in its card (it was cut off at the side) |
| "Simplify it, remove filler words" | The explaining sentences around the chart are gone. What is left: the title, the chart, the R / L letters, and the panel under it |
| "Select several teeth without the button, and remove the button" | The **Select several teeth** button is gone. Just tap teeth: each tap adds a tooth, a second tap on the same tooth takes it out. After you choose a finding or a treatment for the selected teeth, the next tap starts a fresh selection by itself |
| "Buttons for whole mouth, upper arch, lower arch" | Above the chart: **Whole mouth · Upper · Lower · Clear** (only these, as you chose) |
| "Do that for both charts" | Both charts work the same way |
| "Any improvements you see" | The choices now sit in one panel **under the chart** (it no longer pops over the teeth), with a heading that says what is selected ("Tooth 16 · upper right first molar" or "3 teeth: 16, 26, 36"). On the Treatment plan chart a finished tooth carries a small green tick and a tooth in progress a small dot |

Test:
1. Open a case → **Clinical records** → the tooth chart. Tap 16, 26 and 36: all three are selected. Pick a finding: all three get it.
2. Tap 11: a new selection starts with 11 only.
3. Tap **Upper**, **Lower**, **Whole mouth**, then **Clear**. (On a PC, Shift + click also selects a run of teeth in one row.)
4. Do the same on **Treatment plan** → the planning chart. On a PC, check that tooth 28 and 38 are fully visible with no sideways scroll.
5. Try it on your phone in Arabic.

## 2. The tooth's story (one connected line per tooth)

Tap ONE tooth on either chart. The panel under the chart starts with its story, in order:

| Line | Where it comes from |
|---|---|
| **Found** | The Clinical records chart (for example "Restoration") |
| **Planned** | The Treatment plan chart (for example "Crown") |
| **Steps: 1 of 2 done** | The steps of the Treatment journey that are about this tooth, each with a tick or "not done" |
| **Planned / In progress / Finished** | Where the tooth stands now |

A tooth becomes **Finished by itself** when every step about it is ticked. You can always correct it: **Mark finished** or
**Not finished yet**, and **Follow the steps** hands it back to the automatic rule. "Clear chart" also forgets your corrections.
The same state is what your patient sees on the mouth map of their page.

Test: record a finding on 16, plan a crown on 16, then tap 16 on either chart and read the story.

## 3. Treatment journey: steps suggested from your plan

When the plan chart has treatments, the Treatment journey shows a strip **From your plan** ("One tap adds the step with its teeth").

1. Plan a crown on 16 and 26. Open **Treatment journey**: the strip offers "Crown · 16, 26 → (a stage)".
2. One tap adds the step to that stage with teeth 16 and 26 already linked. Nothing is ever added without your tap.
3. The small arrow beside it lets you put the step in another stage; the × dismisses the suggestion; with several
   suggestions, **Add all** adds them at once. A small message confirms ("Step added to …") with **Undo**.
4. Tap an added suggestion again to take the step back out (a step you already ticked stays, and the app says so).

## 4. Finished teeth and "Tell the patient"

1. In the Patient step there is a new box: **Patient's WhatsApp number (optional)**. It stays on your device only: it is never
   sent to our server, never in a file, never on the patient's page, never shared with colleagues.
2. Tick the crown step as done. A bar appears: **"2 teeth are finished"**.
   - No patient page yet → **Make the patient's page**.
   - Page exists → **Tell the patient**: the page is brought up to date, then WhatsApp opens on YOUR phone, in the chat of that
     patient (or the contact chooser when you gave no number), with a ready, friendly message and the page link. You press Send.
3. The message is written in the language of the patient's page (Arabic unless you chose English for that patient), names
   the tooth in plain words ("your upper left first molar"), and promises no result.
4. **Later** closes the bar. Nothing is ever sent by itself, and nothing is sent from our server.

## 5. Also new since your last test (built earlier the same day)

| What you asked | What it does now |
|---|---|
| "Open the account from any device and see the shared cases with just the account and password" | Done for **cases shared with you**: log in on any device with your e-mail and password and they open at once, no link, no other device needed. A device that was already logged in before this update asks for your password once ("Open it now with your password") |
| "The shared case should appear in Home, recent cases, with a chip" | Shared cases are now in **Recent cases** on Home with the chip **Shared with you** |

Still open (I owe you a plan with real costs): **your own cases** on every device without Google Drive. Today your own cases
still travel through your Google Drive, as you chose for now.

## Please review

- **Arabic tooth names** in the panel heading and in the patient message (for example "الرحى الأولى – أعلى اليمين"): tell me
  the names you prefer and I will change them in one place.
- The **WhatsApp message** wording (English and Arabic).
- The printed charts inside PowerPoint, PDF and the web page are **unchanged** in this round.

## Known limits

- The patient's WhatsApp number does not follow you to another device (it is deliberately kept off our server). Type it again
  there, or use the contact chooser.
- A second device still on the older app version shows the charts the old way until it updates itself (about a minute).
- Automatic messages to patients (without your tap) need patient numbers on our server: that is a separate decision for later.
