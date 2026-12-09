# Round 26: owner's test checklist

## Shared page fits your phone

What changed, in plain words: when you opened a shared case on a phone, the whole page could be pushed a little to the left and right, so it did not sit in the middle. The cause was a soft glow of light behind the first screen that stuck out past the edge of the phone. Now nothing can be pushed sideways, in any of the four looks that move (list, slides, one at a time, kinetic), in English and in Arabic. The bar at the top also fits small phones: the small logo steps aside on narrow screens so "How it works" and "Try it free" keep their room, and a double tap no longer zooms the case (pinching to zoom still works).

Pictures: `docs/round-26-preview/` (`share-width-before-360.png` is the old, shifted page; the others are the new one at 360, 320 and 390 pixels, and in Arabic).

**Test 1: a new link (two minutes).**
1. Make a share link for any case and open it on your phone.
2. Try to push the page left and right with your finger. It should stay still and centred. Scroll down the whole case: same.
3. Do the same in Arabic.
4. Look at the bar at the top: the three buttons are all whole, on one line, and "Try it free" is never cut off.

**Test 2: an OLD link (one minute).** This one matters. A link you shared before this fix holds the old page inside it, and I cannot change it. Instead the share page now corrects it when it is opened.
1. Open a link you made BEFORE this version went onto the test site (a link stops 24 hours after its first open, so it must still be alive; if you have none, tell me and I will make an old-style one for you).
2. Push the page left and right with your finger. It should stay still, same as the new link.
3. If an old link still moves, send me a screenshot and which look the case uses (list, slides, one at a time, kinetic).

**Test 3: the look of a case you share in the slides look (one minute).** Slides still move sideways from one slide to the next, as before. Only the page inside a slide must not drift.

**Small things to look at while you are there**
- Tap twice quickly on the case: it should not jump or zoom.
- The slide-up "Try it free" bar now comes after you have really read half of the case (before, a long case could count as almost read the moment it opened).
- Nothing else in the page should look different. If the glow behind the first screen looks different to you, tell me.

Nothing here is on `main`. Branch `fix/team-invite-first-open`. Pictures: `docs/round-26-preview/`.

## Invite a colleague: the case opens at once

What changed, in plain words: when you add a colleague to a case, it now opens on their phone by itself, within a few seconds, even if they never opened a shared case before. Before, they first saw "no access" or nothing, and the case only appeared much later.
Why it happened: a colleague can only open a case after their phone has told our server "this is my phone" (a small lock). That used to happen only after they had opened the team part. Now every phone does it the moment the app starts. If the lock arrives after your invitation, your open app is told at once and delivers the key by itself.

**Test 1: the colleague who has never opened the team part (two phones, five minutes).**
1. Use a colleague (or a spare account) that has never had a shared case. Sign out and in on their phone only if the app is closed. Do not open "Shared with me".
2. On your phone, open a case, press Share with a colleague, pick them by name, and press Invite. Keep your app open on that screen.
3. On their phone, open CaseCapture from the icon.
4. Within a few seconds the case should be in their "Shared with me", already open. If it first says "Waiting for Dr. X's app to open once. The case opens here by itself.", that is right: it must change to the real case on its own, without pulling the screen down.

**Test 2: your app is closed when they open theirs.**
1. Invite the colleague, then close CaseCapture on your phone completely.
2. Open it on their phone. It should say "Waiting for Dr. X's app to open once. The case opens here by itself." and stay like that.
3. Open CaseCapture on your phone. Within a few seconds their phone opens the case by itself.

**Test 3: "Deliver now".**
1. Invite a colleague who has not opened the app since.
2. On your phone, open Share, then the people list. Next to their name you should see "Waiting for their app" and a button "Deliver now".
3. Press it. It says "Delivered. The case opens for them." when they had opened the app, or "Not yet. Their app has not opened since you added them. It arrives by itself when it does." when they had not.

**Test 4: a link from a notification.**
1. Close CaseCapture on the colleague's phone. Invite them. Tap the notification (or the bell) as soon as the app opens.
2. They should see a short loading screen and then the case, never the plain list of their own cases.

