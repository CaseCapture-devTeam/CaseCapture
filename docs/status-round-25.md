# Rounds 24 and 25: what is finished and what remains (14 October 2026)

Test site: https://casecapture.pro (the same app is on https://casecapture.pages.dev). It holds everything below, code version `8cccc8de`.
Nothing is on `main`: that waits for your own test and your word "merge".
Test steps: `docs/round-24-checklist.md` and `docs/round-25-checklist.md`. Pictures: `docs/round-24-preview/` and `docs/round-25-preview/`.

## Finished and live on the test site

**Your devices in step**
- Sync details now says where every second of a sync went: internet, the device's own storage, waiting, or the device pausing the app.
- It also counts what the instant mirror sent, received and wrote, and gives the reason when a change was not written.
- A slow device now sends its own edits first, right after one look at Google Drive, before the long steps.
- Your own test already proved the instant mirror from PC to phone.

**Clinical forms (round 24)**
- Look B on every clinical tool: one row per measurement, the status tag always in the same place, a coloured bar in the margin for values outside the norm.
- Right and left as one small grid, upper and lower numbers on one row, values from the cephalogram as short rows.
- "All | Outside the norm" on long forms, and a tag that jumps to the next value outside the norm.
- The same alignment on the Patient step, the gum chart panel, the norms editor, the tooth options editor and the console settings.

**Folded segments (round 24)**
- The rail look you chose, improved: roomier rows, a clear line, a "you are here" band, the open step's name staying in view, a small reward when a step finishes.
- Every other fold in the app and the console now opens and closes the same way.

**Growth ideas you chose**
- 1 · Sample case: a ready, made-up case for all 15 specialties with drawn pictures. Free to export, marked "SAMPLE" on every page, never backed up, shared or counted.
- 3 · Forward: a quiet Forward button on every shared case, with WhatsApp, copy and the phone's share sheet.
- 4 · Share counter and medal: "N colleagues joined from your shares", four medals (1, 5, 15, 40), a bell notice without names. No free cases.
- 8 · Public portfolio: opens at 10 cases, finished cases only, highlights only, a consent tick per case, the WhatsApp button as a switch that starts off, hidden from Google until you switch it on in the console.

## How it was checked

- All automatic checks pass on the final code: 785 shared tests, 2,274 server tests, 13,550 web tests, and the type check.
- On the live test site: the new build is on both addresses, the new server addresses answer as they should, and the Forward tap is accepted.
- Not checked on real phones or with real Google Drive: that part is yours.

## What I need from you first

1. **The tablet.** Open the app from its icon, keep it in front for five minutes, then Settings → Sync details → Copy, and send it to me. The new details will name the cause.
2. **One decision, with a picture** (`docs/round-24-preview/norms-compare.png`): you changed a normal range in My templates, so your screen says "Normal" where a colleague's says "High" for the same value. Should your ranges travel with a case you share?
3. **Paste one paragraph** into the Privacy page of the console: `docs/privacy-portfolio-paragraph.md` (English and Arabic). The portfolio keeps the chosen highlights readable on our server, which is a new, stated exception to the promise.
4. **Read the sample case of your own specialty as a specialist** and tell me anything that is clinically off.

## Kept for later, on your word

- 2 · Study club QR: the storyboard is `docs/round-25-preview/studyclub-storyboard.png`; the QR drawing code is kept on its own branch.
- 5 · Picture for social media and 6 · the card after the fifth case: both are fully built and parked on a branch, not on the test site. Say the word and I finish their checks and publish them.
- 7 · Ask the doctor and 9 · Case of the week: not started.

## Things to know, said plainly

- **Edge windows.** While clearing stuck test browsers, one builder closed every Microsoft Edge window on this PC, twice. If you had Edge open, those windows are gone. Nothing else was touched.
- **The installed app after each publish.** An installed copy (your tablet) downloads about 10 MB of changed files at start, at the same time as its first sync. This may be part of the tablet's slowness. A fix is known (keep the heavy export tools out of that download) and is not built yet: I want your tablet's new details first.
- **Portfolio, small gaps.** The clinic logo is not shown on the public page yet (initials only). The number 10 is a database setting, not yet a box in the console. Reordering by dragging is simple; the arrows are the tested way.
- **Sample case.** The pictures are drawings, as you chose. In an Arabic sample the ready-made clinical chips stay in English, like in every case today.
- **Still open from before:** Option D clicks in Cloudflare, the InstaPay receiving number, the two test requests from "Claude Check" to reject, a real recharge, the choices in `docs/round-22-choices.html`, the two older privacy paragraphs, the Arabic wording review.
