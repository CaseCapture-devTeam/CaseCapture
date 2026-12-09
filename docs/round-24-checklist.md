# Round 24: owner's test checklist

Everything here is on the **test site** (casecapture.pro). Nothing is on `main`. No database change in this round.
Pictures: `docs/round-24-preview/`.

## Share page: the golden ring, and motion on every phone

On the **test site** once published; nothing is on `main`. No database change. Pictures to look at first: `docs/round-24-preview/share-gold-ring-*.png`.

- **The golden ring.** On the shared page's top bar, the "How it works" button now has one thin line of golden light that travels smoothly round its edge, all the time, one lap in about three and a half seconds. It is thinner and quieter than the blue sign-up button's glow beside it, and it does not glow or grow outside the button. In Arabic the light goes round the other way. The same ring is on the "How it works" button of the closing card at the end of the shared case. To check: open a shared link on your phone and look at the button for ten seconds (the light should travel evenly, not rush along the long sides and slow at the ends). Tap and hold it: it keeps going, and the keyboard focus line still shows.
- **It moves on your phones now.** Many phones switch on "less motion" by themselves (battery saver does it), and the app used to freeze these small cues there. Three small cues now keep moving gently on such phones, only 1.6 times slower: the little picture inside "How it works" (frame, lines, tick), the golden ring, and the blue sign-up button's breathing glow. Everything bigger (the story scenes, the slide-up bar, the gold fills, the Guide ring) stays calm and still for people who asked for less motion, exactly as before. To check: switch on "Reduce motion" / "Remove animations" in your phone's accessibility settings, reopen a shared link, and confirm the three cues move slowly. Then switch it off and confirm they move at the normal pace.
- **Very old browsers.** A browser that cannot draw the ring (very old Safari or Chrome) shows a steady thin gold edge instead of a moving one. Nothing breaks.
- **Not tried by us:** a real iPhone and a real Samsung phone. We tested in Chrome and in Safari's engine (WebKit) on a computer, with "less motion" on and off, in English and Arabic. Please look on your own phones and tell us if the light looks uneven there.

## Clinical forms

What changed, in plain words: every clinical form (orthodontics, cephalometric, TMD, implants, canals and the rest) now reads like one calm sheet. Each measurement is one row: the name, the box with its unit inside, a short sentence about what the number means, and a small status tag at the far end. Try it on your phone first.

1. **Open Diagnose on an orthodontic case, on your phone.** Open "Orthodontic analysis". Names, boxes and the section titles start on one straight line. A number outside its norm has a thin coloured bar in the margin (amber for high or low, red for a flag). The tag at the end says it in words too ("High", "Low", "Flag"), so you never depend on colour.
2. **Tap the amber "3 outside the norm" tag in a section.** The screen goes to the first row outside the norm and outlines it for a moment. Tap again for the next one. In a long form (the cephalometric one) use "All | Outside the norm" at the top to see only the problems, then "All" to come back. Nothing is deleted.
3. **Right and left in one grid.** Molar and canine relationship are one small table: the answers down the side, "Right" and "Left" columns, a round target for each. Tap a target to choose, tap it again to clear. In Arabic the patient's right stays on the same side as on the tooth chart.
4. **Upper and lower numbers share a row.** Crowding upper and lower, blood pressure (systolic and diastolic), height and weight, and similar pairs: one name, two boxes with small captions. "Shifted to Right or Left" sits beside the midline number.
5. **Values filled in from the cephalogram.** The six rows in "From the cephalogram" are one short row each: the value, "From ceph" and the measurement that gave it (for example "FMA 33°"). Tap "Change" to see the answers under the row; choosing one pins your own value. "Use ceph value" gives the short row back.
6. **Typing numbers.** The keyboard shows "Next": it jumps to the next box of the section, and after the last box it closes. The number is selected when you enter a box, so you just type over it. Arabic digits and a comma instead of a point work. For a number that can be negative (overjet), a small plus-minus button appears inside the box while you type in it.
7. **Choices.** Every choice group is one group for the keyboard: Tab stops once, the arrow keys move and choose. The expected answer ("None", "Class I") looks quiet when chosen; a worrying answer looks stronger.
8. **Lists with points** (case complexity, risk checklists): the answer on the left, its points on the right, and a running total in the section header ("Score 21").
9. **Repeated items** (implant sites, canals, lesions): each one is a small block with its number, its name and the move and remove buttons on one line. "Add" is at the end.
10. **Other screens that now line up the same way:** the Patient step, the gum chart "Grade and extent" panel, the cephalometric "Read values" dialog, the norms editor in My templates, the tooth options editor and the Owner Console settings.
11. **Look at it in Arabic and in dark mode.** Nothing should stick out sideways at the phone width, the coloured bar flips to the other margin in Arabic, and every tag keeps its words.

Not changed on purpose: the numbers, the norms, the wording of the findings and everything saved in your cases. Two columns of rows on a wide screen were tried and left out: the names wrapped to three lines, which brought the crowding back.

## Folded segments (Plan, Records and every similar one)

What changed, in plain words: every part of the app that opens and closes now looks and behaves the same way. Where the parts are steps in an order (Records, Plan), they sit on one line with numbers, like stations on a rail.

1. **Open Plan on a case, on your phone.** You see four numbered steps on one line: Choose treatments, Treatment steps, Plan summary, Why this plan. The step you are on has a filled blue number and a soft blue band. A finished step has a green tick and shows its result under its name. The line is green through what is finished and dashed after where you are.
2. **The bar above the steps** has one piece per step ("2 of 4 done"): green for finished, blue for the one you are on, grey for the rest.
3. **Steps 2 and 3 are not called "done" too early.** Until every problem has a treatment they say "3 steps so far" and "Written so far", with a dashed ring, not a green tick.
4. **Open a long step and scroll.** The step's name stays at the top of the screen while you scroll inside it, so you always know where you are. Tap that name to close the step: the page stays where your finger is.
5. **Finish a step while looking at it.** The number turns into a tick with a small pop and the line fills green down to the next step. On a phone set to "less motion" it only fades softly.
6. **"Next" at the foot of an open step** takes you to the following step ("Next: Case complexity"); after the last Plan step it says "Next: Track".
7. **Records (Diagnose page)** works the same way, and the Tooth chart step can now be closed like the others.
8. **Other places that now open and close the same way:** Export "Fine-tune", the photo shot checklist, Wallet history, Google Drive "More options", the team invite ways, My templates (the clinical tools list and "Short names"), and in the Owner Console: Insights details, Settings "Advanced", Plans "Packs", History and the request details.
9. **Look at it in Arabic and in dark mode.** The rail moves to the right side in Arabic. Nothing should stick out sideways on a phone.

Not changed on purpose: the Track stage cards (you drag them, so they stay as you know them) and the gold rewards box on Home.

Not tried by us: a real iPhone (the notch area at the top) and how close the rail sits to the screen edge on your own phones.