Also check in Arabic: the waiting sentence and the "Deliver now" button read right to left and make sense.

## Team page: readings that take the eye

Pictures: `docs/round-26-preview/` (`team-readings-before-phone.png` is how it looked, the others are how it looks now).

What changed in one line: on the team page, in the Diagnose tab, the clinical readings (for example the cephalometric numbers) no longer sit in a grey table. Each reading is a row like the one in your own form: the value is big and dark, the normal range is quiet, the status is a small coloured tag (High, Low, Normal) and a coloured stripe marks what is outside the normal range.

Try this on a phone, as a colleague who opened a shared case (a case with a ceph that has several values outside the normal range):

1. Open the shared case, tap **Diagnose**, and scroll to **Clinical records**. The eye should go straight to the stripes: amber for a reading a little outside the normal range, red for one far outside it or marked important. A reading inside the normal range has a green **Normal** tag and no stripe.
2. Look at the top of the tool (next to its name). You should see an amber tag like "15 outside the norm". Tap it: the page scrolls to the first reading outside the norm and outlines it. Tap again: it goes to the next one.
3. The tool has a switch **All | Outside the norm**. Tap **Outside the norm**: only the readings outside the normal range stay, and the amber tag becomes a plain count. Tap **All** to come back. (The switch only appears when the tool has 8 readings or more.)
4. Switch the app to Arabic: the stripe moves to the right edge, the tags and sentences are in Arabic, the numbers stay readable.
5. Switch the phone to dark mode: the amber, red and green tags and stripes should still be easy to tell apart.
6. Open a tool that is a chart or a table (the periodontal chart, aligner steps): it keeps its table, but the numbers are dark now and a value outside the norm sits on a soft red background with a small flag.
7. Your own Diagnose screen (as the lead, in the case editor) and the patient page are unchanged.

Also changed, in the exports: in the PowerPoint and in the web page, a reading a little outside the normal range is now amber; a flagged or marked reading stays red on pink as before.

## Home page film

What changed, in plain words: the picture beside the headline on the public home page (the page a visitor sees before signing in) is now a short film, about 25 seconds. It starts on the finished result (a real slide, a real PDF page and the real web page of a drawn sample case, on a laptop and a phone). Then it shows messy photos sorting themselves, the tooth chart filling with key findings, a plan with its steps, the real files coming out, the patient's progress page on a phone, and a last card that says "Made in minutes. Your first cases are free." with the Start free button inside it. Under the film there is a row of specialties. Pick yours and the film plays again with that specialty's own sample. The slides, the PDF page, the web page and the patient page in the film are not drawings of drawings: they were made by the app's own export code from the sample cases, in English and in Arabic.
What did not change: the rest of the home page. The four file types and the three steps now rise gently as they come into view (once, calmly). The old tooth-chart picture beside the headline is gone: the poster of the film takes its place.

Pictures to look at first: `docs/round-26-preview/landing-film-phone.mp4`, `landing-film-pc.mp4`, `landing-film-ar-phone.mp4`, the frame strips `landing-film-frames-*.png`, `landing-film-specialty-phone.png` and `landing-film-still-phone.png` (less motion).

**Test 1: the first five seconds (your phone).**
1. Open the home page on your phone, signed out. Do not scroll.
2. Without touching anything you should see the finished result first (a laptop, a PDF page and a phone), with the line "Your finished case, ready in minutes." under it, then the photos dropping in and sorting themselves.
3. Say if anything jumps or moves by itself while the pictures arrive. Nothing should: the box keeps its size from the first moment.

**Test 2: the controls.**
1. Tap any piece of the line under the film (the progress segments). The film jumps to that part and carries on from there.
2. Tap the pause button. The film stops. Tap again and it continues from the same place.
3. Scroll the film out of sight, wait, scroll back: it stopped while away and continues. The same when you switch to another tab and come back.
4. Let it run to the end. The last card has Start free. Tap "Watch again" (or the round arrow button) to see it again.

