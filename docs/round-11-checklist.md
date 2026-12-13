# Round 11: drag in Track, "Full mouth", Choose a treatment, team page from the menu, the new team page

Everything below is on the **test site** (casecapture.pages.dev). Nothing is on `main`. Built on 2026-10-09 from your four requests and
your two follow-ups. No database change. Use made-up cases.

Pictures: `docs/round-11-preview/` (the design pictures you chose from are `team-A-vs-B-*.png`).

## 1. Track: hold a step and drag it

| What you asked | What it does now |
|---|---|
| The same hold-and-drag as in Treatment steps | In Track, hold a step for a moment and drag it up or down. With a mouse, just drag. The tick, date, teeth and photos stay with the step |
| Remove Move up / Move down | Gone from the step's "…" menu. It now has Edit name, Teeth, Remove |

Things to know: a quick swipe still scrolls the page (only a hold picks the step up). A press on the tick, the date or the "…" never
starts a drag. The stage's own menu keeps its Move up / Move down (stages are not dragged). The line under the steps now says "Hold a
step and drag it to change the order".

**Test (tablet):** Track → hold a ticked step → drag it under another → the tick is still on it.

## 2. "Full mouth" instead of tooth by tooth

- The button is now **Full mouth** (was "Whole mouth"); Arabic: الفم كامل.
- When the teeth are exactly the full mouth, an arch (Upper arch / Lower arch) or one quarter (Upper right…), the app writes the
  **name** instead of the numbers. This is done in: the pop-up title, the problem rows in Plan, the lines written into your diagnosis
  ("Bruxism: full mouth"), the steps made from the plan ("Night guard: full mouth"), the "Next" line and the tooth badges in Track, the
  Recorded / Planned lists under the charts, the Treatment plan chips ("Crown: full mouth") and the tooth-chart tables in PowerPoint,
  PDF and the web page.
- A long list that is not a group is shortened ("29 teeth are not planned yet").

Things to know:
- A case you already filled keeps its old lines until you next change that record; then the line is replaced (never doubled).
  Opening a case changes nothing by itself.
- Steps that already exist are not renamed.
- The patient page still speaks tooth by tooth in each tooth's own panel (that is its design).

**Test:** Diagnose → Full mouth → choose a finding → look at Your diagnosis. Then Plan.

## 3. "Choose a treatment" opens the pop-up

| Before | Now |
|---|---|
| The button only scrolled to the chart and told you which teeth to tap | It opens the same pop-up as tapping the teeth, with the teeth already selected and the usual suggestions on top |

- A problem on a full mouth / arch / quarter selects that whole group; any other problem selects only the teeth still without a plan.
- The **tooth badge** of every problem row is now a button too: it opens the pop-up on that problem's teeth, so a planned problem can be
  changed in one tap.
- On a tablet or phone the row you tapped stays exactly where it was while the chart opens behind the sheet.
- After you choose, the row turns to planned by itself and its step is added.

**Test:** Plan → a "Not planned yet" row → Choose a treatment → pick the first suggestion → Done.

## 4. The team page from the "…" menu

In the "…" menu of a case on the Cases list, on Home, and inside the case:
- a shared case shows **Team page** (with a small count when colleagues did something new);
- a case not shared yet shows **Share with colleagues** (the same dialog as in Track).

Only when Team cases is switched on. Cases in the trash do not show it.

## 5. The new team page (design A, your choice)

| Part | What it is |
|---|---|
| Case box | As before: progress ring, title, your role, your part |
| **Photo bar** | Under the case box, the same strip as in case preparation. Slide sideways, tap a photo to open it. It **stays at the top while you scroll**. **All** opens every photo grouped (before / after, categories, by stage). A colleague who owns a stage also gets a camera tile to add a photo |
| **The chain is the menu** | One row: Overview, **1 Diagnose · N found → 2 Plan · N planned · N to plan → 3 Track · N of N steps**, Activity. The numbers are always visible |
| Overview | What waits for an answer, your next step, progress in the mouth, latest activity, the team |
| 1 Diagnose | The findings tooth chart and the other records, with the key findings and the problem list beside them |
| 2 Plan | The planning chart beside **Problems and their treatment** (read-only), then the plan rows, **Treatment steps, in order** (who does what), and Why this plan |
| 3 Track | What is next, the steps bar, and the stage cards with ticks, comments, photos and suggestions |
| Activity | As before |

- The separate Photos tab is gone (the bar and **All** replace it). Journey and Records became Track and Diagnose; old links and
  notifications still open the right place.
- You, as the lead, get **Edit in my case** at the top of each chapter: it opens your case at the same chapter.
- On a phone and a tablet Overview and Activity are shown as icons so the three chapters keep their full names and numbers.
- A colleague still edits the two tooth charts as before (in Diagnose and in Plan), still waiting for your approval.
- The "How this page works" tour was rewritten for the new page.

**Test:** open a shared case → look at the row of chapters → open Plan → scroll down (the photos stay) → tap a photo → All.

## Things I decided myself (tell me if you disagree)

- The team page always uses the three chapters, even if "Connected case flow" is switched off in the Console.
- A colleague's tooth-chart addition that still waits for you is **not counted** in "N planned" until you approve it.
- The tour is not shown again by itself to dentists who already saw it; **How this page works** opens it any time.
- A phone narrower than 380 px hides the small 1-2-3 circles in the chain row so the names fit.
- The photo bar is not drawn for a case with no photos.
- I fixed two small things on the way: the dashed placeholder while dragging a step now has the step's shape, and the tablet page no
  longer jumps when "Choose a treatment" unfolds the chart.

## Not proven

- Hold-and-drag and the sticky photo bar on a **real** tablet and iPhone (I used simulated touch at tablet and phone sizes).
- "Full mouth" inside a real exported PowerPoint / PDF (covered by tests, not opened by me).

## Please review

- The Arabic: الفم كامل، الفك العلوي، الفك السفلي، العلوي الأيمن…, and the new team page words.

## Waiting for you

- Rounds 2 to 11 are on the test site waiting for your test. Say "merge" when you are happy.
- From earlier rounds: the two-phone notification test, the e-mail key for the test site, the own-cases plan decisions.
