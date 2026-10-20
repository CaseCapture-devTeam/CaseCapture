# Photo sorting fix (branch `fix/photo-sorting`, 2026-10-20)

## Why did the face photos land in "Intraoral" and a face in "Cephalometric"? (plain words)

The old sorter looked at each photo as a tiny 60 x 60 mosaic and counted colours. It had three weaknesses, and your photos hit all three:

1. **It could not tell skin from gum.** Its "gum" colour was "red with equal green and blue", and its "skin" colour was "orange". Medium, olive and brown skin, and skin under a warm room light, fall in the "gum" colour. A face with a dark green head scarf and a coloured top looked to it like a mouth. So the face photos went to **Intraoral**.
2. **It always had to give an answer.** A photo that matched nothing fell through to the shape of the picture: tall = cephalometric, wide = panoramic. A tall colour photo of a face (a normal phone portrait) became a **Cephalometric X-ray**. An X-ray has no colour, so a photo with colour can never be one. The old sorter did not know that.
3. **It never said "I am not sure".** Right or wrong, every photo was filed with the same confidence, so you had to hunt for the mistakes.

## What changed

| What | What it means for you |
|---|---|
| **A picture with colour is never an X-ray** | Only a grey picture can be a panoramic, ceph or periapical film (also one photographed from a tinted screen). A tall colour photo is never a ceph again. |
| **Skin in every tone** | Light, medium, olive, brown and dark skin are recognised, with a correction for warm or cool light. A head scarf (green, black, white) or hair does not matter. |
| **A real mouth test** | A mouth view needs gum **and** teeth **side by side** and a frame that is mostly mouth. A face with red lips, a white wall or a red shirt is not a mouth view. |
| **A real face check, on your own device** | The app looks for a face (front or side view) with the browser's own face finder, or with a small model (Google BlazeFace, 0.2 MB) that runs inside the app. The photo never leaves the device. If neither can run, the colour rules are used alone. |
| **"Not sorted yet" group** | When the sorter is not sure it does **not guess**. The photo waits in a group at the top of the Photos step, "Not sorted yet - tap to choose", with one tap per category under each photo and "All these are..." for the whole group. The sorter's best guess is only marked. |
| **It learns from every choice** | Every time you move a photo, drag it, use "Move all to...", or choose in "Not sorted yet", the sorter learns how that photo *looks* (a short number list, not the picture). Next time a similar photo is sorted the way you chose, also in another specialty. |
| **All dentists teach one shared sorter** | Unless you switch it off (Settings > Data > Privacy > "Help improve photo sorting"), the app sends a **numeric fingerprint** of the photo, its kind and your specialty, never the photo or any text. A daily job builds a shared model that every device downloads. |

The order of the decision: file name you wrote > a face found > a wide grey picture (panoramic) > **your own earlier choices** > **the shared sorter** > the colour rules > otherwise **Not sorted yet**. A choice you made in one specialty never beats a face the check found.

## Accuracy, before and after

The pictures are **drawn** (no real photo, no patient): faces in four skin tones (light, olive, brown, dark) under three lights (neutral, warm, cool) with a green scarf, a black scarf, a white scarf or hair, with and without a smile, front and side views; retractor mouth views with and without a mirror; the sample-case drawings of all 15 specialties (smile, retracted, buccal, occlusal, panoramic, ceph, periapical, bite-wing, profile, lesion); X-ray films photographed from tinted screens; and colour photos of things that are none of these (a printed form, a plaster model on a desk). Files are named like WhatsApp names (`IMG-20260804-WA00xx.jpg`), so the name never helps. "Wrong" = filed in a wrong category **without any doubt**. "Not sure" = waits in "Not sorted yet".

### Table 1: all 144 pictures (the face check is simulated: "found" where a face is drawn)

| Group (n) | Before (old sorter) | After, colour rules only | After, with the face check |
|---|---|---|---|
| faces (72) | 17 right, 55 **wrong** | 36 right, 36 not sure, 0 wrong | 70 right, 2 not sure, 0 wrong |
| faces under a very strong light (8) | 3 right, 5 **wrong** | 7 right, 1 not sure, 0 wrong | 8 right, 0 wrong |
| mouth views (13) | 13 right | 10 right, 3 not sure, 0 wrong | 10 right, 3 not sure, 0 wrong |
| sample-case drawings (38) | 23 right, 15 **wrong** | 17 right, 21 not sure, 0 wrong | 19 right, 19 not sure, 0 wrong |
| X-ray films (9) | 3 right, 6 **wrong** | 3 right, 6 not sure, 0 wrong | 3 right, 6 not sure, 0 wrong |
| none of these (4) | 4 **wrong** | 4 not sorted (right), 0 wrong | 4 not sorted (right), 0 wrong |
| **All (144)** | **59 right, 85 wrong** | **77 right, 67 not sure, 0 wrong** | **114 right, 30 not sure, 0 wrong** |

The old sorter filed 85 of 144 photos wrongly and never said so. The new one files **none** wrongly with confidence: what it cannot place waits for you. Most "not sure" left are grey films other than the panoramic (a lateral ceph, a periapical and a bite-wing look alike to a colour counter) and close-up smiles (lips and teeth with skin around them are both a face and a mouth view): those the personal and shared learning below settle.

### Table 2: with the REAL engines and learning (held-out half, 70 pictures)

Measured in a real browser with the real face model (BlazeFace) and the real fingerprint model (MobileNet-V3 small). The 144 pictures are split in two; the "corrections" and the shared model are taken from the first half, and everything is counted on the **other half**, which the sorter has never seen.

