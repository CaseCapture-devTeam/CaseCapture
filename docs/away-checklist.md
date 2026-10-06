# What was built while you were away (October 2026)

Everything below is on the **test site only** (casecapture.pages.dev). Nothing is on the real site: that waits for your test and your word.

Pictures of every new screen are in `docs/away-preview/` on this computer.

## 1. Treatment journey

The "Treatment steps" step is now "Treatment journey".

Please try:
1. Open a case, go to **Treatment journey**. Tap the ring on a step: planned, done (dated today), skipped, planned again.
2. Tap the date of a done step to change it.
3. Type a colleague's name in **Owner** on a stage, and a short note.
4. Tap **Add stage** and pick another specialty (for example Endodontics in a perio case).
5. Mark the last step done: the app asks "Mark case completed?".
6. Look at the case card in **Cases** (progress bar) and at **Home** ("Next: ...").
7. Export the case. The slide list has a new slide **Treatment journey**; the eye icon hides it. Check it in PowerPoint, PDF and the web page, in English and Arabic.

Switch: Console → Settings → Features → **Treatment journey**.

## 2. The patient's page

A private link for the patient: what was found, the plan, the progress, the next visit, and an "I have a question" WhatsApp button.

Please try:
1. Settings → Profile & branding → type your **Clinic WhatsApp number**.
2. In a case's Treatment journey, tap **Patient page**. Pick the language (Arabic is first), tick photos, set the next visit.
3. Read **What the patient will read**. Tap the pencil on any line to write your own words.
4. Tap **Create the patient's page**, then **Send on WhatsApp** to yourself and open the link on your phone.
5. Mark another step done: a bar asks "Update the patient's page?". Tap Update and reload the link on the phone: same link, new progress.
6. Tap **Stop this page**: the link then says it is no longer available.

Please review the wording: `docs/patient-wording-review.md` lists every ready-made phrase with its plain English and Arabic (741 phrases and 103 stage and plan titles). Tell me any line to change.

Switches: Console → Settings → Features → **Patient page**; Console → Settings → Rules → **Live patient pages per dentist** (50).

## 3. Weekly Insights e-mail

Every Sunday at 8:00 Cairo time the owner accounts get "What the numbers say" by e-mail, in English and Arabic.

Please try: Console → Insights → **Send me this now**. If the message says it was only written to the server log, the test site has no mail key yet: tell me and I will explain the one setting you need to add in Cloudflare.

Switch: on the Insights page, **Weekly e-mail, Sundays 8:00**.

## 4. "See what's new"

The How it works story has four new scenes (Treatment journey, Patient page, Your account on every device, Updates). Dentists who already saw the story get the **See what's new** chip on Home once.

Please try: open Home with your account and tap the chip; or open How it works and go to scenes 14 to 17.

## 5. Team cases (hidden, not ready)

Built on sample data only and switched off: nobody sees it. It needs one test with you first, because it depends on how Google Drive behaves with two Google accounts.

When you have ten minutes: follow `docs/google-team-test.md` (you need a second Google account). To see the preview screens, switch on Console → Settings → Features → **Team cases**, then open Cases → **Shared with me**. Switch it off again afterwards.

## What I could not check myself

- Real phones (touch, WhatsApp opening, the share sheet).
- A real PowerPoint file opened in PowerPoint (I checked the PDF and the in-app preview).
- A real e-mail arriving, and the Sunday timer firing on Cloudflare.
- Anything that needs your Google account.
- The medical wording: it is my draft until you have read it.

## Decisions I took for you (say if any is wrong)

- The journey is stored beside the old steps, so an older app version on another device keeps working.
- The patient page's secret key is kept inside the case (which lives only on your devices and your own Drive), so any of your devices can update the same link.
- Patient pages never count visitors or show a sign-up bar: patients are not sales leads.
- Words a dentist typed themselves are still not synced through our server (privacy); built-in phrases and templates are.