**Test 3: your specialty.**
1. Under the film tap Implants. The film plays again from the photos with the implant sample: different pictures, a different slide, a different plan.
2. Tap More... and pick another specialty (for example Periodontics). The same happens. Orthodontics, Implants, Cosmetic, Endodontics and Prosthodontics are the five shown first.
3. Now press Start free (anywhere on the page). On the sign-up page there should be a short line "Your first sample case will be in ...". After you sign up (in the same browser tab), the sample card on Home offers that specialty first.
4. Open the home page again, do not pick anything, press Start free: the sign-up page has no such line.

**Test 4: Arabic, dark, less motion.**
1. Switch the page to Arabic with the language button. The film, its captions, the progress line and the arrangement of the laptop and phone are mirrored, and the words read right to left.
2. Switch your phone or the page to dark mode. Check that the captions, the chips and the buttons are easy to read.
3. In your phone's settings turn on "Reduce motion" (Android: Remove animations; iPhone: Reduce Motion), reload the page: nothing moves by itself. Each part is a still picture with its caption and a Next button, and Back goes back.

**Test 5: a slow connection.**
1. If you can, turn on a slow connection (or data saver) and open the page. The poster should still be there at once (three small pictures, about 65 KB). The film starts when its own pieces have arrived. If something cannot be loaded, the film jumps to its last card, with Start free, instead of waiting.

