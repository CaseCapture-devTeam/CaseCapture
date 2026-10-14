# Round 24: owner's test checklist

Each builder adds a section below under its own heading.

## Share page: the golden ring, and motion on every phone

On the **test site** once published; nothing is on `main`. No database change. Pictures to look at first: `docs/round-24-preview/share-gold-ring-*.png`.

- **The golden ring.** On the shared page's top bar, the "How it works" button now has one thin line of golden light that travels smoothly round its edge, all the time, one lap in about three and a half seconds. It is thinner and quieter than the blue sign-up button's glow beside it, and it does not glow or grow outside the button. In Arabic the light goes round the other way. The same ring is on the "How it works" button of the closing card at the end of the shared case. To check: open a shared link on your phone and look at the button for ten seconds (the light should travel evenly, not rush along the long sides and slow at the ends). Tap and hold it: it keeps going, and the keyboard focus line still shows.
- **It moves on your phones now.** Many phones switch on "less motion" by themselves (battery saver does it), and the app used to freeze these small cues there. Three small cues now keep moving gently on such phones, only 1.6 times slower: the little picture inside "How it works" (frame, lines, tick), the golden ring, and the blue sign-up button's breathing glow. Everything bigger (the story scenes, the slide-up bar, the gold fills, the Guide ring) stays calm and still for people who asked for less motion, exactly as before. To check: switch on "Reduce motion" / "Remove animations" in your phone's accessibility settings, reopen a shared link, and confirm the three cues move slowly. Then switch it off and confirm they move at the normal pace.
- **Very old browsers.** A browser that cannot draw the ring (very old Safari or Chrome) shows a steady thin gold edge instead of a moving one. Nothing breaks.
- **Not tried by us:** a real iPhone and a real Samsung phone. We tested in Chrome and in Safari's engine (WebKit) on a computer, with "less motion" on and off, in English and Arabic. Please look on your own phones and tell us if the light looks uneven there.

# Round 24 checklist

(Owner items are added when the folds round is finished.)

# Round 24 checklist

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
