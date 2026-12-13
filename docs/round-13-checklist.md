# Round 13: decide once, at the tooth

On the **test site** (casecapture.pages.dev). Nothing is on `main`. Built on 2026-10-09 from your feedback on the three chapters and the
pictures you approved (`docs/round-13-preview/flow-1…3`). No database change. Use made-up cases.

Also in this round: the photo viewer fix on the team page (a photo opened from "All" now shows on top, and closing it returns to "All").

## What changed in Plan

| Before | Now |
|---|---|
| You chose a treatment, then had to scroll down and accept a suggestion for it to become a plan line and a step | Choosing a treatment creates **its plan line and its step by itself**, every time. The suggestion strips are gone from the Plan page |
| The stage was chosen far from the chart | The pop-up shows at once: "**Root canal: 47 is now in your plan and your steps**" and "**Its step goes to: [stage]**", already filled. One tap changes the stage. When the app is not sure, the step is still added and marked "check stage" |
| The reason was written in a separate part | "**Why this treatment? (optional)**" in the same pop-up: your usual reasons as one-tap chips, or "Write a reason". Skip it and nothing is written |
| You went back to the list to find the next problem | "**Next problem: …**" in the pop-up takes you to the next unplanned one. On the page: "N problems still need a treatment · **Plan the next one**" |
| A problem row showed only its treatment | Each row shows the treatment, **its step, its stage (changeable there) and the reason** |
| A long page | "Treatment steps, in order", "Plan summary for the files" and "Why this plan" **fold to one line each** with a summary. Open one when you want to reorder or edit; the app remembers what you left open |

## What changed in Track

If a planned treatment ever has no step (an older case, or a step you removed by hand), Track says so at the top with one button to add
it. With the new flow this should stay empty.

## Rules that did not change

- Teeth chosen together stay together; a tooth planned later gets its own step; nothing joins an existing step; a ticked step is closed.
- Taking a treatment off a tooth takes back its open step and its line. A step already ticked stays as history.
- A plan line you deleted or reworded yourself is not written again.
- With "Connected case flow" switched off in the Console, the ten separate steps work exactly as before.
- On the team page, a colleague's chart additions work as before (waiting for your approval).

## Things to know

- **One reason per treatment line.** The plan line joins the teeth of one treatment ("Root canal: 22, 47"), and the reason belongs to
  that line. So a reason you give for the root canal on 47 also shows on tooth 22's row. Tell me if you want a reason per tooth.
- **Older cases** are not rewritten by opening them. A treatment planned before today that has no step shows "No step yet · Add its
  step" on its row and in Track.
- When you tap a treatment in the pop-up, the button you tapped shifts by about 5 pixels as the summary above it updates. It does not
  change what is under your finger, but it is not perfectly still; I can remove it if you notice it.

## Test

1. New case → Diagnose → record two or three findings on different teeth.
2. Plan → **Plan the next one** → choose the first suggestion → look at the block under it → change the stage → tap a reason or write one
   → **Next problem** → choose → Done.
3. Look at the rows (step, stage, why) and at the three folded lines. Open "Treatment steps, in order".
4. Track: the steps are there, in their stages.

## How I checked

- In a real browser on my local copy, PC size and tablet size with touch: choosing, the block, changing the stage, a written reason,
  Next problem, the rows, Track.
- Two faults found and fixed on the way: a row also listed the step of another tooth with the same treatment; and on the tablet the stage
  menu opened behind the pop-up sheet.
- All tests: web 11,201 passed.

## Not proven

- A real tablet (I used simulated touch), Arabic on this new part by eye (covered by tests), and a phone-size look.

## Waiting for you

- Rounds 2 to 13 are on the test site waiting for your test. Say "merge" when you are happy.
