# Round 25: owner's test checklist

Everything here is on the **test site** (casecapture.pro). Nothing is on `main`.
Database changes already applied to the TEST database by me: 0038 (Forward tap), 0039 (share medal), 0040 (public portfolio).
Pictures: `docs/round-25-preview/`. Start with "Sync details": it is the one I need your answer for.

## Sync details

What changed, in plain words: the "Sync details" page (Settings, then Sync details) now says **where the time went** in each step of a sync, whether the device paused the page, how the device's own storage is doing, how the app's start went, and whether the instant mirror really works. Nothing on it holds a patient name, an address or a key.

**Test 1: the tablet (five minutes).** On the Huawei tablet:
1. Open CaseCapture from the installed app icon. Keep the screen on and the app in front for five minutes. Do not touch anything.
2. Open Settings, then Sync details, then press "Copy details".
3. Paste it into a message to me and send it.

What I will look for in it: for every step that took 2 seconds or more it now says `internet … (of it … before the request left), this device's storage … , waiting …, paused by the device …`. That tells us in one look whether the time went to the network, to the tablet's own storage, or to the tablet not running the page at all.

**Test 2: the instant mirror, on two devices (two minutes).**
1. Open the same case on the phone and on the PC at the same time.
2. On the phone, tick a step.
3. The PC should show the tick within a second or two.
4. Now open Settings, then Sync details, on both and press "Copy details" on each. Send me both.

What I will look for: the "Live line" block now counts what the mirror sent, received and wrote, and gives a reason for every change that was not written (for example "already had this version or a newer one", or "could not open it").

**If the page says "Off: this device's account key is out of date"**: type your password once in the box right under it. That is the same "Open it now" box as in the shared cases. The line then turns to "On" by itself.

**Small things to look at while you are there**
- The page reads well on a phone (nothing runs off the side) and in Arabic.
- "Last backup" on the tablet: after the five minutes it should be recent. If your edits were waiting, they now go up first, right after Google Drive has been looked at once, before the slow parts.
- Nothing else in the app changed.

## Sample case

On the **test site** once published; nothing is on `main`. No database change. Pictures to look at first: `docs/round-25-preview/sample-*.png`.

What it is: a ready, made-up case for every specialty (all fifteen), drawn with clean illustrations instead of photographs. A newcomer opens it, taps Export, and sees the real slides, the PDF and the web page in two minutes, then taps "Make my own".

- **Home, brand-new account on a phone.** Sign up with a fresh account (no cases yet). Home shows the card "See a finished case in 2 minutes" with a before and after picture, "Open the sample case" and "Start my own case". If your profile has a specialty, the card is that specialty; if not, a row of specialty names lets you pick one. Check: the pictures arrive without the card jumping, the card has a small cross that hides it for good, and in Arabic everything reads right to left.
- **Open the sample.** Tap "Open the sample case". It opens a full case: a patient called "Sample Patient" (or "مريض تجريبي"), the chief complaint, the tooth chart and the clinical records filled in, the diagnosis, the plan with its steps, and the Track page with some steps already ticked. Under the top bar a slim blue band says "Sample case · made-up patient" and changes its line with each step. On the very first open the Export button glows gently (it never jumps).
- **Make the files.** Tap Export, then Generate. You get PowerPoint, PDF and web page. Every slide, every PDF page and the web page itself carry a clear amber "SAMPLE" label at the bottom, and the file names start with "Sample_". It costs nothing: your case balance does not move, and nothing is counted (no level, no streak, no goal, no "exported" mark).
- **It stays on this device.** The sample is not backed up to Google Drive, not sent to your other devices, and Share a link, Patient page and Invite a colleague each show one plain line ("This is a sample. Make your own case to share it.") with a "Make my own" button.
- **It is a playground.** Change anything. In the case menu (the three dots) choose "Reset the sample" to put it back as it was. You can also duplicate it (the copy is a sample too) or delete it like any case.
- **Library.** The sample's card has a "Sample" chip. It never shows as "continue where you left off" and never counts in your numbers on Home.
- **New case.** In the New case window, under the list, the quiet link "See a sample case first" lets you open the sample of any specialty, also when you are an experienced dentist looking at a new specialty.
- **After your first real case**, the Home card never comes back, even if you delete that case (the memory is on your account, so it is the same on every device).
- **Please read the sample of your own specialty as a specialist** and tell us anything that is clinically off: a number that does not fit its diagnosis, a plan you would not make, a word you would not use, a tooth in the wrong place, a drawing that shows something wrong. The drawings are illustrations, not photographs: say if a picture looks odd or unrealistic.
- **Not tried by us:** a real phone for the glow cue and the first-open feel, and the Arabic text by a native reader. We tested in the browser on a computer, with phone and tablet sizes, in English and Arabic, light and dark.

