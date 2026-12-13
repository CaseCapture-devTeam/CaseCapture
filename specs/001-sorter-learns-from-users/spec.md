# The photo sorter learns from every dentist, all the time

Owner decision 2026-11-27: no public picture sets, no download, no GitHub job. The app learns only from what dentists do, automatically.

## Stories

| # | Who | What happens | What the app does |
|---|---|---|---|
| S1 | Dentist, first day (no brain yet) | Adds photos | Rules + face check + own habits, as before; unsure photos wait in "Not sorted yet" (one tap). |
| S2 | Dentist | Moves a photo, or picks its kind in "Not sorted yet" | Teaches: correction (or confirmation) with the fingerprint **and the 21 extra numbers**. The photo is marked "taught". |
| S3 | Dentist | Exports a case | **Silent yes**: every photo the sorter placed and the dentist left there is sent once as "right" (`auto_ok`). Not sent: moved photos (already taught), photos still in "Not sorted yet", photos added straight to a category (steps, before/after pictures), the sample case, kinds about the story (during/final/cover). At most 60 per export. |
| S4 | Dentist, "Help improve photo sorting" OFF | Moves / exports | Nothing is sent or marked; their own devices still learn. |
| S5 | Server, every night | The daily job | Trains the brain from the newest 1,500 examples per kind that carry extra numbers; holds back 25% of **dentists** for the test; switches a kind ON only when taught by ≥10 dentists, ≥100 photos, ≥20 test photos, and right ≥97% when it names that kind, naming ≥50% of that kind by itself. |
| S6 | A careless dentist | Files many photos wrongly | One account counts at most 150 photos per kind; an account whose photos the first brain confidently disagrees with (>30%, ≥20 photos) counts for a quarter. |
| S7 | Any device | Opens the app | Downloads the shared model at most once a day; uses the brain only for kinds that are ON and above the confidence line. Own habits (personal kNN) and a descriptive file name still come first. |
| S8 | Owner | Console → Usage → Photo sorter | Sees per kind: "Sorts by itself" (accuracy on new dentists, how many taught it) or "Still learning" with the reason in plain words. |
| S9 | Dentist | "Sort again" | Re-sorts only photos the sorter placed; stores the extra numbers on old photos; a re-placed photo may be confirmed again at the next export. |
| S10 | Account deleted | — | Examples (with extra numbers) are deleted with the account (cascade), as before. |

## What travels (privacy)
Per example: kind, specialty id, right/corrected, 64-number fingerprint, **21 extra numbers** (14 colour measurements, face found / score / area / sideways, frame shape, camera yes/no/unknown, gray). Never the picture, file name, case, patient, date, text, or where a face is. Strict schema: anything else is refused (422).

## One formula
`packages/shared/src/sorterBrain.ts`: `extrasOf` (device) → `brainInput` → `trainBrain` (server) / `askBrain` (device). The server and the device read the same list in the same order (`SORTER_EXTRA_VERSION`).

| Number | Where it shows | Must equal |
|---|---|---|
| Examples with extras | Console card (`withExtras`) | rows with `extra is not null` |
| Kind ON | Console row + device behaviour | `brain.on` in the downloaded model |
| Accuracy per kind | Console row | precision on held-out dentists in `trainBrain` |

## Data model
Migration `0058_sorter_extras`: `sorter_examples.extra text` (nullable JSON). Also journals the existing hand-written `0057_maintenance_jobs` (it was missing from the journal, so a local Node database never created that table). Photo record (device only): `extra?: number[]`, `taught?: boolean`.

## Cost
Nightly training at full size (7,500 photos): about 2 s of CPU (measured). One extra read group in the same single database call; model size limit unchanged (< 60 KB).
