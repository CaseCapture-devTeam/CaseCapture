# Round 32 — Other problems: where a point comes from, and the same pop-up as the tooth

Branch `feat/other-problems-popup`. Pictures: `docs/round-32-preview/`.

## What changed (plain words)

1. **Every row says where it comes from** (small grey line under the title).
   - "Key finding · Dental problem · from Orthodontic analysis: Overjet 7 mm" — a point a clinical tool wrote.
   - "Key finding you typed", "Dental problem" (a chip you typed in that column), "From Cephalometric analysis: Gonial angle 115°" (a reading from your records).
   - The group that held the starred points without a column is now called **Key findings** (it comes first). "Other points" remains only for a point that is neither a key finding nor in a column.
2. **The same problem is one row.** A key finding, its column problem and the reading that suggests both (for example "Increased OJ", "Increased overjet" and the overjet reading) are now ONE row. Treatments chosen earlier under any of them are still there; they move under the row's own key the next time you change that row.
3. **"Choose a treatment" is the tooth pop-up's picker.** Search box first, "Suggested for this problem" tiles (your habits first, then the starter list; "answers 2" when several problems are ticked), then tiles with a small letter mark, one group per plan part (Appliance, Extractions, Anchorage…; "Show n more" when a group is long). Phone: bottom sheet. PC: dialog.
4. **Add your own** (same form as the tooth pop-up, plus "Goes in this part of the plan"): saved to your own list for all your cases, ticked at once, offered again in its plan group (or "My own"), with a pencil to change it or stop offering it. It travels with your other settings (library, backup).

## Test on the phone and the PC

- Open a case with an orthodontic analysis and a cephalogram, go to Plan, open "Other problems": each row has its grey line; the star rows are not mixed up with the same problem again.
- Tap "Choose a treatment": type "mini" in the search, tap Miniscrew; clear the search; tap Add your own, write a name, pick a part of the plan, Save: the tile is ticked and the plan line + step are made.
- Open another problem and another case: your tile is there, not ticked.
- Select two problems, open the pop-up: "answers 2" shows on a suggestion that fits both.
- Arabic: the same, right to left.

## Known limits

- On PC the pop-up is a centred dialog (the tooth pop-up is a popover beside the mouth map, which has no counterpart here).
- The treatment names of the starter lists are English only (as before); your own items are saved under one name for both languages.