## Forward a shared case

On the **test site** once published; nothing is on `main`. One database change: **migration 0038** (it only lets the "Forward" tap be counted; the old rows are kept as they are). It must be applied to the test database before the new build goes live.

- **Where it is.** Open any shared case link on your phone. In the top bar, between the logo and "How it works", there is a small quiet share icon. It does not glow. The sign-up button and "How it works" look and work as before. Check the bar on your smallest phone: it must stay on one line.
- **The sheet.** Tap the icon. A sheet slides up (a small window on a computer) with the message your colleague will read, a blue "Send on WhatsApp" button and a "Copy link" button. On phones that have a system share sheet there is a third line, "Send another way". The last line says: the link stops working 24 hours after it was first opened.
- **WhatsApp.** Tap "Send on WhatsApp". WhatsApp opens with the line and the whole link already typed. The link must end with the long key after the `#` sign. Send it to yourself and open it: the case must open.
- **Copy link.** Tap it. The button says "Link copied" for two seconds. Paste it somewhere: it must be the whole link, same as above.
- **Arabic.** Switch the page to Arabic: the icon is named in Arabic, the sheet reads right to left, the line is in Arabic, the link itself stays left to right.
- **Not over a photo.** Open a photo full screen inside the case: the bar steps away and the Forward icon cannot be used. Close the photo and it works again.
- **Counting.** In the Console, Insights, the shared-links part now says "N tapped Forward to pass the case on to a colleague" once someone really sent or copied. It is its own number: it is not added to the sign-up taps. Just opening the sheet counts nothing.
- **Keyboard.** Tab to the icon, press Enter: focus moves into the sheet. Escape closes it and focus returns to the icon.
- **Not tried by us on a real device:** the system share sheet and the WhatsApp hand-over on a real iPhone and a real Android phone. We checked the bar width (320, 360 and 390 px, English and Arabic), the sheet and the link in Chrome on a computer.

## Share counter and medal

On the **test site** (casecapture.pro) once published; nothing is on `main`. **One database change (migration 0039)**: it adds one small field to the accounts table (which dentist's shared case
brought a new dentist in) and lets the bell carry the new notice. It only adds, nothing existing changes. Pictures to look at first: `docs/round-25-preview/medal-*.png`
(made-up names only).

What it is: a dentist who shares a case and brings a colleague in gets **recognition, nothing else**. No free cases, no code, no money. The Home rewards card says
"N colleagues joined from your shares" with a medal: **Bronze sharer (1), Silver sharer (5), Gold sharer (15), Platinum sharer (40)**. The numbers 1, 5, 15, 40 live in one
place in the code, so you can change them later without touching any screen.

### Your test (about 10 minutes, two phones or one phone and a private window)

You need two accounts: **Dentist A** (signed in, on phone A) and a **new colleague** (phone B, or a private window, signed out, with an e-mail you can open).

1. **Before anyone joins.** On Dentist A's Home, open the rewards card. You see "Share a case, bring a colleague" and a **Share a case** button, not a dead zero.
   Tap the button: you land in the case list with one calm line "Open a case and tap Share...". The small cross closes that line.
2. **Share a case.** On phone A open any case, tap Share, copy the link and open it on phone B (or the private window).
3. **Join from it.** On phone B tap any of the three sign-up invitations on the shared page (the top bar, the card at the end of the case, or the bar that slides up),
   create the account and **confirm the e-mail** from the mail.
4. **Look at phone A without reloading.** Within about 20 seconds you should see, by themselves:
   - the small amber panel at the top of the rewards area: **"You earned the Bronze sharer medal"** with "1 colleague joined from your shares", **Share again** and **Got it**;
   - after **Got it**, the card row: "1 colleague joined from your shares", the **Bronze sharer** medal and "4 more to Silver sharer";
   - the bell: **"A colleague joined from a case you shared"**; and, if phone alerts are on, one phone notice with the same words and nothing else.