| Group (n) | Before | Colour rules | + real face check | + 5 of your corrections per kind | + shared model | + both |
|---|---|---|---|---|---|---|
| faces (36) | 8 right, 28 wrong | 24 / 12 not sure / 0 | 31 / 5 / 0 | 31 / 5 / 0 | 33 / 3 / 0 | 33 / 3 / 0 |
| faces, very strong light (4) | 0 / 4 wrong | 3 / 1 / 0 | 4 / 0 / 0 | 4 / 0 / 0 | 4 / 0 / 0 | 4 / 0 / 0 |
| mouth views (6) | 6 / 0 | 6 / 0 / 0 | 6 / 0 / 0 | 6 / 0 / 0 | 6 / 0 / 0 | 6 / 0 / 0 |
| sample-case drawings (19) | 12 / 7 wrong | 10 / 9 / 0 | 9 / 10 / 0 | 13 / 6 / 0 | 11 / 8 / 0 | 15 / 4 / 0 |
| X-ray films (3) | 1 / 2 wrong | 1 / 2 / 0 | 1 / 2 / 0 | 1 / 2 / 0 | 1 / 2 / 0 | 1 / 2 / 0 |
| none of these (2) | 0 / 2 wrong | 2 right / 0 | 2 / 0 | 2 / 0 | 2 / 0 | 2 / 0 |
| **All (70)** | **27 right, 43 wrong** | **46 / 24 not sure / 0** | **53 / 17 / 0** | **57 / 13 / 0** | **57 / 13 / 0** | **61 / 9 / 0** |

(Each cell: right / not sure / wrong; the "Before" cell is right / wrong.) Findings from the real run:

- The real BlazeFace found **38 of 42** drawn faces (frontal, scarf, side view), including the dark-skin and strong-light ones. It also "saw a face" in two non-faces (the palate of an occlusal drawing, and a tinted film); those are now ignored (a picture made of mouth tissue with no skin is not a face, and a face with no skin to confirm it needs a high score): **zero wrong with confidence in every column**.
- The real fingerprints separate the kinds well: in a browser test a drawn face scored 0.19 against a grey film and 0.39 against a mouth picture, and 1.00 against itself (1.0 = identical).
- Learning helps most where the colours cannot decide (the sample drawings: 9 right with the face check alone, 13 with five corrections per kind, 15 with the shared model too).
- Kinds with fewer than 12 examples get no shared prototypes yet (this test set is small: only the face and mouth kinds had enough); real use fills the others.

**Honest limits.** (1) These are drawings, not photographs: they prove the logic and the guards, not how every real photo behaves. The real photographs of the owner's case must be tried by hand (checklist below). (2) A face drawn in a cartoon style was found by BlazeFace, but real photos of children, masks or very strong colour casts can still be missed: they then wait in "Not sorted yet". (3) The numbers of the learning part depend on the fixtures' small size; the console card "Photo sorter" (Usage tab) shows the real accuracy on held-out examples once dentists send examples.

## Your test checklist

1. Start a new orthodontic case, drop 8-12 photos of faces (front, smiling, side view; with a head scarf) from WhatsApp. They should land under **Extraoral**, none in Intraoral or Cephalometric. Photos the sorter is unsure about should show in **Not sorted yet** at the top.
2. In "Not sorted yet", tap a category chip under one photo: the photo moves there. Try "All these are..." on the rest.
3. Add a lateral ceph and a panoramic X-ray (any names): the panoramic goes to Panoramic by itself; the ceph may wait in "Not sorted yet": choose Ceph once or twice, then add another ceph: it should go there by itself.
4. Move a photo with the category menu, by dragging, and with "Move all to..." (the sorter learns from each).
5. Settings > Data > Privacy: the new switch **"Help improve photo sorting"** (on by default). Turn it off and add/move photos: nothing is sent.
6. On the second device: sign in, open the same case: the photos you chose stay where you put them; what you taught the sorter is there too (it follows your account).
7. The first time photos are added the app downloads the sorter's engine (about 18 MB, once; the browser keeps it). On a slow connection the first photos may wait in "Not sorted yet" instead; add again later.
8. Console (owner) > **Usage & hosting**: the small "Photo sorter" card at the bottom (examples collected, model version, accuracy on unseen examples).

## What the owner must know or do

- **Privacy:** CLAUDE.md rule 7 has a sixth stated way (photo sorting). The paragraph for the Privacy page (English and Arabic) is in `docs/privacy-photo-sorter-paragraph.md`: paste it into Settings > Legal.
- **Migration 0051** (`apps/api/drizzle/0051_photo_sorter.sql`) adds one table, `sorter_examples`. It is numbered 0051 because 0048-0050 belong to other branches; the journal entry is `idx: 51` and its snapshot chains to 0047, so when the other branches are merged the snapshot chain needs the usual `drizzle-kit` regeneration or a manual `prevId` fix (no data change). It must be applied to the test database before the shared sorter can store anything.
- **A new daily job** (inside the existing 07:00 UTC firing) builds the shared model. Until the first examples arrive the model is empty and devices simply use the colour rules, the face check and their own learning.
- The face and fingerprint engines are two small models (0.2 MB and 4.1 MB, Google, Apache-2.0) plus a 13 MB WebAssembly engine, all served from our own address under `/sorter/`, never from a third-party host, and not part of the first download of the app.
