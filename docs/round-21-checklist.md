# Round 21: change my e-mail

On the **test site** (casecapture.pro). Nothing is on `main`. One database change (migration 0031: a new table that holds the
"please move my account to this address" requests; nothing existing is touched). Use made-up accounts. The test site has no mail key
yet, so the e-mails are written to the server log instead of being sent (the checks below say where to look).

## Your test (about 10 minutes)

1. **Change your own e-mail.** Settings, Account, next to your e-mail press **Change**. Type a second address you own and your password, then **Send confirmation**.
   You see "Check your new inbox". Your e-mail on screen has NOT changed yet, and you can still log in with the old one.
2. **Open the link.** Open the link that went to the new address (on the test site: from the server log). The page says "Your email is now ...". Log in with the new address; the old one no longer works.
3. **Mistakes are kind.** A wrong password says so at the password box. Try an address that another account already uses: it looks exactly like a success (on purpose, so nobody can find out who has an account), but no link is sent. A link opened a second time says it was already used.
4. **Typos at sign-up.** On the sign-up page type an address like `name@gmial.com`. Under the box you see "Did you mean name@gmail.com?" and one tap fixes it. If you ignore it, sign-up still works.
5. **Console: Correct e-mail.** Open a dentist in the console, menu, **Correct e-mail**. Type the right address and save. The dentist's page shows the new address as not verified (they can press "Resend email" in the app), and the timeline shows "Corrected a dentist's e-mail" with your name. No mail is sent by this.

## What to look at

- Arabic: all of the above reads right-to-left, addresses stay left-to-right.
- Phone: the **Change** button, the dialog and the "Did you mean" line are easy to tap.
- The old address receives a short notice ("someone asked to move your account ... if it was not you, change your password").

# Round 21 checklist: the live line (server side)

