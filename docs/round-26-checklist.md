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
