# Round 14: the group is what you chose

On the **test site** (casecapture.pages.dev). Nothing is on `main`. Built on 2026-10-09 from your words ("do not join if the user did
not") and your three pop-up choices. No database change. Use made-up cases.

## What changed

| Before | Now |
|---|---|
| The plan line joined every tooth with the same treatment ("Root canal: 22, 47"), with one reason for all | Teeth you chose **separately stay separate**: "Root canal: 47" and "Root canal: 22" are two lines, each with **its own reason**. Teeth you chose together stay one line |
| A problem with several teeth ("Caries · deep: 16, 26, 36") gave one step for all of them | When several teeth are selected, the pop-up asks in one tap: **One step per tooth · One step for all** |
| No way to change your mind | On any open step with several teeth: **Split per tooth** or **Split off some teeth…** On any open step: **Join with …** another open step of the same treatment |

## How "smart" works (your choice)

- The first time, the app offers **per tooth** for single-tooth work (filling, root canal, post, crown, onlay, veneer, extraction,
  implant, pulpotomy, steel crown, sealant) and **for all** for area work (scaling, whitening, gum surgery, orthodontic movement, observe,
  bridge, denture, space maintainer, splint / night guard) and for your own items.
- After you choose once for a treatment, it offers **your last choice** for that treatment next time (remembered on this device).
- The steps are made at once the way it offers; tapping the other side re-makes them. One Undo takes it back.

## Where Split and Join are

- Plan → "Treatment steps, in order": the small "…" at the end of a step.
- Plan → on a problem row's step line: the same "…".
- Track → the step's "…" menu, after "Teeth".

Split keeps the first tooth in the step's place (with the step's photos) and puts the others right after it in the same stage. Join keeps
the step you opened the menu on. The plan lines and reasons follow (a reason is copied to each part; two different reasons are kept
together).

## Rules that did not change

- The app never joins steps by itself; only you do. A ticked or skipped step is closed: it cannot be split or joined.
- The problems list in Diagnose stays joined by finding (your choice); each group of teeth shows its own treatment and step in the row.
  More than three steps in one row fold to "N steps · Show".
- Older cases are not rewritten by opening them: an old joined line stays until you next change that treatment on the chart (or split or
  join one of its steps); then it becomes one line per group, with its reason carried over.
- "Connected case flow" off, and colleagues' chart additions on the team page, work as before.

## Test

1. New case → Diagnose → mark the same finding (for example deep caries) on three teeth.
2. Plan → Choose a treatment on that problem → Root canal. Look: "One step per tooth" is chosen, three steps and three lines were made.
3. Tap "One step for all", then back. Write a reason. Done.
4. Track → a step's "…" → Join with another → then "…" → Split per tooth.

## How I checked

- In a real browser on my local copy, PC size and tablet size with touch: the default (per tooth for root canal), switching both ways,
  a reason, the rows, Join and Split from Track.
- All tests: web 11,242 passed; lint unchanged.

## Known, not fixed yet

- When you tap a treatment in the pop-up, the tapped button shifts up by about 13 pixels as the block under it fills. Your finger stays on
  it, but it is not perfectly still. I will make it steady in the next round.
- Not checked: a real tablet, phone size, and the Arabic of the new words by eye. The new words are mine; please review them
  ("One step per tooth / One step for all", "Split per tooth", "Split off some teeth…", "Join with …").

## Waiting for you

- Rounds 2 to 14 are on the test site waiting for your test. Say "merge" when you are happy.

## Added on 10 October

- **The tooth pop-up is now perfectly still** when you choose a treatment (measured 0 pixels on PC, tablet and phone).
- **Photos on the patient's page are easier to find** (your choices A, B and D from `docs/round-15-preview/patient-photos-A-B-C-D.png`):
  - A: in "What we found", a finding with a ticked photo shows it as a small picture with "Tooth 47"; a tap opens that tooth's story
    with the photo large.
  - B: a finished stage stays folded but says "1 step · 1 photo" and shows its photos on the folded line; a tap opens it.
  - D: in your page dialog, each group of photos says where it will appear ("Shows under the step …; that stage is finished, so it is
    folded", "Shows beside the finding in 'What we found', and in the story of tooth 46").
  - Pages without such photos are unchanged (no "changes not sent yet" for them).
  - Test: tick a finding photo and a photo of a finished step → Update the page → open the link on your phone.
