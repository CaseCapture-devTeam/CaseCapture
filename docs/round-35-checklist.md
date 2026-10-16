# Round 35 — One treatment list for both pop-ups

Branch `feat/one-treatment-catalogue`. Pictures: `docs/round-35-preview/`.

## What changed (plain words)

1. **One list, not two.** The pop-up of a tooth and the pop-up of a problem that is not on a tooth now choose from the SAME list. **Browse all by specialty** shows the same tiles with the same numbers in both: Orthodontics 15, Prosthodontics 7, Restorative 5, Endodontics 3, Periodontics 3, Implant 1, Surgery 4, Children 3, Other 2 (plus your own treatments under Other).
2. **Orthodontics holds both kinds.** The tile opens on the tooth move first (Orthodontic movement), then the 14 whole-mouth groups (Appliance system, Extraction pattern, Space gaining, Anchorage, Expansion, Growth modification, Vertical control, Elastics & mechanics, Habits & function, Impacted / missing teeth, Surgery & team, Finishing & detailing, Retention, Aligner mechanics). In a Clear Aligners case Aligner mechanics, Appliance system and Space gaining come first.
3. **Each treatment knows where it is used:** on teeth (crown, extraction, root canal ...), for the whole mouth (rapid expander, Hawley retainer ...), or both (scaling, fluoride, sealants, whitening, night guard, denture, occlusal adjustment, observe).
4. **A tooth treatment chosen for a problem with no teeth asks "Which teeth?" right there.** A map with Full mouth / Upper / Lower and the four quarters. **Done stays grey until you pick a tooth**, and the line beside it says "Pick the teeth for Crown · zirconia". For a "both" treatment (scaling) it starts on Full mouth. After Done the treatment goes on those teeth in the tooth chart, its plan line and its step are written as usual, and the problem is answered. Tap it again in the pop-up: it comes off the problem and off the chart.
5. **A whole-mouth treatment chosen from a tooth's pop-up** is written for the whole mouth (its plan line and step; no mark on any tooth) and answers the tooth problem you came from ("Planned" instead of "Not planned yet").
6. **Search finds every item in both pop-ups.** "Other (write a note)" in a problem pop-up opens "Add your own".
7. **Your own treatments appear in both** (Browse > Other / My own). A pencil changes a tooth one in the tooth pop-up and a whole-mouth one in the problem pop-up.
8. Nothing you published or saved changes: the whole-mouth groups are added by the app itself, never into the tree you publish from the console, so an older app version reads your published tree exactly as before.

## What is different from round 33 (please check)

- The plan rows of other specialties (for example Invisalign under "System" in Clear Aligners, or a perio template's own presets) are no longer separate tiles in the problem pop-up: the one list replaces them. They still show if you chose them before ("You use most", "On this problem").
- In Clear Aligners the order of the items inside a group (Clear aligners first, IPR first) is now only kept for the groups themselves, not for the items inside them.

## Test on the phone and the PC

- Plan > a problem that is not on a tooth > Choose a treatment > Browse all by specialty: you see all nine tiles. Open a tooth problem's pop-up (for example Missing teeth > Choose a treatment) > Browse: the same nine, the same numbers.
- Problem pop-up > Browse > Prosthodontics > Crown > zirconia: "Which teeth?" opens. Done is grey with the reason. Tap two teeth: the line says the teeth, Done turns on. Done: the plan line, the step and the chart marks are there, and the problem says Planned.
- Same problem > the chip under "On this problem" > tap it: the crown goes off the chart too.
- Search "scaling" in a problem pop-up: it asks which teeth and starts on Full mouth.
- Tooth pop-up > Browse > Orthodontics > Retention > Hawley retainer: the retainer's line is in the plan, no tooth gets a mark, the problem you came from says Planned. Go Back to the first screen: it is ticked under "On this problem".
- Arabic: everything reads right to left (the "Which teeth?" question too).
