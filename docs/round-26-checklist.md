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
