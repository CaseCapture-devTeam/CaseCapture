# CaseCapture: what is left to do (hand-off plan for the team)

Written 24 October 2026 from the working sessions with the owner. Everything below is on **preview/next** and the **test site (casecapture.pro)** only. Nothing is on `main` or on a real production site.

## All the points we will do

**Build list (round 40):**
- C. Fewer ticks: remove the consent ticks, one responsibility line at Create, the patient's face allowed as the link preview picture, and the thumbnail on the tablet's WhatsApp button.
- D. Step and "during" photos in order, linked to their step, shown on shared cases and patient pages by themselves, with an on/off eye.
- E. A private "I have a question" box on the patient page, locked so we cannot read it, reaching the bell, Home and the new Patients page.
- F. Patient reminders with full control: pause, message types, next-reminder preview, sent log, a test button, clear notifications, and sending even when the dentist's app is closed.
- H. One master "Patients" page with tabs (Overview, Answers, Analytics, Reminders, Portfolio, Visitors) and full control of answers and the public portfolio.
- I. Real Google reviews on the portfolio (the owner adds the Google key himself) and a Facebook button.

**Left over from the fixes already live:**
- Prove the cause of the vanished treatment links on real devices ("Copy details" from tablet and PC).
- Prove the phone drag fix on a real phone.
- Send the case file without reading photo data, so a very slow tablet cannot stall.
- Show "waiting" on devices with no Google Drive, and the "own cases without Drive" plan.
- Make the patient-page fingerprint the same on every device.
- Add a memory row to "Test this device".
- Arabic labels for unlinked reading rows in the editor.

**Owner checks and decisions:**
- Real-device tests (tablet, Brave, phone drag, two devices, link for another app) and the checklists in `docs/`.
- Paste the seven Privacy page paragraphs into the console.
- Cloudflare `pages.dev` to `.pro` redirect; Egypt reachability and hosting; Cloudflare plan and KV to R2 move.
- Change-notes sync to the real site; lifetime record of ratings; the `/p/` and `/e/` layout items.
- GitHub workflows (CI e2e, production deploy), then the real-site rollout and merge to `main` with a database backup.

## 0. How to work (rules the owner set)

Read `CLAUDE.md` first. The short version:

- **Branches:** one branch per request (`feat/…`, `fix/…`, `chore/…`, `docs/…`), cut from `preview/next`. Conventional commits. **Never commit to `main`.** Merge to `main` only when the owner has tested and says so.
- **Quality:** typed code, tests, UI that works on phone, tablet and PC, English and Arabic (RTL, logical CSS `ms-/me-/start-/end-`), light and dark, 44 px touch targets, Lucide icons, colours and spacing only from tokens in `apps/web/src/styles/index.css`. Motion only through `features/motion` (never read `prefers-reduced-motion` directly; the owner's phones report "less motion", so every animation needs a gentle mode that still moves).
- **Same means the same component:** when something should look or act like an existing screen, reuse that component.
- **Simulate every feature end to end** before calling it done: every actor (dentist on two devices, patient phone, colleague, viewer), and every place the data must appear (lists, Home, bell, push, exports, portfolio), and nowhere it must not (the server holds only ciphertext where promised).
- **Privacy (CLAUDE.md rule 7):** patient data never reaches our server readable except the eight stated exceptions. Keys only in URL fragments, never in a URL path, query, log, e-mail or stored row.
- **The app speaks as CaseCapture** and never names a person to a dentist. Every date must be true in the dentist's own country, summer time included. The only address is `casecapture.pro` (never `pages.dev`).
- **Keep it simple:** as few ticks, buttons and words as possible. Shared case links are dentist-to-dentist; the patient page is for patients.
- **Secrets:** Resend, Anthropic, AI-voice, Google API keys and passwords are typed only by the owner into Cloudflare. Never ask for, paste or print them. Never read `apps/api/.env`.
- **Every database change** is a migration (`apps/api/drizzle/`, `_journal.json` entry, snapshot, `migration00NN.test.ts`). Multi-step writes go through one guarded batch (`apps/api/src/db/atomic.ts`) and the D1 call-count tests. Local on-device ids are 12-character strings, server ids are UUIDs, money is integer piasters, times are UTC.

### Checks and deploy
```
npm run typecheck && npm run lint && npm test && npm run build
VITEST_MAX_WORKERS=4 npm test -w apps/web        # on a busy machine use 2
cd apps/api && npx wrangler d1 migrations apply casecapture-db-preview --remote --env preview   # only when a migration was added, TEST database only
npm run deploy:preview                           # builds web + Worker with one build id, deploys to the TEST site
curl https://casecapture.pro/version.json        # must show the new build id (the first answer can be stale for seconds)
git push origin preview/next
```
Open apps update by themselves within about 2 minutes. Next migration number is **0057** (0056 is the last, chat link previews).

## 1. State today (build 86787d91, test site)

Done and live: tablet photo import queue and lighter sorter, stable thumbnails, tablet crash report; patient-page aftercare no longer wrong ("non-extraction"), "Care after this step" menu, short Arabic problem names; `/e/` link readiness; case text sent before pictures, plain "not sent" reasons with Send now, last 3 "Before the update" copies; Brave sorter notice; hold-and-drag hardening; automatic saves no longer count as edits (`editedAt`/`autoAt` in `domain/edited.ts`); Home next step in the app language; mouse wheel scrolls hidden-scrollbar rows.

Known gaps in what is live:
1. The exact cause of the owner's vanished treatment links is **not proven**. Code reading says the case text was sent last and one stuck picture held it back (fixed). Needs real-device proof (section 3).
2. The phone "slipped drag" could not be reproduced in an emulator; the fixes target the likeliest causes. Needs a real phone.
3. Building the case file still reads photo rows (blobs) to compute signatures, which can hang on a very slow tablet. A pictures-free case-file path is still to do (`features/drive/engine.ts`, `serialize.ts`).
4. A device with Google Drive not connected shows no "waiting" (the separate "own cases without Drive" plan).
5. The patient-page fingerprint (`pages/autoUpdate.ts` `hashOfContent` with `pageBrand()` and `engineSig`) differs per device, so a second device may re-send pages at start (silent now). Make it device-independent.
6. "Test this device" (Settings > Sync details) has no memory/import row (`features/drive/diag`).
7. Editor-side Arabic labels for unlinked reading rows in `cases/cycle/coverage.ts` are only cleaned on the patient page.
8. GitHub: the old workflow "CI" was re-enabled for `preview/next`; its e2e job fails (non-blocking). The "Deploy production" workflow is disabled and "Deploy staging" is active (Hazem). Decide what stays.

## 2. Build list (round 40), in this order

Each piece: its own branch from `preview/next`, its own end-to-end simulation (including a **tablet-class run**: Chromium with a memory cap and CPU throttling), EN + AR, phone/tablet/PC, light/dark.

### C. One responsibility, face preview, tablet thumbnail: `feat/one-responsibility`
**Why:** two consent ticks in the Share dialog is bad UX; the owner decided the patient's face may be the link thumbnail and that the dentist takes responsibility by creating the link, with no extra tick.
- Remove: the two ticks in `features/share/ShareDialog.tsx` (about L714-725, `showConsent`, `canCreate`, stored `ShareLocal.faceOk` in `share/store.ts`), the patient-page face tick (`PatientPageDialog.tsx` about L889-899), the chat-preview photo tick (`chatPreview/ChatPreviewBlock.tsx` about L159-170, `CaseRecord.previewPhoto {id, at}`), and the portfolio per-case "patient agreed" tick. Instead each action button carries one plain line: "By creating this link you confirm your patient agreed to share these photos". The time of the action is the consent record (`consentAt`, stored on the link, page or portfolio case).
- Chat preview photo picker: all case photos, face allowed (`chatPreview/model.ts` `teethPhotos`, `usablePreviewPhoto` currently enforce intraoral only). "No photo" keeps the branded card.
- Update CLAUDE.md rule 7 (the 4th and 8th ways: "the dentist confirms by creating or publishing", "a face may be used"), `docs/privacy-chat-preview-paragraph.md`, `docs/privacy-portfolio-paragraph.md`, and tests that assert "never a face".
- **Tablet thumbnail:** the owner's tablet sends links by the CaseCapture WhatsApp button (`share/ShareLinkCard.tsx` about L255, `https://wa.me/?text=`) and no thumbnail appears. Try Web Share with the card image as a file plus message and link first, then fall back to `wa.me`. Check the page function `apps/pages/functions/s/[id].js` and `apps/pages/lib/chatPreview.js`: serve og tags also to browser-like fetches that WhatsApp Web makes, and add `Access-Control-Allow-Origin` where needed. Test on a real tablet.
- Audit every other tick or confirm in the app and list it in `docs/ticks-audit.md`. Keep only ones that protect from data loss (delete for good, stop a link).

### D. Step and "during" photos in order, everywhere: `feat/step-photos-everywhere`
- One order rule in a shared helper used by editor, team page, shared case, patient page, exports and video: by stage order, then step order; inside a step before, during, after; inside a role by camera time (`takenAt`), else time added. "By visit" albums use the same time.
- Each photo is linked to its step everywhere: caption "Step, date"; on the patient page under its step; on the shared case under the timeline step; a tap opens the viewer at that step's photos. Existing code: `cases/journey.ts` (`journey.photos`), `export/journeyPhotoPlan.ts` `stepPhotoGroups`, `export/html/index.ts`, `buildCaseHtml.ts`, `patientPage/content.ts` (about L593), `patientPage/template.ts` `photosHtml`.
- **Automatic:** new step photos are included by default. The patient page today keeps a saved photo list (`photoIds` in `PatientPageDialog.tsx` and `patientPage/service.ts updateFromSaved`), so new step photos never reach an existing page. Change to "all step photos except the ones turned off", and include them in the auto-update fingerprint so pages update within about 45 s.
- **On/off:** an eye toggle per step photo in Track and the Photos step, plus a per-case default in the patient-page and share dialogs ("Show treatment-step photos").

### E. A private question box on the patient page: `feat/patient-question`
- Card "I have a question" with a text box (500 characters). Sent **locked with the dentist's account key**, like ratings: new answer kind `question` in `packages/shared/src/patientRetention.ts` (kinds today: confirm, other_time, feel, rating, late, review). Model for an in-page form: `share/leads.ts`.
- It reaches the dentist in four places: Patients' answers (Cases), the bell plus a generic push ("A patient sent you a question", no patient words), the new Patients page inbox, and the case dialog. Each has Reply on WhatsApp and Mark answered.
- Per-case switch plus a default in Settings. The existing WhatsApp button stays as a second way (`patientPage/template.ts whatsappHref`).
- Simulation: patient phone to dentist places to database (ciphertext only).

### F. Patient reminders: full control and a full test: `feat/reminders-control` (migration 0057)
Today (`patientPage/retention/reminders.ts`, `autoUpdate.ts`, `PatientRemindersTab.tsx`, server `services/patientRetention.ts notifyPatientPage`, `push-sw.js onPatientPush`): reminders run only while the dentist's app is open, inside windows at 10:00, 16:00 and 19:00; one a week (aftercare up to 3); the rhythm field `every` is stored but never read; the notification body is always "News about your treatment"; there is no per-patient control, no preview, no test, no log.
- Per patient, in the patient-page dialog: pause, choose message types, "Next reminder: type on date", and a log of what was sent (kind and time). New table `patient_page_sends(page_id, kind, at)` (no words; removed with the page).
- **Send without the dentist's app open:** the dentist's device schedules the next due reminder per page (page id, kind, time) with the server; a cron sends it and re-checks the weekly limits. The server learns only timing and kind, never a name (add one sentence to `docs/privacy-patient-reminders-paragraph.md`). The device still decides who is due.
- **Clear notification:** title is the clinic name; body per kind, neutral, EN + AR ("Your visit is tomorrow", "How are you feeling today?", "Time for your check-up", "Your treatment page has news"); vibrate, `requireInteraction`, badge icon; the tap opens the right card.
- "Send a test to my phone" (the dentist opens his own sample page on his phone, subscribes, taps Test; once a minute per type).
- Use `every` for "next visit due" when no date is set.
- **Full test:** the e2e harness with real Web Push to a local endpoint (decrypt, check payload, title and body per kind), the cron path with a fake clock, limits, pause, types, log. Add `docs/reminders-checklist.md` for Android and iPhone.

### H. One master page "Patients": `feat/patients-master` (migration 0058)
Rename Patient feedback (`features/feedback/FeedbackPage.tsx`, `FeedbackHead.tsx`, `PickDialog.tsx`) to "Patients" with top-chip tabs:
- **Overview:** numbers at a glance, alerts, next reminders.
- **Answers:** inbox of ratings, questions, feelings, confirms; filters (case, specialty, date, type); hide from averages, resolve and reopen, reply on WhatsApp, remove (device view and server copy), export CSV.
- **Analytics:** date range; averages over time; by specialty, case type, visit; response rate; warnings handled; reminders sent and confirmed; review taps; patient-page opens; portfolio visitors.
- **Reminders:** the Settings controls moved here, with the log.
- **Portfolio:** sections and their order; profile and contact; cases (rename, cover photo, reorder, remove); testimonials (pick, order, remove); rating badge; Google card.
- **Visitors:** portfolio visitors (opens, people, cities, devices, most-viewed cases, contact taps; no names; same approach as link insights; table `portfolio_visits`).
- Basic versus Pro follows the existing rule (patient engine free for 3 cases, details Pro). Settings, Patient reminders opens this tab. Public portfolio (`features/portfolio/PublicPortfolioView.tsx`, `apps/api/src/routes/portfolio.ts`, `services/portfolio.ts`) renders the chosen sections in order and gains bio, several specialties, address with map link, hours, WhatsApp, call and booking buttons, languages.
- Add How it works scenes (`features/howItWorks`, bump the story version) for the Patients page and the question box.

### I. Real Google reviews on the portfolio: `feat/portfolio-google` (migration 0059)
Our own rating is computed on the device and can be faked; the owner wants Google (and a Facebook button).
- The dentist pastes a Google Maps link in the Portfolio tab. The server resolves the Place ID with Places API (New).
- A daily cron (`apps/api/src/scheduled.ts`) fetches Place Details with a field mask (rating, user rating count, up to 5 reviews, Maps link) and caches it (Google's rules: cache at most 30 days, show attribution).
- The public page shows an official Google card: Maps Embed iframe (place mode) plus our rendering of rating, count and the latest reviews with the "Google" attribution and author links, and "See all reviews on Google".
- Facebook: a "See our reviews on Facebook" button from the existing link (Facebook does not let apps read page reviews without app review).
- **Owner step:** create a Google Cloud API key (Places API (New) and Maps Embed API) and set it himself as the Worker secret `GOOGLE_PLACES_API_KEY` (staff must never see it). Write a one-page click-by-click guide. Until then show the button only.
- Our own rating badge stays optional with a small label "from CaseCapture patient pages".

## 3. Verification only the owner can do (real devices)
1. Send "Copy details" (Settings > Sync details) from the **tablet and the PC** with the case "ali essam" open. It confirms or rejects the root cause of the vanished links.
2. Tablet: import 10 or more photos; Home thumbnails; no crash. Brave: add photos, see the notice and "Sort these photos".
3. Phone: hold-and-drag a step row, a chip and a photo tile (Track, Photos).
4. Two devices: a patient-page update on one must not raise "newer version" or move "just now" on the other; a real edit still does.
5. Open the "link for another app" inside the other company's system on a second device.
6. Paste the Privacy page paragraphs from `docs/` into Console > Settings > Legal (English and Arabic): `privacy-issue-reports-paragraph.md`, `privacy-app-link-paragraph.md`, `privacy-share-insights-paragraph.md`, `privacy-patient-reminders-paragraph.md`, `privacy-photo-sorter-paragraph.md`, `privacy-portfolio-paragraph.md`, `privacy-chat-preview-paragraph.md`.
7. Run the checklists in `docs/` (`round-39-checklist.md`, `checklist-tablet-memory.md`, `checklist-patient-page-truth.md`, `status-2026-10-22.md`).

## 4. Open decisions and infrastructure (owner decides, then someone does it)
- **Cloudflare `pages.dev` to `.pro`:** a real 301 rule once all devices have moved (today the page moves the browser by script).
- **Egypt reachability:** some Cloudflare addresses behind `casecapture.pro` (188.114.96.6 and 97.6) do not connect from Egyptian networks; compare front door options and a rented server (see `docs/` hosting comparison) before launch.
- **Cloudflare plan and cost** before launch (storage move from KV to R2 is planned).
- **Change-notes sync** is ON on the test site only; moving it to the real site waits for the owner's test.
- **Lifetime record of every rating** on devices and Drive (the server keeps patient answers 180 days).
- **Own cases on any device without Google Drive** (separate plan).
- From the share-view audit: patient page `/p/` bottom overlays and the `/e/` compact switch.
- **GitHub:** which workflows stay on (Hazem's `main` deploy to production is disabled), fix the failing e2e job, and add the real production deploy only when the owner approves.
- **Real site rollout:** only after the owner tests; then merge `preview/next` to `main` with a migration plan (0046 to 0056 and any new ones) for the production database, and a backup before it.

## 5. Suggested order and effort
1. Owner verification (section 3), in parallel with 2.
2. C and D (small to medium), then E and F (medium; F needs a migration and a cron), then H (largest), then I (needs the owner's key).
3. Gaps 3 and 5 from section 1 as small fixes alongside.

Where to look first for each area: `docs/status-2026-10-22.md` (what is live and how to test), `docs/round-39-checklist.md`, the privacy paragraphs in `docs/`, `docs/PLAN.md` (master plan) and `CLAUDE.md`.