Wording to review (yours to change): the seven captions and the line under the specialty row. They are in English and Arabic in one file, `apps/web/src/features/home/film/i18n.ts`.
Rough edges I know about, all in the sample files and not in the film: a few Arabic samples still show English terms (the key finding chips such as "Class II", and the patient's complaint) because the app itself writes them that way in the Arabic export; for Oral Medicine, TMD and Sleep Dentistry the PDF page in the film is a plain plan page, because those specialties have no tooth chart of the plan to show.

Nothing here is on `main`. Branch `feat/landing-film`. Pictures: `docs/round-26-preview/`.

## Finance tab: decisions you approve

Open Owner Console, Finance. Under the title there are now five sections: Overview, Decisions, One dentist, Forecast, Goals. Only you (the owner) can see them. Nothing here changes a price by itself: a change only happens after you press "Approve and schedule" (or "Approve and start today" for a price cut).
Pictures of every part, made with made-up numbers: `docs/round-26-preview/finance-real-*.png`.

**Test 1: the price helper starts from your real prices (Overview).**
1. Open Overview and scroll to "Price helper". It should say "Starts from your saved price: EGP X a case" with the price you saved in Settings, and it names your biggest plan with its price and what that is for each case.
2. Change the price per case in Settings, reload Finance: the helper starts from the new price (it used to start from a made-up 5 EGP).

**Test 2: the server cost fills itself in.**
1. Overview, "Your expenses": after the daily run (07:00 UTC) there is a line "Filled from usage" under Server and tools for this month. It is an estimate and it changes a little every day.
2. Type the real invoice for that month as a new expense in the same group: the typed one counts and the usage line is left out.

**Test 3: Decisions.**
1. Open Decisions. Three cards: price per case, monthly plan, free cases for a new dentist. Each reads your numbers and ends in ONE suggested number with "Why" and "See the sums" (press it to read the sums).
2. The price card needs a goal first ("Set a goal" takes you to Goals). A card that has too little data says so and suggests nothing.
3. Press "Propose" on a card. It says "Nothing has changed". The proposal appears under Approvals below and the card says "A proposal is waiting".

**Test 4: Approvals, a price rise.**
1. In Approvals open a proposal. You see before and after, what it does to income and profit each month (an estimate, with the assumption written under it), the start day, and the notice dentists will read.
2. For a rise the earliest day is 7 days after today (rounded to the next midnight UTC). Pick an earlier day: it refuses. A price cut can start today.
3. Read the notice words and the short checklist under them. Type "you keep the same number of cases" or "we will refund the difference": a warning line appears. The words are yours; the warning only tells you the app does not do that.
4. Switch the notice off and on, change the words (English and Arabic tabs), then "Approve and schedule". The change is now under "Scheduled and applied" with the day it starts.
5. On a dentist's phone open the app: they see the notice (headline, words, a Recharge or Plans button) until the day it starts. With the notice switched off they see nothing.
6. Press "Edit notice" on the scheduled change to switch it off or reword it. Press "Cancel": nothing changes on the day and the notice disappears.

**Test 5: the day comes, and Undo.**
1. After the start day, open the console (or wait for the daily run). The change is applied by itself: Settings shows the new price and the audit log shows who and when ("the daily job" or you).
2. Under "Scheduled and applied" press "Undo": the old values are back, through the same Settings, and it is written in the audit log.

**Test 6: One dentist, Forecast, Goals.**
1. One dentist: eight numbers for the last full month. Press the small i on any tile to read what it means and how it is made. With less than 3 months of payments the length of stay, lifetime value and ratio say "Not enough months yet" instead of a number.
2. Forecast: the next 12 months with a range. "Save a scenario" (for example Price EGP 6), choose it as a tab, compare it with today's prices, and press "Propose EGP 6 a case": it lands in Approvals, nothing changes.
3. Goals: add "paying dentists by a date", "keep N of every 100" and "profit a month". Each shows progress and "At today's pace you reach about X". Alerts list a server cost per active dentist that rose more than 15 in 100, a dearer cost to win a dentist, income falling two months, and a price rise starting within 2 days, each with a button to the place to look.

Also check in Arabic and on a phone: every part reads right to left, nothing scrolls sideways, and the dates and numbers use Arabic digits.

Things the app cannot know and says so: how many dentists would leave after a price rise (the price card shows "if 10 in 100 stopped buying" as a what-if, not a measurement), what extra free cases earn (it shows only the most they can cost), and the effect of a change of cases a month (no figure).

## Case video

What changed, in plain words: any case with a "before" and an "after" photo can now become a short video for Instagram, WhatsApp Status or TikTok, 25 seconds or so: your clinic, the problem, the plan, the steps with their days, the result, a before and after, and your WhatsApp number at the end, with soft music. The video is made on your own phone or computer. No photo, no text and no video is ever sent to us. It never shows the patient's name, age, file number or phone.
Price: your first video is free. After that a video uses one case (like a patient page), once per case. Making the video of the same case again is always free. The first time for a case needs the internet (to count it). Making it again works with no internet.
Where: on the "Your files are ready" page (the card "Case video for social media"), and in the case menu ("Make a case video"). Two shapes: Story (tall) and Square. The music has an on/off switch. The sample case makes it free and marks it SAMPLE.
Owner setting: Console, Settings, Rules, "Free case videos per dentist" (default 1).

**Test 1: make one on your phone (five minutes).**
1. Open a case that has a "before" and an "after" photo (the sample case works too). Press the three dots, then "Make a case video".
2. You should see the price line ("Your first video is free"), the shape, and the music switch. Press "Make the video". If a face photo is in the case it asks "My patient agreed" first.
3. Keep the screen open. A bar counts down the seconds left (about 25). If you leave the screen it says "Paused" and carries on when you come back.
4. When it is ready, watch it in the box. Check the words and photos are right, and that no patient name is anywhere.

**Test 2: post it on WhatsApp Status.**
1. Press "Share" (the phone's own share sheet opens). Choose WhatsApp, then "My status".
2. Open your status and check it plays, with sound. Tell me if it does not play: that is the one thing I cannot test from here.
3. If the phone has no "Share" button, press "Save" and add it from your gallery.

**Test 3: Arabic.** Switch the app to Arabic and make a video. The words should read right to left, the order of cards should mirror (numbers on the right), and the clinic name and your number should look right.

**Test 4: the price.**
1. Make a video for a second case. It should say it uses one case from your plan (or one credit).
2. Make the same case again. It should say it is already paid for and make it with no charge, also with no internet.
3. Switch the internet off and try a third new case. It should say to connect for a moment, and charge nothing.

**Test 5: a case without a before or after photo** says what is missing and gives no button.

Nothing here is on `main`. Branch `feat/case-video`. Needs the database change 0042 on the test database first. Pictures and two real videos: `docs/round-26-preview/` (`case-video-real-en.mp4`, `case-video-real-ar.mp4`, `case-video-card-phone.png`, `case-video-progress-phone.png`, `case-video-done-phone.png`).