5. **Tap the row.** A small sheet opens: the count, the four medals (the reached ones filled, the others dashed with how many more), the line "Counts a dentist who signed up
   from a link you shared." and a **Share a case** button.
6. **The panel comes once.** Tap Got it, reload, open the app on your other device: the panel does not come again for Bronze. It comes again only for the next medal (Silver at 5).
   It never appears while a pop-up is open, while you are typing in a field, or in the middle of a tap.
7. **Not counted (all of these should leave the count where it was):**
   - a colleague who signs up from the link but **does not confirm the e-mail**;
   - you signing up a second account of your own from your own link;
   - a second sign-up from the **same phone** (one phone brings in one colleague);
   - someone who found the app by themselves (no shared link).
8. **A link that is already dead still counts.** A shared link stops working a day after it is first opened. A colleague who opened it, and signs up a few days later
   (up to 30 days) from the same phone, is still counted.
9. **Arabic and dark.** Switch to Arabic: the row, the sheet and the panel are right to left with the Arabic medal names ("مشارك برونزي"...). Switch to dark: the row and the panel stay readable.
10. **Less motion.** With "Reduce motion" on in the phone settings, the small light behind the medal in the panel keeps pulsing very gently (slower); nothing else moves, there is no confetti and no sound.

### Things to know

- You see **how many**, never **who**. The new colleague's name, e-mail and case are not in the count, the bell, the phone notice or the sheet. The shared link's secret key is never sent to us; the page only
  passes the link's public id (not secret) when the sign-up button is tapped.
