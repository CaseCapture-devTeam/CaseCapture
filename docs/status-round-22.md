# Round 22: what is finished and what remains (13 October 2026)

Test site: https://casecapture.pro (same app on https://casecapture.pages.dev). It holds everything up to code version `96900bfb`.
Nothing is on `main`: that waits for your own test and your word "merge".
Test steps for each part: `docs/round-22-checklist.md`. Looks to choose from: `docs/round-22-choices.html`.

## Finished and live on the test site

**Recharge**
- The payment screenshot is read by AI on our server. The dentist attaches and sends, then sees "Checking your payment…" for about 6 seconds.
- It uses Cloudflare's own AI, so no key was needed from you. Cost is about 0.17 EGP per receipt.
- Tested on your five real screenshots: every screen in Western numerals was read fully right.
- Tested live on the test site with a made-up receipt: read in 5 seconds, ten of eleven checks passed.
- A Vodafone Cash picture sent under InstaPay is now caught, and the dentist is told to pick the right method.
- New setting: the InstaPay phone number dentists send to (Console → Settings → Payments).
- Dry run now labels every request with what the automatic check would do.
- The dentist no longer sees why a check failed, so nobody can learn how to cheat it.
- The console shows what the AI read, has a "Read again" button, and shows the reader's health and cost.

**Sync between your devices**
- Instant mirror: text, ticks and steps travel to your other open devices at once, locked with your account key. Our server passes them on and keeps nothing.
- Google Drive is faster: a send starts 1.5 seconds after you stop, a text edit is one request, text goes before full pictures.
- The other device is told which case changed and fetches only that one.
- Settings → Sync details shows how many seconds the last change took to arrive, by each path.

**Photo viewer (web page file and share link)**
- A zoomed photo closes when you pull it past its edge; pulling past a side goes to the next photo.
- The page itself no longer zooms while a photo is open.
- Photos go category by category, and a thumbnail bar under the tools jumps to any photo.

**Share page**
- A real glow on the sign-up button, with new words: "Make a case like this, free".
- A card at the end of the case, a gentle bar after half the case is read, and "Dr … shared this case with you".
- A clear "Opened 3 times" counter on the share link and on the patient page link, refreshed by itself.

**Patient page**
- Each linked photo sits directly under its own problem. The top group holds only the general photos.
- Findings that are not problems are listed apart, under "Also noted".

**Diagnose**
- The list is called "Diagnosis". Each row has a dot: filled is a problem, hollow is a finding. One tap flips it.
- The app decides first: "Straight profile" and normal readings come in as findings. Only problems wait for a treatment.
- The grey "?" is now a "Guide" button. It opens a sheet with short steps and a moving picture of that screen.

**Orthodontics**
- Cephalometric analysis comes before Orthodontic analysis.
- Six values are filled by themselves and marked "From ceph": skeletal class, vertical pattern, upper and lower incisors, lips, profile. You can change any of them.
- The records are numbered steps with a tick when done and a "Next" button.

## What remains: your part

- **Type your InstaPay receiving phone number** in Console → Settings → Payments. Without it the receiver check cannot pass for InstaPay.
- **Reject two test requests** from the made-up account "Claude Check" in the console (CC-BWD9Z and CC-A0TAW). They were my live test.
- **Try a real recharge** from your phone, then look at what the console says it read. Dry run is on, so nothing is approved by itself until you switch it off.
- **Two-device test** of the instant mirror and the faster sync, then read the seconds in Settings → Sync details.
- **Choose the looks** in `docs/round-22-choices.html`: patient photos A or B, records A, B or C, Guide button pill or icon.
- **Review two clinical lists**: the neutral findings in `docs/round-22-neutral-findings.md`, and the ceph directions in the Orthodontics section of the checklist.
- **Paste two privacy paragraphs** into Settings → Legal: `docs/privacy-receipt-ai-paragraph.md` and `docs/privacy-instant-mirror-paragraph.md`.
- **Payment company**: read `docs/payment-company-plan.md` and send the five questions to Paymob and Kashier.
- **Still open from before**: the 5-minute Cloudflare test of Option D (steps in `docs/status-2026-10-13.md`), the Arabic wording review, and "merge".

## What remains: my part

- Vodafone Cash screens printed in Arabic numerals: the AI reads the amount but not the receiver's number, so those are held for you.
- The instant mirror and the faster sync are proven in simulations of three devices, not yet on your real devices with real Google Drive.
- The photo viewer was checked in a phone-sized touch browser, not on a real iPhone.
- A How-it-works scene for the AI recharge and the instant mirror.
- Removing the old on-phone reader code, which is no longer used.
- Counting share-page taps by place (end card, reading bar) needs one small database change.
- The payment company build, after you choose one and have an account.

## Honest limits

- A well-forged payment picture with the right amount, receiver, a fresh id and a recent time can pass any reader. "Hold the first payment", the caps and the undo window stay on for that reason.
- The instant mirror does not carry pictures or new cases. Those arrive through Google Drive a few seconds later.
- The mirror works only between devices that are open, signed in with the account key, and connected to Google Drive.
