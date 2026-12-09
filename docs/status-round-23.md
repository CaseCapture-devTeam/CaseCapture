# Round 23: what is finished and what remains (14 October 2026)

Test site: https://casecapture.pro (same app on https://casecapture.pages.dev). It holds everything up to code version `12f0394d`.
Nothing is on `main`: that waits for your own test and your word "merge".
Test steps: `docs/round-23-checklist.md`. Pictures: `docs/round-23-preview/`.

## Finished and live on the test site

**Share page**
- The "How it works" button now draws a small moving picture: a photo frame, then plan lines, then a tick, in a loop. It does not glow, so the blue sign-up button stays the one that stands out.
- The same moving picture is on the "How it works" link of the card at the end of the case.
- For people who ask their phone for less motion, the picture is shown finished and still.

**How it works story**
- Two new scenes in Part 3: "Tick it here, see it there at once" (the instant mirror) and "Pay, attach the screenshot, done" (recharge).
- A dentist who has already seen the story gets the one-time "See what's new" chip on Home. It plays only these two scenes.

**Insights**
- The share lane now says where sign-up taps came from: the top button, the card at the end, or the reading bar.
- The tile is now called "Tapped the sign-up button".

**Console**
- The audit log shows plain words for finance, recharge, e-mail campaign and team actions instead of code names.
- The Usage tab says how long the included storage lasts at the current growth, once it has 7 days of history.

**One account, the same on every device**
- A step un-ticked by a colleague stays un-ticked on your other devices.
- An added stage or a plan row that you removed stays removed when two devices meet.

**Small things**
- The Diagnose list says "Add a point" instead of "Add a problem".
- The old on-phone screenshot reader was removed. The app behaves the same.

## Tried and not shipped, said plainly

- **Vodafone Cash in Arabic numerals.** I tested a second, focused AI look that asks only for the receiver's number and the transaction id, digit by digit. No model read them right, in any run. Those screens stay "held for you". The dentist can still type the transaction id.

## What remains: your part

- Everything from `docs/status-round-22.md` still stands: type the InstaPay receiving number, reject the two test requests from "Claude Check", try a real recharge, test with two devices, choose the looks, review the two clinical lists, paste the two privacy paragraphs, the payment company questions, Option D, the Arabic wording review, and "merge".
- **One new decision:** a colleague who opens your shared case sees values worked out with the standard norms, not the norms you edited in your template. Sending your norms with the shared copy would fix it, and it widens what a colleague receives. Say yes or no.

## What remains: my part

- A stronger reader for Arabic-numeral screens needs a stronger AI model (a key only you can type) or the payment company.
- Guide sheets for the recharge screen and for Sync details.
- A hide or unhide of a built-in stage made on two devices at once: the newer copy wins.
- Real-device proof of the instant mirror, the faster sync and the photo viewer on an iPhone is still yours to run.
