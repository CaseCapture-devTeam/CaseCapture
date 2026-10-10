# Round 16: move a step to another stage

On the **test site** (casecapture.pro). Nothing is on `main`. Built on 2026-10-10 from your question ("the user can move a step from
one stage to another easily, right?") and your three pop-up choices. No database change. Use made-up cases.

## What changed

| Before | Now |
|---|---|
| Hold and drag only changed the order **inside one stage** | Hold a step and **drag it into another stage**. The stage under your finger gets a coloured outline, and a dashed gap shows where the step will land |
| A step's stage could only be changed in the tooth pop-up or on a problem row in Plan, and only for steps made from the tooth chart | **Every step** can move, including one you typed by hand |
| Track's "…" menu had no way to move a step | New line in the step's "…" menu: **Move to stage…**. It opens a short list of the stages; one tap sends the step to the end of that stage |
| A ticked step could not change its stage | A **ticked (done) or skipped step moves too**, and keeps its tick and its date |
| | After every move: a message **"Moved to … · Undo"** |

Also fixed on the way: a stage with one step now reads "1 step" (it said "1 steps"), with the right Arabic forms.

## Where

- **Plan** → "Treatment steps, in order" (open it): drag between the stage columns, or the "…" at the end of a step → Move to stage…
- **Track**: drag between the stage cards, or the step's "…" → Move to stage…
- The older step screen (when "Connected case flow" is off): drag only.
- Not in this round: the team page. In a shared case you (the lead) move steps in the editor, as with every other change to the plan.

## Good to know

- Stages in Track are tall, so the next stage is often off the screen. While you hold a step, **bring your finger near the bottom (or
  top) edge and the page scrolls by itself**; then go to the stage. For a long way, the menu line is quicker.
- Dropping on a stage's **title**, or on a stage with no steps, puts the step at the **end** of that stage.
- Letting go in the thin gap between two stages counts as the nearer stage. Letting go well outside the stages cancels: nothing changes.
- The step's **photos, teeth, tick and date go with it**, and the tooth chart still knows the step.
- The app still never joins steps by itself: if the new stage already has a step with the same name, the moved one becomes "… (2)".

## Test

1. Open a case with steps in at least two stages → **Track**.
2. Tick the first step. Hold it, drag it down into the next stage, between two steps there, and let go. Look: it is there, still ticked,
   with its date. Tap **Undo** in the message.
3. On another step tap "…" → **Move to stage…** → choose a stage. Look: it is at the end of that stage.
4. **Plan** → open "Treatment steps, in order" → drag a step from one column to another.
5. Repeat step 2 on your phone, in Arabic.

## How I checked

- In a real browser on my local copy: PC size with the mouse, tablet size with real touch (hold, then drag), phone size in Arabic; in
  Track and in Plan. Each time: drag into the middle of another stage, Undo, drop on a stage's title, let go in a gap, and the menu line.
  The ticked step kept its tick and date every time; the page never scrolled sideways; no errors.
- All tests: web 11,328 passed; type check clean; the code-style check unchanged.
- Pictures: `docs/round-16-preview/`.

## Not checked (yours)

- A real tablet and a real phone: the feel of the long press, and the page scrolling by itself while you hold a step near the edge.
- The new words, especially the Arabic: "نقل إلى مرحلة…", "انقل هذه الخطوة إلى", "هي هنا الآن", "نُقلت إلى …".
- One thing to look at on the tablet: when a step leaves its stage, that stage closes the empty place at once, so the stages under it
  move up by one row while you are still holding the step. What you see is always where it lands. If it feels jumpy, tell me and I will
  keep the empty place open until you let go.

## Added the same day: the menu on "Shared with me"

- **What was wrong:** on a phone (and a small tablet), the **Shared with me** tab had no bottom menu, no bell and no chat bubble, so there
  was no way to go Home from it. The app was treating that tab as if you were inside a case.
- **Now:** the tab is an ordinary page of Cases, like "My templates": bottom menu, bell and chat bubble are back. Opening a shared case
  still gives the whole screen to the case, with "Back" to the tab, as before.
- **Test:** phone → Cases → Shared with me → the bottom menu is there → tap Home.

## Waiting for you

- Rounds 2 to 16 are on the test site waiting for your test. Say "merge" when you are happy.
