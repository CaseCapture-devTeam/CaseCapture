# Round 7: the team page as the network engine: how to test it

Everything below is on the **test site** (casecapture.pages.dev, build 76bf3f5). Nothing is on `main`. Built and checked on 2026-10-08
from your decisions of that night. Database update 0027 is applied to the test database. Use made-up cases, not real patients.

Pictures: `docs/round-7-preview/` (13 pictures).

## One thing that needs you first: real e-mails

The test site has **no e-mail sending key**, so every e-mail below ("your turn", "added you", "you are invited", and also the existing
"verify your e-mail") is prepared correctly but **not delivered** there. I saw the e-mails with the right wording on my own machine, where
they are printed instead of sent. The bell notices work on the test site today.

To deliver real e-mails we need a key from the e-mail service the app is built for (Resend). It is your account and your key, so this
step is yours; tell me when you want it and I will give you the three steps (create the account, verify the sending address, paste one
key). Until then:
- **Invite by e-mail** to a dentist who has no account cannot be tested from start to finish on the test site (they never get the e-mail).
- Invite by e-mail to a dentist who has an account works only when that account's e-mail is verified, which also needs e-mail delivery.
- Everything else in this checklist can be tested now.

## 1. Overview tab: progress in the mouth

| What you asked | What it does now |
|---|---|
| "Mark a right mark beside finished teeth to get an overview of the progress in the chart, instead of repeating the stages" | The Overview no longer repeats the stages (they are in Journey). It shows **Progress in the mouth**: the planned-treatment mouth with a green **tick** on every finished tooth and a **dot** on teeth in progress, a count ("2 of 8 teeth finished · 1 in progress"), and beside it the finished / in progress / still planned teeth as number chips |
| | **Tap a tooth** to see its story: what was found, what is planned, its steps with the stage they belong to, and whether it is finished |
| "Mouth + one Your next step line" (your choice) | A colleague with a stage sees **Your next step: Veneer preparation · in Preparation** with **Mark done**. One tap ticks it, the mouth updates at once, and the line moves to the next step. When nothing is left: "Your part is finished. Thank you." |

A tooth is finished when every step about it is ticked (or the lead marked it finished by hand), so the lead should link teeth to steps:
either with "From your plan" in the journey, or with the pencil beside a step. I also made the tick and the dot bigger on every mouth chart.

**Test:** lead: plan treatments on a few teeth, add the steps with "From your plan", share the case and give a colleague a stage. Colleague:
open the case, press **Mark done** until your part is finished, watch the ticks appear, tap a tooth.

## 2. "It's your turn"

When the last step of a stage is ticked, the dentists who may work on the **next** stage (or the lead, when nobody else may) get a bell
notice: "It's your turn. Dr Karim finished a stage on a shared case." It opens the case. They also get an e-mail (see the note above),
at most one per case per day. Settings → Profile has a switch **E-mail me about shared cases** (on by default).

**Test:** colleague finishes their stage → the lead's bell shows the notice within about 20 seconds.

## 3. Mention a colleague in a comment

In a stage's comments, type **@**: a list of the team appears; pick a name. The comment shows the name as a chip, the mentioned dentist
gets a bell notice "Dr Karim mentioned you in a comment" that opens that stage's comments, and Activity says "mentioned you".

## 4. Suggest a colleague (the lead approves)

Any colleague: Overview → The team → **Suggest a colleague** → find a dentist by name, or type an e-mail → Send. They see their
suggestion as "Waiting". The lead gets a bell notice and, on Overview, "Dr Karim suggests adding …" with **Approve** (opens the invite
form already filled; the lead only chooses what they may do) and **Decline**. Approve works on the device where the lead made the case.

## 5. Invite by e-mail

Lead: Team on this case → **Invite by e-mail** → type the address, choose what they may do → **Send invitation**. The screen always says
"Invitation sent to …" (it never reveals whether that address has an account). The address appears under the colleagues as "Invited by
e-mail · waiting" with **Cancel invitation**. A dentist who has an account is added at once; a new dentist gets an e-mail to create a free
account, and the case appears for them after that. For a brand-new dentist the case opens once one of the lead's devices has been
online (the case key only ever comes from a device that has it; our server never holds it). The e-mail contains only the lead's name:
no patient data, no key.

## 6. Team credit ("Treatment team")

| Where | Default | What it shows |
|---|---|---|
| The lead's PowerPoint, PDF and web page of a **shared** case | **On**; untick the "Treatment team" slide in the export screen to hide it | Each dentist: name, specialty, role, and the stages they work on |
| A colleague's own export from the team page | On | The same slide |
| The team page | On (The team block) | |
| The patient's page | **Off**; switch **Show the treatment team** in the patient-page dialog | "Your treatment team" with each dentist and their stages in plain words |

**Test:** lead: open Review & export of a shared case: the slide list has "Treatment team". Export a PDF and look for it after the journey.

## 7. "Start your own case" for guests

A colleague who has no cases of their own sees a card at the bottom of Overview: **Make your own case and invite your team**, with
**New case** and **See how it works**. They can dismiss it.

## Small things to know

- The welcome tour now points at "Your next step" on Overview for a colleague with a stage.
- A colleague's own suggestions show the name on the device that made them; on another device they read "A colleague you suggested".
- A viewer may also suggest a colleague.
- The mouth on Overview needs a planned-treatment chart; without one, Overview shows the journey strip instead.

## Please review

- Arabic wording of the new notices, the e-mails and the "Your next step" line.
- Whether a viewer-only colleague should also be named on the "Treatment team" slide (today: yes, by name only).

## Waiting for you

- The e-mail key (above).
- `docs/own-cases-anywhere-plan.md`: your own cases on any device with only your e-mail and password (five decisions).
- For the worldwide push, more languages (French, Spanish, Turkish…) would be a separate, bigger plan. Tell me when you want it.
- Rounds 2 to 7 are on the test site waiting for your test. Say "merge" when you are happy.
