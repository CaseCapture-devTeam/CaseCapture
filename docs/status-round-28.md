# Round 28: what is finished and what remains (15 October 2026)

Test site: https://casecapture.pro (also https://casecapture.pages.dev), code version `da71d2dc`. Nothing is on `main`.
Test steps: `docs/round-28-checklist.md` and, most important, `docs/beta-readiness.md`. Pictures and sample videos: `docs/round-28-preview/`.

## Live on the test site now
- **Marketing tab** (Owner Console, owner only), built around your go-to-market plan:
  - where dentists come from, and each channel's path to paying
  - cost and return per channel: you tag marketing expenses with a channel in Finance
  - the growth plan: 19 actions you tick, progress toward 100 paying dentists, a weekly cases-exported chart, and a plain reading guide with the best next action
  - messages and content: what spread and brought sign-ups
- **Beta-readiness round:** the 15 most important journeys tested end to end on computer, Android and iPhone sizes, 0 failing. Seven bugs fixed:
  - **A privacy fix:** a face photo in the cover / profile group skipped the "patient agreed" question.
  - The support button covered "Skip" on the How it works story.
  - "Presented by Dr …" sat over the cover photo on shared cases, and the navigation dots touched text on narrow phones.
  - The case video ended on a black frame; short lists in the video sat too high.
  - The "Update the patient's page?" bar was squeezed.
  - The practice questions stacked on top of a colleague's welcome tour.
- **Case video:** four more styles (big moving words, journey map, case inside a phone, documentary), so 8 in total. "Your own 10-second hello" is recorded with the phone camera and never leaves the phone. An optional cartoon dentist and patient tell the story.

## How it was checked
- All automatic checks pass on the final code: 820 shared, 2,391 server and about 14,600 web tests, the type check and the build.
- The database update for the Marketing tab is on the test database.
- The new build is live on both addresses.

## Your part, in this order
1. **Before the paid beta:** put your real InstaPay and Vodafone Cash numbers in the console (Settings, Payments). The recharge screen still shows the sample details.
2. Go through `docs/beta-readiness.md` on your phones: 15 journeys, each with what you should see.
3. Open the Marketing tab:
   - set the beta start date
   - tag your marketing expenses with a channel in Finance
4. Watch the sample videos of the new styles.

## Not built, on purpose
- An AI voice reading the story and a realistic AI presenter. They need your own account with the service (ElevenLabs / Google, HeyGen / Synthesia) and a privacy decision, because the script would leave the phone.
- Ceph tracing and the study-club code are kept for later.

## Suggestions from the readiness round, for your decision
- The app is slowest at start-up on a slow phone: about 3 seconds per screen, about 9 seconds the very first time. Making it faster means splitting the app's main file; this was not changed.
- The practice questions could be skipped for colleagues who join by invitation.
- "Publish the page" and "Unpublish the page" in the portfolio read almost the same.
