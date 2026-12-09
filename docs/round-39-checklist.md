# Round 39: what to test (test site only: casecapture.pages.dev / casecapture.pro)

Everything below is on the **test site**. Nothing is on the real site. Each line says what to do and what you should see.

## 1. Updates reach the newest version (most important)
Details: `docs/update-fix-2026-10-20.md`.
1. On your phone or tablet, open CaseCapture once. If it still shows the old version, close it fully and open it again. This is needed one time only.
2. I publish something new. Open the app on the phone. **You should see:** the short "Updating…" ring, then the new version, with no key press.
3. If the phone is offline, the app opens as it was and updates the next time it is online.

## 2. Which problem each step is for
1. **Track:** under each step there is a small line, "for ● Upper crowding". Each colour is one problem. A step shows the colour and name of the problem it treats. A problem with no treatment yet has a grey ring.
2. **Track → By problem:** one card per problem with "5 of 7 done". A step that treats two problems shows under both, with "also in…".
3. **A step you typed yourself:** you see "Link to a problem? ● …". Choose Link, Pick another or Not now. In "What is this step for?", the **Suggested** problems are on top.
4. **Plan:** choose a treatment for "Lower tooth-size excess", then rename its step in Track. **It stays linked.**
5. **Plan, a problem not planned yet → ⋯:**
   - **Not treating this:** it stops waiting, and Undo works.
   - **Remove from the list:** it is hidden from the list, and Undo works.
   - **Treated by steps already planned…:** choose an existing step. The counts ("Planned 12 of 14", "to plan") follow your choice.

## 3. Diagnosis rows as you chose them
Choose a finding on 16, then on 46, separately. **You should see two rows**, each with its own camera, its own photos and its own star. Choose 16 and 46 together and you get one row. An old photo with no tooth asks "Which tooth is this photo?".

## 4. The team page
Header about 200 px, one "Your part" card, folds that are closed on the phone, the editor's diagnosis list, a calm Plan with no amber alarm, folded finished stages, and tidy Activity.

## 5. Link for another app
Details: `docs/app-link-v2-checklist.md`.
- It opens as the **shared case page** with small edit buttons: tick a step, add a photo, change a plan line. Each edit appears in your real case.
- It opens **only on devices signed in to your account**. There is no PIN.
- A language switch, English by default, and the fix for "link is incomplete" come in the next publish (being finished now).

## 6. Change-notes sync (ON on the test site)
Report: `docs/sync-notes-stress-report.md`. Step-by-step test: `docs/sync-notes-checklist.md`.
- Tick a step on one device. It shows on the other in about a second.
- Settings → Sync details → "Small changes" shows "arrived in 0.3 s by note".
- Please send me the "Copy details" text from your tablet after a few ticks.

## 7. Shared links as income
Details: `docs/share-revenue-checklist.md`.
- **Live links by plan:** trial 2 · wallet 3 · Basic 5 · Pro 15. The dialog shows "3 of 5 live links".
- **One more link:** 1 credit for 30 days, renewable.
- **Pro clinic link:** your logo and colours, a "Book at …" button, the address /dr/<you>/<case-name>, no expiry, an optional password.
- **Link insights (Pro):** opens, people, cities, devices, read to the end, most-zoomed photos.
- **"Ask Dr … about this case" (Pro):** the question reaches your bell. It is locked so that we cannot read it.
- **"Download this case (PDF)":** included in Pro, 1 credit per link on Basic.

## 8. The patient page that brings patients back
Details: `docs/patient-retention-checklist.md`.
- **Settings → Patient reminders:** one main switch, the rhythm per specialty, the messages, your Google review link, the time of day.
- **Patient's phone:**
  - Today's visit.
  - "Will you be able to come?" with Yes, Another time, and Calendar.
  - The gentle note when the patient is late.
  - "How do you feel today?" after surgery.
  - Stars after a visit: 4–5 stars send the patient to Google; a low rating becomes a private note for you.
  - The celebration when treatment is finished.
  - "Notify me", with sound.
- **Cases (top):** "What your patients answered". "Please call me" is first, in red, with Reply on WhatsApp.

## 9. Photos by visit
- **Photos → By visit:** one box per visit (Start records, Visit 2 …, Final records), with a Start / During / Final chip on each photo.
- **WhatsApp photos (no camera date):** one bar asks "When were these 6 taken?". One tap places them all.
- **Suggested pairs:** the same view at the start and at the end. Choose Confirm or Change. Confirmed pairs become your Before / After photos.
- **Checklist per phase:** "Start 11/11 · Final 7/11", with missing shots listed first.

## Still being finished (next publish)
- **Photo sorting:** face photos are never filed as Intraoral or Ceph. When the app is unsure, the photo goes to "Not sorted yet". The app learns from every move, and the shared sorter learns from all dentists.
- **Dates:** every date follows your country's time, including summer time. "Works until 18 January", never 1970.
- **Link pages:** English by default with a language switch, no more "link is incomplete", and a fit check on phone, tablet and PC.

## Paste into Console → Settings → Legal (Privacy page)
These paragraphs are files in the `docs` folder, English and Arabic:
- `privacy-issue-reports-paragraph.md`
- `privacy-app-link-paragraph.md`
- `privacy-share-insights-paragraph.md`
- `privacy-patient-reminders-paragraph.md`
- `privacy-photo-sorter-paragraph.md` (comes with the photo-sorting publish)
