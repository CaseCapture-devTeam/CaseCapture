# Pages update fast, and open pages refresh themselves

Branch: `fix/pages-update-fast`. For the owner, in plain words.

## What was wrong (your screenshots, 20 Oct, about 8:06 PM)

You ticked the three steps at 8:06. At 8:10 the patient's open page still said "1 of 3 steps done", and at 8:11 the dialog still said "It goes out by itself in about a minute". Three causes:

1. **The timer kept being pushed back.** The app waited a full minute after the last change of the case, and the app's own background work (the Google Drive backup stamp, the live-mirror and change notes) also counts as "a change". Each of those moved the minute back again, so the page could wait for many minutes.
2. **A long rest between sends.** After one send the app waited two minutes before it would send the same page again.
3. **An open page never looked again.** The patient's page (and an open shared link) was downloaded once, when it was opened. Even after the new version was on the server, the page on the phone stayed as it was until the patient reloaded it.

The dialog also guessed ("about a minute") instead of telling the truth.

## What happens now

- **Only a real change moves the timer.** On every write of the case the app compares a small fingerprint of what the pages show (the case's content and its list of pictures). Backup stamps, charge notes and other bookkeeping change nothing, so they cannot delay the send.
- **15 seconds after your last real change** the page is sent. A long run of ticks cannot hold it back for ever: it goes out **at most 45 seconds after the first unsent change**. At most one send per page every **30 seconds**. Nothing else changed: no charge, same link, waits while you are offline, tries again later after a failure, never two sends at once.
- **The dialogs tell the truth, live.** Under "Keep this page up to date by itself": "sending in 12 s…", then "sending…", then "sent 8:06 PM" with a tick. If it cannot, it says why in plain words: waiting for a connection, needs your OK for a face photo, too big, the page ended, made on another device. The "The case changed" box counts down the same way. The same for the shared case card. Arabic included.
- **Open pages refresh themselves.** A patient's page or shared link that is open on a screen asks the server one tiny question ("which version is the page now?") every 30 seconds while it is on screen, when the person comes back to it, when the phone gets its connection back, and at once when a "News about your treatment" notification arrives. When there is a newer version it is downloaded and swapped into the same frame. The key never leaves the address (the part after the `#`), and the page is never reloaded. A quiet "Updated just now" note shows for four seconds (it fades gently; softer when the phone asks for less motion).
  - The patient keeps their place and the language they had chosen on pages that carry the reminder cards (the page's own small script reports where it is). A **very old page without those cards** swaps from the top: it has no script, by design, so nothing can read its position.
  - If the patient used the phone's own "Read in your language" translation, the new copy appears in the original language and the globe button can translate it again.
  - If the page has been stopped or ended while it is open, the screen stays readable as it is (it does not turn into an error in the middle of reading).

## Test it in 3 steps (two devices, the test site)

1. Open a patient's page link on your phone (or any second device) and keep it on screen.
2. On the dentist device, open that case and tick a step. Open the patient-page dialog: you should see "Sending in … s…" counting down, then "Sending…", then "Sent hh:mm" with a tick. It should take about 15 seconds, not minutes.
3. Look at the phone without touching it: within 30 seconds (or at once if you switch to another app and back) the page changes to the new step count and a small "Updated just now" shows. Scroll down a little before step 2 and check that the page stays where you were.

Also try with the shared link (`/s/…`): same behaviour, and the note is in the page's language.

## Technical notes (for the team)

- Server: three read-only routes, `GET /v1/public/patient-page/:id/meta`, `/v1/public/share/:id/meta`, `/v1/public/share/by/:handle/:slug/meta`. Each answers `{ "rev": number }` with `no-store`, costs ONE D1 call, writes nothing (no open is counted, no link is renewed), 240 per 10 minutes per address. The full downloads carry the same number in `X-Page-Rev`. Patient page: the time of the last upload; shared case: the link's `rev` (migration 0045). No migration needed.
- Web: `features/pages/autoUpdate.ts` (QUIET_MS 15 s, MAX_WAIT_MS 45 s, MIN_GAP_MS 30 s), `autoStatus.ts` (what the dialogs read), `AutoLive.tsx`, `features/share/liveMeta.ts` (the 30-second look), `UpdatedNote.tsx`.
- `public/push-sw.js` tells open windows of a patient page `{ type: 'cc-patient-news', page }` before showing the notification.
