# Round 30: your test checklist (test site)

Built on 15–16 October 2026 from your messages that evening. Everything is on the TEST site only; nothing is on the real site (`main`).

## 1. Your tablet: the sync reads only what changed
**What was wrong:** your Sync details showed the internet took 9 s while the tablet's own storage took over a minute. Every sync was reading all 36 cases and all 387 photo files to find the one that changed, several times, while the picture check and the screens read the same things at the same time. Chrome keeps every photo as a separate file, and your tablet is slow at exactly that.
**What changed:** the app keeps a small "changed" mark per case and reads only changed cases; it never opens photo files or the exported-file store just to look; the sync starts first and the picture check waits; the screens refresh once after a burst of changes; Sync details now shows the storage time per table.
**Please test on the tablet:**
1. Open the app once and wait a minute: the first open after this update rebuilds its index (one-time, it may take a while on the tablet).
2. Edit a case → wait → open Settings → Sync details. The last pass should take seconds, and "this device's storage" should be small.
3. Tap **Test this device's storage** and read the verdict. Then tap **Copy details** and paste the whole text to me (it includes the test).
4. If the test says every table is slow (not only the picture files), tell me: the next step would be a guided "rebuild this device's storage".

## 2. Patient page in the patient's language
1. From the dialog, copy the link while the app is in English and open it on an Arabic phone: it opens in **English** (the language you sent it in). Copy it while in Arabic: it opens in Arabic. An old link opens in the phone's language.
2. Open the page: a small globe button, bottom corner. Tap it → "Read in your language".
   - On a new Chrome (138+), it offers to translate on the phone itself; nothing leaves the phone. Names, tooth numbers and the WhatsApp number stay as written. "Show original" brings the page back.
   - On other browsers, it shows the steps for the browser's own Translate (Chrome: ⋮ → Translate; Safari: aA → Translate), with the honest line that the browser then sends the text to Google or Apple.
3. Please try your phone's own Translate on the page and tell me whether it translates the page (it may not reach the inner frame; I could not check this without a real phone).

## 3. Case video: no more dead ends, and sharper
1. Make a video on the device where it failed before. If it fails again, open **What went wrong** on the card and send me the line.
2. **Try again** now uses a different way to make the film.
3. Films are sharper: about three times the picture rate, files up to about 40 MB (WhatsApp accepts and recompresses them). The finished card has "How it was made" (which way, the rate, MP4/WebM).

## 4. The "Tooth by tooth" film (whole story)
1. Open the video studio on a case that has treated teeth with photos: the length **Tooth by tooth** is chosen by itself.
2. Watch: per tooth or group, the mouth chart slides in and zooms to the tooth, which glows in the problem's colour with a label; the problem, the treatment and "Why: …"; then every photo of that tooth with Before / During / After and dates; then the result, before/after and the closing card. Up to 3 minutes.
3. Words tab: each tooth's lines are editable; one switch hides a tooth. Photos tab: every picture tickable per page.
4. Try Arabic. Known limit: an English reason inside an Arabic film shows small (it cannot wrap).

## Honest notes
- The tablet fix is measured only in tests; the proof is your paste from the tablet.
- The sample film was made in Edge (fast encoder path); a phone and the recorder path for a 3-minute film are untested.
- Arabic wording of the storage test was written by me; please read it.
