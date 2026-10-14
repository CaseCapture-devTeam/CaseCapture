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