- **What it is:** a private, always-open line between your devices and our server, so a change on one device (a setting, a payment approved, a colleague's note, a Google Drive backup) reaches your other devices in under a second instead of 20 to 40 seconds. It carries only the name of what changed (for example "your preferences") and the time. Never a case, a name, a photo or a note.
- **Not visible yet:** this is the server half only. Nothing changes on your screens until the app half lands; the 20-second check keeps working as before until then.
- **Cost rule:** one open line per device (at most 12 per account), and an idle line costs nothing because the server part sleeps between messages. Once the app half is in, the 20-second asking becomes a rare safety check (every 5 minutes) while the line is open.

## Usage meter (the numbers for "Usage & hosting")

- **It counts from the day it is published, nothing earlier.** Nothing can be filled in for the past, so the first days look small; give it a week or two before judging the hosting.
- **What it records, per dentist, per day, per kind of work** (live, library, shared cases, patient pages, share links, payments, notifications, support, console, public, account, other): how many requests, how many database and file-store operations, how many bytes in and out, and once a day how many bytes each dentist keeps with us.
- **What it never records:** a web address with an id in it, the name or id of a case, a page or a patient, a photo, a note, or anything a dentist typed. Only the dentist's account id, the day, the kind-of-work word and numbers. It stays on our side and only you (the owner) can open it.
# Round 21: Finance tab (server side), what you type and what fills itself

- **You type:** your expenses (a name, the group, how often it repeats, the amount in pounds or dollars, the start date) and, once a month, the dollar rate (for example 50.00 pounds for one dollar). A new month without a rate simply uses the last one you typed; old months never change when you set a new rate.
- **Fills itself:** income (every payment you approved, counted in the month you approved it, wallet top-ups too), paying / new / active dentists, profit, "what you keep from every 100", and how many paying dentists cover the month. The "Server and tools" line fills itself from the usage meter until you type the real invoice for that month; your invoice then replaces the guess.
- **Good to know:** only the owner can open Finance (every change is written in the audit log). A yearly expense (for example the domain) counts once, in the month it starts, not spread over twelve months. The "Download" button gives a file that Excel opens directly (Arabic included); it is not a real .xlsx file.

## The live line (app side), what you should see now

- **Changes cross at once:** change something on one device and watch the other without touching it. A setting, a payment you approve, or a colleague's note should show there within about a second (before, it took 20 to 40 seconds).
- **Google Drive:** after a backup finishes on one device, the other device looks at Google Drive straight away instead of waiting for its own half-hour look.
- **Where to see it:** open the sync cloud. Under "Last synced" it now says "Live: connected" (or "Live: reconnecting…" when the line is down, which fixes itself). Settings > Sync details has a "Live line" block for a screenshot if anything looks wrong.
## Finance tab (the page you open): where it is and what you type

- **Where:** Owner Console menu, **Finance** (only you see it). Top right: **EGP / USD** (remembered on this device) and **3 / 6 / 12 months**. The four tiles, the chart, "where the income came from / where the money went", your expenses, the three dentist figures and the price helper are all on that one page; **Monthly statement** is the folded table at the bottom.
- **What you type:** expenses with **Add expense** (what it is for, group or "+ New group", one time / every month / every year, amount in pounds or dollars, start date, optional end date), and the dollar rate (the pencil next to "Rate: 1 USD = ...", or the box that appears by itself when a dollar month has no rate). The server line marked "Filled from usage" is a guess; type the real invoice (button on that line) and it replaces the guess. The price helper only calculates; nothing in it is saved.
- **Excel:** **Download as Excel** saves `casecapture-finance.csv` for the months and currency on screen; Excel opens it directly, Arabic included.
## Usage & hosting tab (the screen that uses the meter)

- **Where it is:** Owner Console, menu "Usage & hosting" (owner only; nobody else sees it). Top to bottom: four numbers (server cost this month with the "i" that shows the formula, cost of one active dentist, biggest part of the cost, files stored), "What the numbers say", the same usage on three kinds of hosting, where the load comes from, and the heaviest dentists (tap one for his details; "Show all" then "Download as Excel").
- **The prices are yours to check and edit:** the Cloudflare prices are the published ones as the meter was built, the rented-server and managed-service prices are placeholders. Press "Edit prices", type what each company's price page says today, save: it stamps "last checked" with today's date. Until you do, the page says the prices are built-in estimates.
- **The meter counts from today:** the first days look small and the page says "Counting since ..." and scales what it has to a 30-day month, so give it a week or two before judging the hosting. Cloudflare's figure leaves out the free amounts that come with its plan, so the real invoice is that number or lower.

## Removal is mirrored at once (the removal signal)

- **Move to the trash / bring back:** with the app open on two devices, move a case to the trash on one. On the other the case leaves the list within about a second (before, it took 20 seconds to minutes). If the case was open on the other device, it closes with the usual notice "moved to the trash on your other device". Bring it back from the trash on the first device and it returns on the second the same way.
- **Delete from the trash:** delete a case for good (or empty the trash) on one device. On the other it disappears within a second, and an open one closes with "removed on your other device". Our server only passes along a random case code and one word (trashed, restored or deleted), never the patient's name, photos or notes, and keeps nothing.
- **Google Drive still follows:** a second or two later the other device also looks at Google Drive, so the folder, the photos and anything that was missed (a device that was offline, or closed) catch up exactly as before. Nothing changes if the signal is lost; the Drive pass remains the safety net.
## Diagnose: one list of problems, with a star

- **One list, one star:** open any case, Diagnose. The right side now has ONE list called Problems, in the order you recorded (the tooth chart first, then the other tools, then what you typed). Each line: the teeth, the plain name, the camera, the star, and a "…" menu. The star is the key finding: the starred ones go on the cover and the first slide, exactly as before; the important ones are still starred for you. Tap a star on and off and check the cover in the files.
- **Add, rename, remove:** type in "Add a problem" and press Enter (commas add several); it goes to the right area by itself. Under the box are the specialty's usual findings: tap one and it is added already starred. "…" gives Remove (a removed problem is not written back by your records; Undo is offered) and, for a problem you typed, Rename; for a starred one it also gives "Mark urgent" (red in the files).
- **Areas are tucked away:** the line "Grouping for the files" under the list shows how many problems sit in each area (Teeth & restorations 2 · Periodontium 1). Tap it only if you want to move a problem to another area; the files, the patient page and your team see the same grouping as before. Please check one exported PowerPoint and one patient page: they should look exactly as they did for the same case.
## Recharge without typing: the owner's switches (server side, Settings > Payments)

- **Where:** Owner Console, Settings > Payments, the new "Automatic approval" block (owner only; no other role sees or changes it). Per payment app (InstaPay, Vodafone Cash) there is one switch for "approve by itself"; below them: hold the first payment of a new dentist, hold above an amount, a daily limit per dentist, how long you can undo (1, 3 or 7 days) and how old a receipt may be (hours). Nothing is switched on until you do it.
- **Dry run means labels only:** while "Dry run" is on, nobody is approved by the system. Every request that comes with a read screenshot just gets a label "would approve" or "would hold" with the eight checks beside it, and still waits for you. Watch it for a week, then turn Dry run off.
- **Where the labels show:** on each payment request in the console (the label and the eight checks, with the reason when one fails), in the list filter "Approved automatically / Held / Dry run", and for an automatic approval a one-tap Undo until its window closes (the credits come back if the dentist has not used them; otherwise the request is marked "credits already used"). Every automatic approval and every undo is in the audit log.
## Recharge without typing (the app and console half), how to try it

- **Try it with a real screenshot on the test site:** on a phone, open Recharge, pick an amount, Continue, then "I've paid". Press "Attach the payment screenshot" and choose a real InstaPay or Vodafone Cash screenshot. After a few seconds the amount, transaction id and receiver fill themselves with a green tick; fix any field the reader got wrong (it loses its tick), press **Send**. If the picture cannot be read, the app says so and shows the old typed id field. In the Console, **Settings > Payments** has the new "Recharge without typing" card: the switches are yours, and **Read the screenshot on the phone** turns the whole thing off.
- **What "Dry run first" shows you:** the dentist sees only "Received, being checked" (never any label), and nothing is approved by itself. In **Requests**, each row gets a grey label, **Would approve** or **Would hold**, with the reasons, and "Checks" opens the list of what passed and failed; the chips on top (All / Approved automatically / Held / Dry run) filter the list. Watch it for a week, then switch Dry run off and an app on to let it approve by itself.
- **When it approves by itself (Dry run off):** the dentist sees "Approved, EGP 300 added" and the row says **Auto**; a held one says **For you** (amber) or **Suspicious** (red, when the transaction id or the picture was seen before). An **Undo automatic approval** button stays on the row, with the time left, for the number of days you chose. This needs the matching server update: until the server is updated, no label or undo button appears and everything works as before.
## Share a link: one link on every device
- **Phone first, then tablet:** open a case on the phone, Share a link, make the link (leave it as it is). Then open the SAME case on the tablet (signed in to the same account) and press Share a link: the tablet shows the SAME link (same address) with Copy, WhatsApp, Share and Open, and does not offer to make another one first.
- **A new link replaces the old one everywhere:** on the tablet make a new link; then look at the phone: its old link is gone and only the new one shows (the old address stops working). Tick "Keep the old link too" and both stay.
- **If the tablet says "Made on another device":** it can see that the case has a link but cannot show it yet. Type your password in the box under it and the same link appears. A link made before this update has no such box: only the device that made it can show it (you can still remove it from any device).
## The tablet's slow sync

- **What was wrong:** every look at Google Drive was re-asking for the same missing small pictures, 15 to 60 seconds each time. Now it asks rarely (after a miss: again in 10 minutes, then 1 hour, then every 12 hours) and in parallel, a few cases at a time and never longer than about 8 seconds.
- **How to check:** Settings, Sync details: press Sync now three times. Each look should take a few seconds, and a step called "Thumbnails" shows only when small pictures were really being fetched.


## Patient page photos: all selected, the same photo in two places, your order

- **All photos start ticked:** open a case, Patient page. A new page has every photo of the case ticked (untick the ones the patient should not see; a face photo still asks for your patient's agreement). Tap a photo to tick or untick it. A page you already made keeps exactly the photos you chose.
- **One grid, your order:** the ticked photos come first, numbered in the order your patient will see them. Hold a photo and drag it to a new place (on a phone: hold for a moment, then drag), or use the "..." under it: Move earlier / Move later. The words under a photo say where else your patient sees it: the problem you linked it to ("Caries · deep: 16") or the step ("Step: Scaling (after)"); nothing means it is only in the group of photos. To link a photo, use the camera on the problem (Diagnose) or on the step (Track), as before.
- **Preview the page:** all the photos sit together at the top of "What we found" (there is no separate "Your situation" any more), and a linked photo also shows under its problem (in the tooth or group story) and under its step. Check it in English and Arabic, and on a phone.

## Two devices change the same case: nothing is lost any more

- **What was wrong:** when two of your devices changed the same case before they had met, the one saved last won as a whole, and what you did on the other (steps ticked, steps added, a patient link made, a picture added, the team sharing) could be thrown away. That is how one device showed 15 steps with 2 ticked while the others showed 13, and a patient link was made twice.
- **What happens now:** the two copies are put together. Ticks, added steps and stages, added problems and plan lines, new teeth on the chart, pictures, the patient link (the older one stays, so the link the patient already holds keeps working), the team sharing and the payment memory all come from both. Words you typed in the same place (the patient's name, notes) still follow the device saved last. Taking a tick off is remembered too, so it stays off on every device.
- **A removal now stays removed:** if you REMOVE a step, a finding, a problem or a plan line on one device while another device is also changing the same case, it is removed on both. The app now remembers when each of these appeared and when it was taken out, so it can tell a removal from something the other device added. Its tick, photos and teeth go with it. (If you take something out on one device and put the same words back on the other device afterwards, it stays; the later action wins.)
- **A two-device test for removals:** on the tablet remove one step from a case; on the phone, without syncing first, tick a different step in the same case. Sync both, then the PC. All three should show the step gone and the tick kept. Do it again the other way round (phone removes, tablet ticks). A removal on a device you only sync later also holds: remove a step on the tablet and sync it; on the phone, which has not synced yet, change only the notes, then sync: the step must not come back on any device.
- **A two-device test:** on the tablet tick two steps and add two steps to a case; on the phone, without syncing first, make the patient page for that same case. Press Sync on both, then on the PC. All three should show 15 steps with 2 ticked and the same patient link. Then un-tick one step on the phone, edit the case's notes on the tablet, sync both: the step must stay un-ticked everywhere. A case you have open is not changed under your hands: it waits for "Update now" or for you to close it.

## One account, the same on every device: small memories

- **The "seen" cards now follow you:** close a card on one device (the getting-started list, the phone-notifications card, the Google Drive offers, the guest sign-up card, the level-up and gift pop-ups, the invite hints) and it stays closed on your other devices after a moment. The "How it works" story you already watched, and the shared cases you already looked at, are remembered everywhere too. Try it: dismiss the notifications card on the phone, then open the app on the tablet (or reload it) and check it does not come back. Nothing is ever "un-seen" by syncing.
- **Your habits follow you:** the findings you starred or un-starred, "one step for all teeth or one per tooth", and the options you use most in the tooth pop-up now arrive on a new device with your templates (they travel inside your library file, only as option names and counts, never a word of a note). Your weekly streak weeks are joined across devices, so exporting on the phone one week and the PC the next keeps the streak.
- **What stays on each device on purpose:** the screen layout (rail open or shut, list or grid view, folded boxes) and the phone's own notification permission (that is the phone's hardware, you switch it on each phone).

## Payment screenshot reader, tuned to real screens

- **What it reads now:** attach a real InstaPay or Vodafone Cash success screenshot when you recharge. The app now reads the amount, the transaction number, who it was sent to and the time much more reliably on the screens dentists really send, in English and in Arabic (including Vodafone Cash screens that show only the logo, and the fee and the total with the fee). Numbers are always taken from the clearest reading, never guessed: a field it is not sure of stays empty for you to type.
- **InstaPay, one extra tap:** on the InstaPay success screen open "More details" first, then take the screenshot. The short version of the screen hides the receiver and the transaction number.
- **Arabic numerals (١٢٣):** one Vodafone Cash screen prints its numbers in Arabic numerals in a special font that the app cannot read yet. The app says so in a yellow line and you type the amount and the transaction number yourself. Please check this once with such a screenshot.
- **A real screenshot, not a photo:** a photo of the screen taken with another phone reads badly (glare, tilt). The checklist on the attach screen now says this, and also shows the new wording for both apps (Arabic too).