- At most **one bell notice and one phone notice per hour** per dentist, however many colleagues join (the count itself is always exact).
- A safety limit: one dentist is credited with at most 30 new accounts in 24 hours. Real sharing never gets near it.
- A dentist the owner stopped from inviting (the existing switch on the dentist's page) or a suspended dentist earns no count.
- The Insights "Brought in by sharing" numbers are unchanged.
- **Order matters:** apply migration 0039 to the test database **first**, then publish the new version. The new version reads the new field on every sign-in refresh, so it must not run on a database that does not have it yet (the old version keeps working on the new database).

## Public portfolio

What it is: a page of your own (`/dr/your-name`) with the highlights of your finished cases, to send to patients and colleagues. It opens after 10 finished cases.

Try this on your phone:

1. On Home, open the gold rewards box. If you have fewer than 10 finished cases you see a locked line: "Your public portfolio opens at 10 cases", a bar with "6 of 10" and "See what it looks like". Tap that line: a sample page opens (made-up cases, drawn pictures).
2. With 10 finished cases you see ONE gold message: "Your public portfolio is open", with "Later" and "Choose my first case". It comes once for your account, never again on any device.
3. "Choose my first case" opens the Portfolio screen. Make your page: check your name, clinic, city and specialty, pick the address (3 to 30 letters or digits; it tells you at once if it is taken), tap "Create my page".
4. Tap "Add cases". Finished cases with before and after pictures can be ticked. The others are grey with the reason next to them ("Not finished yet: 2 steps left", "No after picture yet", "1 problem has no treatment").
5. Tick one and tap "Add 1 case". Check the pictures, the short title and the lines the public will read. A line you typed yourself starts switched off. You must tick "The patient agreed to show this case in public" before "Publish" works.
6. Back on the Portfolio screen: copy the link or send it on WhatsApp, open it in another browser. You should see your name, your clinic, the before and after picture you can slide with a finger, and the plan and what was done when you tap the case. There is no patient name anywhere.
7. Switch "Show a WhatsApp button" on (the number comes from Settings; if there is none it tells you where to add it). Open the public page again: the button is there.
8. Try the up and down arrows (or drag the grip) to reorder, "Take off" to remove a case (the public copy disappears at once), "Unpublish the page" (the address then says "This page is not available") and "Delete the page".
9. Open the public page in Arabic (the page follows the phone's language, with a language button at the top) and in dark mode.
10. In the Owner Console, open "Portfolios" (Admin group): the list shows each page with its cases, how often it was opened and its reports. "Take down" hides the page and the dentist gets a bell notice. Under Settings, Features: "Public portfolio" turns the whole thing off for everyone, and "Portfolios may appear on Google" is off.

The one thing only you can do: paste `docs/privacy-portfolio-paragraph.md` (English and Arabic) into the Privacy page of the console. It is the new, stated exception: the highlights the dentist chooses are kept readable on our server, with the patient's agreement for each case.

The database step (migration `0040_portfolio`: five new tables and one more bell notice type) is already done on the test database. The number of cases that opens the portfolio is 10; it is a setting in the database today (`portfolio_unlock_cases`), not yet a box in the Console.

## Shared cases use your normal ranges

What it is: when you share a case with a colleague (Team cases), your own normal ranges go with it. The colleague sees the same words as you ("Normal", "High", "Low", the reading sentences, and the values worked out from other values), even if their own ranges are different. Their own templates are never changed.

Try this with two phones, or one phone and a second account:

1. On your phone, open Settings, My templates, pick your specialty, open Clinical records and the Cephalometric tool, and change one normal range. For example, make the SNA range 85 plus or minus 2 (the standard is 82 plus or minus 2).
2. Open a case, type SNA 86 in that tool, and look at the reading. With your range it is inside the normal range. With the standard range it would say the maxilla is protrusive.
3. Share the case with a colleague (or with your second account) and let them open it.
4. On their screen, open the Diagnose chapter, "Clinical records". The SNA row shows your range (85 ± 2) and the same reading as yours, with no "Protrusive" word. Under the section title, a quiet grey line says "Readings use Dr (your name)'s normal ranges". It shows once, and only when your ranges are different from the standard ones. Your own screen never shows it.
5. Ask the colleague to export the shared case (if you allowed export). The file uses your ranges too.
6. Back on your phone, change the SNA range again (for example 84) and wait a few seconds. The colleague's screen updates by itself with the new range. No need to share again.
7. Put your range back to the standard one. The grey line disappears on the colleague's screen and the reading goes back to the standard wording.
8. Switch the app to Arabic on the colleague's phone: the grey line is in Arabic too.

Good to know:

- Only the numbers of your ranges are sent (and the limits of the bands). Nothing you typed in your template, no patient detail, and no other setting goes with them.
- A case shared from an older version of the app has no ranges in it, so the colleague sees the standard ones, as before.
- Nothing to do on the database or the console for this one.

# Round 25: owner's checklist — social picture and fifth-case card
# Round 25: checklist for the owner

(Other builders add their own headings to this file.)

## Picture for social media

What it is: on the "Your files are ready" screen, under "Share a link", a new card makes a before and after picture for Instagram or Facebook in one tap. Nothing about the case or the picture goes to our server: it is made on your phone.

Try this on a phone:

1. Export a case. Under "Share a link" you see "Picture for social media" with two tiles: "Square post" and "Story 9:16". Each tile shows a small live picture of your own photos.
2. Below the tiles you see "Before" and "After" with a small photo each. These are the case's own before and after photos. Tap one to choose another photo from the case.
3. Tap "Make the picture". You see the picture with your clinic name, your logo (if you have one), your name as doctor, the case type as the title, the treatment in a few words, and at the bottom the app address and "Made with CaseCapture".
4. Tap "Share" (phones that can share files) or "Save". Tap "Copy caption" and paste it in Instagram. You can change the caption before you copy it.
5. The picture never shows the patient's name, age or file number, and there is no link to the case.
6. If one of the photos shows the patient's face, a reminder about consent comes first. Tap "My patient agreed" to continue.
7. A case with fewer than two usable photos shows a calm note and an "Open Photos" button instead.
8. Switch the app to Arabic: the card, the picture and the caption are right to left.

What to look at: is the picture one you would be proud to post? Are the photos big enough? Two portrait photos in a story sit side by side so they come out bigger.

Not shown on a plan that does not have the "Social stories" look. On a paid plan that switched "Made with CaseCapture" off, the address and that line are left off the picture too.

## After your fifth case

1. When you finish the fifth case in all (counted from your whole account), the finished-files screen shows one warmer card instead of the usual invite line: "You have made 5 cases with CaseCapture", with "Tell a colleague", "Share your work" and "Not now".
2. "Tell a colleague" opens the usual invite window with the same reward words. "Share your work" takes you to the picture card above.
3. After you have seen it for a moment, it is remembered for your account. It never comes back, also not on your other devices. On later exports the normal invite line returns.
