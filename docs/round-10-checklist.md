# Round 10: the connected case flow, notifications for everyone, patient page languages, own tooth items, colleagues on the charts

Everything below is on the **test site** (casecapture.pages.dev, build a8b96c4). Nothing is on `main`. Built on 2026-10-08 / 09 from your
five requests and your pop-up answers. The test database got one small update (0029, for colleagues' chart additions). Use made-up cases.

Pictures: `docs/round-10-preview/` (20 pictures). The design pictures you chose from: `docs/cycle-preview/`.

## 1. The connected case flow: Diagnose → Plan → Track

**What changed.** The editor has 7 steps instead of 10: Photos, Patient, **Diagnose**, **Plan**, **Track**, Notes, Export. A bar at the
top of the three chapters shows the whole line, for example "4 found → 2 planned, 2 to plan → 3 of 10 steps".

| Chapter | What it does |
|---|---|
| **Diagnose** | Records (tooth chart and tools) on one side, **Your diagnosis** on the other. What you record is written for you: every finding goes to the **problem list** in the right column of your specialty, and only the important ones become **key findings** |
| **Plan** | **Problems and their treatment**: each tooth problem beside its treatment and its number of steps; a problem with no treatment is marked **Not planned yet** with the usual choice. Under it the plan rows, then **Treatment steps, in order** (the stages, where steps are added and ordered), then **Why this plan** (the old Justification) |
| **Track** | **Progress in the mouth** (tick = finished, dot = in progress), the strip **Next: … · Mark done**, and the stages with their ticks, dates, step photos, notes and next visit |

**How "smart" key findings work** (you said: not every problem is a key finding):
- Everything recorded goes to the problem list.
- A finding becomes a key finding when it is serious (abscess, necrosis, deep caries, periapical lesion, root fracture, failing implant, grade 3
  mobility, defective crown or bridge…), or when it leads to a major treatment (root canal, extraction, implant, bridge, gum surgery).
  Slight mobility, an enamel chip or mild recession are recorded but not key.
- At most five are chosen by the app, the most serious first. Findings on several teeth are one line ("Missing: 36, 46").
- The **star** on any problem makes it key or not; the app remembers your choice for that finding next time.
- You can still type your own in both lists, and delete anything the app wrote (it is not written again while the record stays).

**The switch.** Console → Settings → Features → **Connected case flow (Diagnose, Plan, Track)**. It is ON. Turn it off and the ten separate
steps are back at once; nothing in your cases changes either way.

**Older cases** are never rewritten by opening them. Diagnose shows a button **Write it from my records** for a case that has records but
no written diagnosis yet.

**Test:** new case → Diagnose → mark a deep caries, a missing tooth and a small wear on the tooth chart → look at Your diagnosis (the wear
is in the problem list only). Star and unstar. Go to Plan: two problems say "Not planned yet"; plan one on the chart; watch the row and the
bar change. Go to Track. Then switch the flow off in the Console and compare.

Things to know:
- The written lines use the tooth chart's own names ("Caries · deep: 16"), in the language of the case files.
- "Choose a treatment" on an unplanned problem brings the plan chart into view and tells you which teeth to tap; it does not yet select
  the teeth for you.
- A chosen treatment adds its steps by itself only when the app is sure of the stage; otherwise the "From your plan" strip asks you.
- The "How it works" story now shows Diagnose, Plan, Track in scenes 3 to 5.
- What the star taught the app is kept per device.

## 2. Notifications for every dentist, on by default, with sound

| What you asked | What it does now |
|---|---|
| From the first day | A new last step in the welcome questions offers **Turn on notifications**; every dentist who has not answered also sees the card on Home. The Settings row is there for everyone, no longer only with Team cases |
| On by default | Once the phone has said yes, the device registers by itself; nobody has to find a switch. Only switching it off in Settings turns it off |
| Which events (your choice: all four) | Team cases; **support replies**; **payment approved / not accepted**; **your plan ends in 3 days** (a new daily check); **new level**; **invitation reward**; **named specialist of a stage** |
| Sound | The phone plays its own notification sound and vibrates when CaseCapture is closed. When it is open, a short chime plays. Settings → **Sound for notifications** switches the chime off |

Honest limits: the phone's own one-time "Allow?" question cannot be skipped by any app; a web app cannot choose the ringtone; iPhone
needs the app on the Home Screen first. A notification never carries patient data, an amount, a typed note or a stage name. "Cases running
out" is not sent as a notification (it only becomes true while you are using the app).

**Not proven:** a real notification arriving on a real phone (still your two-phone test from round 8), and the daily "plan ends soon"
check, which first runs on the test site at 07:00 UTC.

## 3. Patient page: the patient chooses the language

The page now contains English and Arabic, with a switch at the top for the patient. It **opens in English** (your choice). The language
choice is gone from your dialog; above "What the patient will read" there is a small switch to review and edit the wording in each language.
Still no script on the page, pictures are stored once.

Things to know: every page already sent shows "changes not sent yet" once (one tap updates it); words you typed yourself appear as typed
in both languages; the WhatsApp message to the patient is now in your app's language.

**Test:** make a patient page, open the link on a phone, tap العربية, tap a tooth, switch back.

## 4. Your own findings and treatments inside the tooth pop-up, and "Other"

- **+ Add your own** (first screen of the pop-up, and in Browse → Other): name, icon (1 to 3 letters or one of eight shapes), colour, live
  preview, **Save and use**. It is applied to the tooth and saved to your own list for every case. The pencil beside an own item edits it or
  stops offering it.
- **The "Other" fault is fixed:** choosing "Other: write a note" puts the note field right under it, focused and ready, on phone, tablet
  and PC. The note also works for several selected teeth now.

**Test:** on the tablet, tap a tooth → Browse all → Other → "Other: write a note" → type. Then "+ Add your own".

## 5. Colleagues on the two tooth charts, in two steps

| Step | What happens |
|---|---|
| You allow it | Invite and people list have **May edit the tooth charts** (on by default for "Can edit") |
| The colleague adds | On the team page → Records, both charts open the same pop-up as yours. What he chooses appears for the whole team at once with a clock and "Waiting for the lead" |
| You decide | Overview shows **Tooth chart additions waiting for you**: Approve (it becomes part of the case; its steps go to his stage) or Refuse (it is taken off; an optional reason is shown to him). Your own editor shows a bar above the chart when something is waiting |
| Until you approve | It is not in your PowerPoint, PDF, web page, share links or the patient's page |

I tested this between two browsers: the colleague's tap sent one locked entry, the tooth read "planned implant, waiting for the lead", the
lead's card showed it, and Approve put the implant on the real case.

Things to know: approving works on a device that holds your case (as with other team decisions); the colleague chooses from his own list
of options; numbering, dentition and "Clear chart" stay yours; a colleague who takes his own addition back sends a second, opposite addition.

## 6. Fixes from your first test of the new flow (9 October)

| What you found | What it does now |
|---|---|
| Choosing a treatment for tooth 16 showed it **Finished** at once | Cause: the tooth was attached to an "Extraction" step that was already ticked for other teeth. A ticked (or skipped) step is now **closed**: the plan chart never adds teeth to it. The tooth gets its own open step and shows Planned |
| "Do not combine all teeth with the same operation" | Teeth chosen together stay together ("Extraction: 44, 45"); a tooth planned later gets **its own step** ("Extraction: 16"), so they can be done at different visits. Nothing joins an existing step by itself. The teeth are part of the step's name |
| A tooth read "in progress" with nothing done | A tooth is **in progress only after one of its steps is ticked**; being next in line is still Planned |
| The "add a step" field was hidden; Track had no way to edit, move or remove | **Track**: the typing field is always visible under each stage; every step has a small **…** menu (Edit name, Teeth, Move up, Move down, Remove with Undo); the stage menu is back (Rename, Specialist, Move, Remove) and so is "Add a stage". The tick stays the big target. **Plan** keeps its pencil, X and drag, and also shows the typing field |
| The Specialist field took the main place in every stage | It is now one quiet line at the bottom of the stage ("Specialist: you · Change"); when someone is set, "with Dr …" shows beside the stage title |

**To correct the case you showed me:** tooth 16 was attached to the ticked Extraction step before the fix. Open Plan → Treatment steps (or Track), open that step's teeth and take 16 out; it goes back to Planned and you can add its own step from "From your plan".

Things to know: a step made from the plan is now always named "<treatment>: <teeth>". If you un-plan a tooth, an open step loses it (and is renamed), and an untouched step with no teeth left is removed; a ticked step is never changed. In the "From your plan" strip, teeth of one treatment that are not yet in any step are offered together as one suggestion.

## Things I decided myself (tell me if you disagree)

- Level and invitation-reward notifications open the Plans page, the same place the bell sends them.
- A dentist who already has a paid renewal waiting is not told "your plan ends soon".
- An own item made in the pop-up is always a main item in the "My own" block (not a sub-item of Other).
- On Track, phones show the steps before the mouth (ticking matters more there).
- I fixed two small things I found on the way: a test that failed only near midnight, and a problem row that repeated its tooth number.

## Please review

- The Arabic of: the three chapter names (التشخيص، الخطة، المتابعة), the chain bar, the new notifications, the "Add your own" form.
- The list of what counts as a key finding (above). Tell me "X should be key" or "Y should not".
- Which column each kind of finding goes to in your specialties (for example in Prosthodontics: missing, crowns, bridges and implants go
  to "Missing / failing teeth", wear to "Occlusion & function", the rest to "Findings").

## Waiting for you

- The two-phone notification test, the e-mail key for the test site, the own-cases plan decisions (from earlier rounds).
- Rounds 2 to 10 are on the test site waiting for your test. Say "merge" when you are happy.
