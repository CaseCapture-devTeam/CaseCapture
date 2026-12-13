# Round 26: what is finished and what remains (14 October 2026)

Test site: https://casecapture.pro (the same app is on https://casecapture.pages.dev), code version `868e7a39`.
Nothing is on `main`: that waits for your own test and your word "merge".
Test steps: `docs/round-26-checklist.md`. Pictures and videos: `docs/round-26-preview/`.

## Finished and live on the test site

**Your seven points**
- **Team page, Diagnose tab.** Readings in dark ink with a status tag (Normal green, High or Low amber, Flag red, always in words too), a coloured bar beside every out-of-norm row, "N outside the norm" per tool with a jump to each, and an "Outside the norm" view. Exported PowerPoint and web page: mild values amber, serious ones red.
- **Shared page on phones.** No sideways movement any more, also on links you shared before today. Tested opened for real at 320, 360 and 390 px wide, English and Arabic, on Android and iPhone sizes.
- **Inviting a colleague.** Every device now registers its lock when the app opens, your app is woken the moment a colleague's lock appears, and a link from the bell no longer drops him on the case list. While your app is closed he sees "Waiting for Dr … app to open once. The case opens here by itself." You have a "Deliver now" button beside his name.
- **Home page film.** About 25 seconds at the top of the page: the finished result first, photos sorting themselves, findings, the plan with its steps, then the real slides, PDF and web page and the patient's page, ending with "Made in minutes. Your first cases are free." and Start free. Specialty buttons replay it with that specialty's sample. English and Arabic; a still version for phones set to less motion.
- **Case video.** On "Your files are ready" and in the case menu: "Make a case video", story or square, music on or off. Made on the dentist's own phone, so patient photos never leave it. The first video is free, then 1 credit per case, and making the same case's video again is free. A new "How it works" scene shows it.
- **Finance tab.** Five new parts:
  - Decisions: three suggested numbers with their reasons.
  - Your Approvals: before and after, the start date, the notice dentists read and whether they see it.
  - What one dentist is worth.
  - The next 12 months with your saved what-ifs.
  - Goals and alerts.

  Nothing changes a price without your approval. A rise starts after 7 days or later; a cut can start today. You can cancel a scheduled change and undo an applied one.
- **Finance numbers made true.** The server cost is now filled in every month from the usage meter, and the price helper starts from your real saved price.

## How it was checked

- All automatic checks pass on the final code: 816 shared tests, 2,340 server tests, 13,897 web tests, and the type check.
- The two database updates (Finance proposals, case video charge) are on the test database. The new build is live on both addresses and the new server addresses answer as they should.
- Not checked on real phones or with two real accounts: that part is yours (`docs/round-26-checklist.md`).

## What I need from you

1. Try the seven points with the checklist, on your phone first.
2. Post one case video to your WhatsApp Status to check it plays.
3. In the console, open Finance and look at the five new tabs. Set one goal (for example "keep 40 of every 100") so the Decisions tab can suggest a price.
4. Delete the folder `D:\c` by hand: a builder left a throwaway test database there and the PC would not let me delete it.

## Known small things (not fixed yet)

- **Shared case.** "Presented by Dr …" sits over the top of a cover photo, and at 360 px the small navigation dots touch text at the right edge (both older than today).
- **Case video.**
  - The cards sit in the top half of the tall frame, leaving space below.
  - In one test only some steps showed their photo.
  - The video ends on a black frame.
  - A very slow phone records it at about 14 frames a second.
- **Finance.**
  - Only three kinds of change can be proposed: price per case, a plan, free cases. Free patient pages and team cases are not included yet.
  - The notice is copied into Messaging when you approve. If you edit it there, the Finance copy does not follow.
- **Home film.** On a short computer screen the specialty buttons fall just below the fold.

## Next, as agreed

- Marketing and go-to-market: a guided session (Egypt first or wider, who to win first, channels, pricing for growth, the first 90 days).
