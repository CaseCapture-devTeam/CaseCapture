# Round 5: the mouth chart, "From your plan" without jumping, and photo zoom: how to test it

Everything below is on the **test site** (casecapture.pages.dev). Nothing is on `main`. Built and checked on 2026-10-08 from your notes of
that day and your pop-up answers. Use made-up cases, not real patients.

Pictures: `docs/round-5-preview/` (PC in English, light; phone in Arabic, dark). The three designs you chose from are in
`docs/chart-redesign-preview/`.

## 1. The tooth charts are now the mouth seen from above (design C)

| What you asked | What it does now |
|---|---|
| "Make it like the mouth, divided into 4 quadrants" | Both charts (Clinical records and Treatment plan) show the two arches seen from above, like your patient's page. Dashed lines split the 4 quadrants, and four buttons inside the mouth (**Upper right, Upper left, Lower right, Lower left**) select a whole quadrant |
| "When I tap a tooth it scrolls down to the choices" | It no longer scrolls. The choices open in a **pop-up**: on a PC beside the mouth, on a phone from the bottom. The page stays exactly where it was |
| "When you choose a tooth, an arch or several teeth, a pop-up shows the choices" | One tap on a tooth opens the pop-up at once. Several teeth: a quadrant button, **Whole mouth / Upper / Lower**, or **Add more teeth** in the pop-up (then tap the teeth and press **Done**). On a phone you can also press and hold a tooth, then slide your finger along the arch. On a PC: drag with the mouse, or Shift-click / Ctrl-click |
| "More interactive" | The pop-up shows the tooth's story first (Found → Planned → Steps → Finished, with Mark finished), then the choices. **‹ ›** step to the neighbouring tooth without closing (useful if a finger hits the wrong tooth). **Same as last** repeats your last choice in one tap (for example a crown on 16, then on 26). Choosing keeps the pop-up open so you can add a second item; **Done** closes it |

What a tooth shows: a small drawing seen from above, in the same colours as before. A crown is a thick ring, a filling a small square, a
root canal a dot in the middle, a missing tooth a dashed outline, an extraction a cross, and so on. Planned treatment on the plan chart
has a dashed blue ring around the tooth; today's findings show faded underneath. Finished teeth keep the small green tick and teeth in
progress the dot. The pictures in the pop-up and in the Recorded list use the same top-view drawings.

**Test:**
1. Open a case → **Clinical records**. Tap tooth 36: the pop-up opens and the page does not move. Choose "Caries", then press **›**: you are on 37.
2. Press **Same as last**: 37 gets caries too. Press **Done**.
3. Tap **Upper right**: 8 teeth are selected. Choose one item: all 8 get it. Use **Clear these teeth** to take it off.
4. **Treatment plan** → open the planning chart. Tap 16 → Crown. Press **Add more teeth**, tap 26, press **Done**, then **Same as last: Crown**.
5. On your phone: press and hold a tooth for half a second, then slide along the arch. Several teeth are selected.
6. Try the Arabic language and dark mode.

Also changed the same way: the small tooth chart for "the teeth of a step" in the Treatment journey, and the tooth picker of other clinical
forms (tap teeth to choose them, no pop-up there).

Unchanged: PowerPoint, PDF, the web page and the patient page still print the charts as before.

### Added after your first look (same day)

| What you said | What it does now |
|---|---|
| "The legend is not important and takes area" | Removed from both charts |
| "Recorded must be organized, not every record entering the next one" | **Recorded** (and **Planned treatment** on the plan chart) is now one tidy list: each record has its own row with its small drawing, its name (the kind on a second quiet line), the number of teeth, and the teeth as small number chips underneath. Tap a row to select those teeth on the mouth and open the pop-up for them |

## 2. "From your plan" (Treatment journey)

| What you asked | What it does now |
|---|---|
| "When I tap a chip it scrolls the page to the stage, so I scroll back again and again" | It no longer scrolls. The chip changes in place to "Added → (stage)", with a small **Show** button that jumps there only if you tap it |
| "All chips are added to one stage, not to the right one" | Each suggestion finds its stage by meaning. First by specialty: a root canal goes to an Endo stage you added, scaling to a Perio stage, an implant to an Implant / Surgery stage, a crown to a Prosthodontic stage. Then by the stage's name and usual steps. When it is not sure, the chip has a dashed border and says **→ Choose a stage**; tapping it opens the list of stages |
| | **Add all** adds every suggestion it is sure about, each to its own stage. The message tells you how many still need a stage |

**Test:**
1. Plan a crown on 16 and 26 and a root canal on 26. Add an Endo stage with **Add stage**.
2. Open **Treatment journey**. The root canal goes to the Endo stage, the crown to the final prosthetic stage. Tap them; the page stays still.
3. Press **Show** on one: now it scrolls to that stage.

## 3. Zooming a photo in the web page (your other note)

In the interactive web page (and a shared link), a photo opens with a new first tool, **Move and zoom** (a hand). The pen, highlighter
and laser are one tap away.
- **Phone:** spread two fingers to zoom in, pinch to zoom out (this works even while the pen is selected), drag with one finger, double-tap to go back.
- **PC:** the mouse wheel or touchpad zooms toward the pointer, drag to move, double-click to go back, **+ / − / Fit** buttons, and the keys + − 0.
- Drawings stay on the same spot of the photo while you zoom. Zoom goes up to 6× and resets when you close the photo or open another.

**Test:** export a case as a web page, open it on your phone, tap a photo and spread two fingers.

## Changes I made myself after checking on screen

- Empty back teeth showed a "+" (the grooves of the molar), which looked like an "add" button. Removed.
- The legend and the choices in the pop-up still used the old side-view tooth pictures. They now use the same top-view drawings as the mouth.
- In the photo viewer, right after dragging a photo, the first tap on a toolbar button did nothing. Fixed.

## Please review

- The top-view drawings: is each one clear to you as a dentist? Tell me any you would draw differently.
- Arabic words of the pop-up: "مثل الأخير" (Same as last), "إضافة أسنان أخرى" (Add more teeth), "اضغط على أسنان أخرى" (Tap more teeth).
- The Arabic hint of the photo viewer: "اقرص أو مرّر العجلة للتكبير · اسحب للتحريك · انقر مرتين للعودة".

## Known limits

- On a phone the front teeth are about 36 px wide (the depth is over 44 px). If a finger lands on the neighbour, use **‹ ›** in the pop-up.
- On a phone, while the pop-up is open, you move between teeth with **‹ ›** or **Add more teeth**, not by tapping the mouth behind it.
- A pen line drawn on a zoomed photo looks slightly soft. Once zoomed in, a tap on the dark edge no longer closes the photo (use ✕).
- Found while testing, not changed: in an Arabic prosthodontics case, the stage names of the journey show in English ("Try-in &
  cementation"). That comes from the specialty's wording and can be fixed in the Console's content or in a later round.

## Plan waiting for you

`docs/own-cases-anywhere-plan.md`: your own cases on any device with only your e-mail and password, with real storage costs. I will
ask you five decisions with pop-ups when you are back.
