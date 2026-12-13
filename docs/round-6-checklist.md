# Round 6: more chart options, the team page with tabs and a welcome tour, How it works in 3 parts, notifications: how to test it

Everything below is on the **test site** (casecapture.pages.dev). Nothing is on `main`. Built and checked on 2026-10-08 from your notes
of that day and your pop-up answers. Use made-up cases, not real patients.

Pictures: `docs/round-6-preview/` (15 pictures). The designs you chose from are in `docs/team-page-preview/`.

## 1. Notifications

| What you said | What it does now |
|---|---|
| "If the user opens the notifications it should mark all as read" | Opening the bell now marks **every** notification as read, including older ones that are not in the list. The red number goes away and stays away. A notification that arrives after you opened the bell shows as 1 |

Why it stayed at 8 before: only the 30 newest were marked, but the number counted all unread ones on the server.

**Test:** open the bell once. Reload the page and wait a minute: the number does not come back.

## 2. More options in both tooth charts

You asked to fill what is missing so every specialty can state the problem and the plan exactly. The full list for your review as a
dentist is in `docs/tooth-options-review.md` (167 finding options, 181 treatment options).

- **11 new findings:** pulp / periapical disease, pocket / bone loss, gum recession, tooth wear, discoloured, enamel defect, malposition,
  developmental anomaly, trauma, appliance on tooth, sensitivity. Each has its kinds inside (for example pulp: reversible pulpitis,
  irreversible pulpitis, necrosis, abscess, resorption…).
- **9 new treatments:** hemisection / root amputation, splint / fixed retainer, occlusal adjustment, removable denture tooth, surgical
  exposure, cyst / lesion surgery, replantation / transplantation, fluoride / preventive, recontouring.
- **More kinds under the existing items** (for example crown: endocrown, gold, strip crown, re-cement; implant: second stage, removal,
  peri-implantitis treatment).
- **Each specialty sees its own items first.** Endodontics starts with pulp disease, caries, filling, root canal treated. Periodontics
  starts with pocket / bone loss, recession, mobile. The rest is behind **More findings** / **More treatments**.
- **How a new item looks on the tooth:** letters or a simple shape, as you chose ("TR" trauma, "MP" malposition, a red triangle for pulp
  disease, blue stripes for a pocket). Existing drawings are unchanged, and old cases look exactly as before.
- New treatments also find their stage in "From your plan" (a cyst operation goes to a Surgery stage, a denture to the final prosthetic stage).

**Test:**
1. Open an Endodontics case → Clinical records → tap a tooth. The first items are the endodontic ones. Open **More findings**.
2. Choose "Pulp / periapical disease" → "Irreversible pulpitis". The tooth shows a red triangle and the Recorded list names it.
3. Do the same in a Periodontics and an Orthodontics case.
4. Treatment plan → tap a tooth → **More treatments**: the nine new ones are there.

**Please review:** the Arabic names of the new items, and tell me any item you would rename, remove or add. Any item can also be
renamed, hidden or extended from the Console (Content → Tooth chart).

## 3. The team page: tabs, activity and a welcome tour

| What you asked | What it does now |
|---|---|
| "More organized and aligned, friendly and attractive, for the lead and the whole team" | Design A (tabs), as you chose. A **header** always on top: progress ring, the next step, the team's faces, and one line that says what YOU can do on this case ("Your part: the Preparation stage. Tick its steps, add photos, comment anywhere" with **Go to my stage**). Then five tabs: **Overview · Journey · Records · Photos · Activity** |
| "Keep all their activity on the case with this page" | New **Activity** tab: who did what and when (ticked a step, commented, suggested, accepted, added photos, joined), newest first, grouped by day, with a count of what is new since your last visit. The newest five are also on Overview |
| "A quick tutorial when a dentist is invited: what to see, how to add his decisions, how to add photos" | The first time an invited dentist opens a shared case, a **welcome pop-up** names who added them and explains four things. **Show me on the page** then points at the real parts one by one (the tabs, your stage, Add photo, Comments, Suggest a change, Activity) with Back / Next. It shows once per dentist and can be opened again with **How this page works** |
| Lead version (your choice) | The lead gets their own short tour the first time: invite by name, decide on suggestions, follow the stages, the Activity tab |
| Charts on this page (your choice) | The Records tab shows the new top-view mouth and the tidy lists, read-only. The plan table shows values as chips ("Veneer 13 12 11 21 23") instead of long comma lines |

What is in each tab:
- **Overview:** suggestions waiting (the lead accepts or declines here), your own stage ready to work on, latest activity, the team with what each person may edit, export.
- **Journey:** the timeline and every stage. Your stage is highlighted; the others say whose they are.
- **Records:** the plan and the clinical records.
- **Photos:** all photos, then the photos of each stage.
- **Activity:** the full list.

**Test with two accounts:**
1. Lead: share a case, invite a colleague by name, and tick one stage for them. Open **Team page**: your lead tour shows once.
2. Colleague: open the case from the bell or from Shared with me. The welcome pop-up appears. Press **Show me on the page** and follow it.
3. Colleague: on Overview, tick a step of your stage, add a photo, write a comment, suggest a change.
4. Lead: open the Activity tab: all four actions are listed with a "New" mark. Accept the suggestion on Overview.
5. Try it on a phone and in Arabic.

## 4. How it works in three parts

| What you asked | What it does now |
|---|---|
| "Segment the full motion graphic into 3 pieces, so the user is not annoyed watching one long shot" | Three parts by topic: **1 Make a case** (9 scenes), **2 Treat, follow and share** (7 scenes), **3 Your account, your way** (6 scenes). On a PC they are three cards above the film; on a phone one compact row of three numbered buttons |
| Stop after each part (your choice) | A part ends on a card: "Next: Treat, follow and share" with **Play** and "Watch this part again". Nothing continues by itself. Watched parts get a tick |
| New dentist | Sees only Part 1 automatically |
| "See what's new" | Now plays only the scenes that are new since the dentist last watched, then offers the whole story |

The scenes themselves are unchanged; only their order was regrouped by topic.

**Test:** open **How it works**. Watch Part 1 to its end, press **Play** for Part 2, then pick Part 3 from the top. Check it on your phone.

## Small things to know

- On the team page, a colleague who was given no stage sees "You can comment and suggest changes on every stage", and the tour skips
  the steps about ticking and adding photos.
- The lead's **Manage sharing** button (and its tour step) appears on the device that holds the lead's own copy of the case.
- The tour's "step 1 of 7" count gets smaller when a step does not apply to that person.
- Watched ticks of How it works are kept per device.
- Still as before: in an Arabic case some stage names of the journey show in English (they come from the specialty's wording).

## Waiting for you

- `docs/own-cases-anywhere-plan.md`: your own cases on any device with only your e-mail and password, with real storage costs. Five
  decisions to take with pop-ups.
- Rounds 2 to 6 are on the test site waiting for your test. Say "merge" when you are happy.
