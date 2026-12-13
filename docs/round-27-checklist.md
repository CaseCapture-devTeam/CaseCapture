# Round 27: owner's test checklist

## Inviting a new dentist by link

What changed, in plain words: you sent a link by WhatsApp to a dentist who is new to CaseCapture, and on his iPhone the page said "This invitation is no longer available". What had happened is that he had already joined on an earlier tap, and the second tap met a link that was already used up. Now the page knows the difference:

- If he opens the link again and he is the one who joined, the case simply opens.
- If another account opens a used link, it says "This link was already used by another account. Ask Dr X for a new link."
- If nobody is signed in, it says "This link was already used. If it was you, sign in to open the case." with a Sign in button. After he signs in, the case opens.
- The link keeps its secret part safe on the phone for as long as the page is open in that tab, even if the page reloads by itself. An update never reloads an invitation page behind his back.
- In your "Invite" window you now see who used each link ("Used by Dr X, joined 5 minutes ago") for a week, and a "Make a new link" button next to it (one tap, same permissions as before). The link text now says the true rule: "Whoever signs in with it first uses it up."
- When you invite by e-mail, a new button "Also send the link on WhatsApp" appears under the confirmation. It makes a one-use link on your own device. The e-mail itself still has no link to the case and no secret in it.
- When a new dentist signs up from a link, you see him join in your list at once, and he lands on the case.

Pictures: `docs/round-27-preview/` (`invite-used-member-phone.png`, `invite-used-signedout-phone.png`, `invite-used-by-pc.png`).

**Test 1: the colleague who joined opens the link again (three minutes, two phones or a phone and the computer).**
1. On your device, open a shared case, tap Invite, and under "Not on CaseCapture yet? Send a link" make a link. Send it to your second account by WhatsApp or copy it.
2. On the second device, open the link. Create a free account from it (or sign in with a spare account). You should land on the case.
3. Close the page and open the SAME link again on that device. Expected: the case opens. You must not see "no longer available".
4. Open the same link while signed out (a private window is fine). Expected: "This link was already used" with a Sign in button. Tap it, sign in, and the case opens.

**Test 2: a third person (two minutes).**
1. Open the same used link with a third account that is not on the case.
2. Expected: "This link was already used by another account. Ask Dr (your name) for a new link." and nothing else. The case does not open and no photo shows.

**Test 3: what you see as the lead (two minutes).**
1. Open Invite on the case on your own device. While it stays open, let the second account join with a fresh link.
2. Expected: the new colleague shows in the list of colleagues at once, and the link shows as "Used by Dr X", with when he joined.
3. Tap "Make a new link". Expected: a fresh link appears with Copy and WhatsApp, with the same permissions as the link before.
4. Read the sentence under a link. Expected: "Whoever signs in with it first uses it up."

**Test 4: invite by e-mail, then also by WhatsApp (three minutes).**
1. Open Invite, then "Invite by e-mail", write the new dentist's address and press Send invitation.
2. Under the confirmation, tap "Also send the link on WhatsApp". Expected: a link card for that address with WhatsApp and Copy. The WhatsApp message opens with the link ready.
3. Open the e-mail he received (or the test site's mail log). Expected: no link to the case and no secret part (nothing after a # sign).

**Test 5: the same in Arabic (two minutes).** Switch the app to Arabic and repeat the used-link screens (member, other account, signed out). Everything should read in Arabic, right to left.

**Small things to look at while you are there**
- After the link is used, the old link row no longer has Copy or Revoke. It only says who used it.
- A used link disappears from the list a week after it was used.
- If you open your own link while signed in as yourself, it says it was used by another account. That is expected: you are the lead, not a colleague.

Nothing here is on `main`. Branch `fix/invite-link-used`.

## Updates without waiting

What changed, in plain words: there is no "A new version is ready" bar any more, no "Refresh", no "Later" and no countdown. When we publish a new version, your phone or computer downloads it quietly in the background (a few seconds), and the app switches to it at a moment when you would not notice: when you leave the app (another tab, the home screen, the screen locks), when you come back after more than two minutes away, or when you open Home or your list of cases. It never switches while you are typing, holding something with a finger, with a pop-up or menu open, while a case is being saved, while a file, a video or a backup is being made, while you are offline, or on a link page (an invite, a shared case, a patient page, a doctor page). If it could not find a quiet moment for a whole day, it goes in at the first moment when nothing can be lost. After the switch you are back on the same page, at the same place on the screen.

Also faster: a changed sentence of text now downloads one small file (about 10 to 25 KB) instead of almost the whole app. The big, rarely used tools (PDF, PowerPoint, the video, the readers, the "How it works" scenes, the owner's console) are no longer part of the first download; the first time you use one it is kept on the device for good, and after an update it is refreshed quietly if you had used it, so it still works offline. If a very old open page asks for a part that is gone, it shows "Getting the latest version…" for a moment and updates, instead of an error.

**Test 1: you never see an update (five minutes, needs two builds).**
1. Open the test site on your phone and use it normally (open a case, look at the photos).
2. I publish a new build while you are using it. Keep working for a minute: no bar, no pop-up, no reload, nothing moves.
3. Press the home button (or switch to another app) for ten seconds, then come back. You should land on the same page, and the new version is there. In Settings > Sync details, the build line should show the new number.

**Test 2: coming back after a while (two minutes).**
1. Leave the app open on a case page and lock the phone for three minutes. Unlock it.
2. The app should look the same as when you left (same page and same place on the screen), now on the newest version.

**Test 3: it never interrupts you (three minutes).**
1. Type a note in a case and keep a pop-up open while a new build is published. Nothing should reload under your fingers.
2. Start making a PDF or a video and leave the app: the file should finish; the app switches only afterwards.
3. Open a patient page link or a doctor page link (the ones that start with /p/ or /dr/) and leave it open: it never reloads by itself.

**Test 4: offline after an update (three minutes).**
1. Make a PDF once (so the PDF tool is kept on the device).
2. After the next update, switch the phone to flight mode and make a PDF again. It should still work.

**Small things to look at**
- Settings > Sync details: after a publish, the "build" line changes to the new number within a few minutes, even if you did nothing.
- "How it works", scene "Updates arrive by themselves": the text and the small picture now say the update is quiet (no "Later" button in the picture).
- If you ever see "Getting the latest version…" on a page, it should turn into the normal page within about ten seconds. If it turns into "Something went wrong" instead, tell me which page it was.

Nothing here is on `main`. Branch `feat/silent-updates`.

(Each builder of this round adds its own heading below.)

## Motion on your phones

On the **test site** (casecapture.pro), on the same phone that showed you still pictures twice. Nothing is on `main`. No database change. Pictures to look at first:
`docs/round-27-preview/home-film-gentle-phone.mp4` (the home film and the page moving on a "less motion" phone) and `docs/round-27-preview/home-film-off-phone.png`
(what Settings, Motion, Off shows).

### What was wrong

Many phones switch "reduce motion" on by themselves (battery saver, for example). The app took that as "show still pictures", so on your phones the home film and the
page stood still. Now the phone's answer only decides the **default**: the app keeps moving, only more gently (slower, softer, no big slides or zooms).

### Your test (about 5 minutes, on your phone, battery saver on if you can)

1. **The home film moves.** Open the home page (signed out). The film starts by itself, one picture fades into the next, the caption changes, and the bars under it fill.
   It no longer asks you to press Next.
2. **The page moves when you scroll.** Scroll down: each card rises a little and fades in as it arrives. Nothing jumps or slides far.
3. **The same softness everywhere.** Open "How it works", a shared case link and a pop-up (for example the support chat): they all still move, gently.
4. **Settings, Motion.** Sign in, open Settings, then Profile. Under Theme there is **Motion**: Auto, Full, Gentle, Off.
   - **Auto** (the starting choice) follows your phone: gentle when your phone asks for less motion, full otherwise.
   - **Off** is for people who want no movement at all: the home film shows still pictures with Back and Next, and nothing slides or fades.
5. **It follows you.** Choose Off on one device, then open the app on another device where you are signed in: it follows after a moment.
6. **Arabic.** Switch to Arabic: the control reads الحركة with تلقائي, كاملة, هادئة, بدون.

If something on a phone still looks frozen when Motion is on Auto, tell me which screen it was.

## Case video: smoother and the whole story

What changed, in plain words: the case video is now made by a new engine. Before, the phone or computer drew the film while it recorded it, so if it was busy a frame could be late and the motion looked a little jumpy. Now every picture of the film is drawn at its exact moment, 30 for every second, and handed to the video maker one by one, so the motion is even. On Chrome, Edge and Safari it is also made faster than it plays (a 30 second film takes about 10 to 15 seconds).

Pictures are never cut any more. A photo is always shown whole, with a soft blurred copy of itself behind it, so an X-ray, a tall face photo and a wide smile photo each show everything. The slow zoom moves only a little (at most 6 per cent) and never reaches the edge of the picture.

The film can now tell the whole case: every step you ticked with its day and month, the first pictures (smile, profile, bite, gums, X-rays, depending on the specialty), the photos you linked to findings and to steps, all your before and after photos, then the before and after slide and your clinic card. It has two lengths: short (about 30 seconds of the best moments) and full (up to 90 seconds). Your own typed words are used too (a line that contains the patient's name, phone number, file number or date of birth is left out, as everywhere else).

Each specialty tells its story its own way (an orthodontic film opens with the smile, profile and bite; a root canal film opens with the X-ray; a gum film looks at the gums first; a cosmetic film opens with the smile), with chapter titles in warm plain words in English and Arabic.

There are four looks (Clean clinical, Bold social, Elegant dark, Warm for patients) and five kinds of music (calm, uplifting, cinematic, energetic, or none). All of it is made on your device: no photo, no text and no video goes to our server.

This is the engine only. The screen where you pick the look, the length and the music, and read and edit "What the video will say", is the next piece. Until it lands, the video card on the Export page keeps working as before and simply makes a short, clean, calm story with the new engine.

Pictures and sample videos: `docs/round-27-preview/` (one full video for each look, one in Arabic, one square, and a 5 second preview of each music). The numbers are in `docs/round-27-preview/video-measurements.md`. The clinic names in the samples are made up.

**Test 1: the same video card, now with the new engine (three minutes).**
1. Open any case that has a before and an after photo, go to Export, and press "Make the video" (Story shape, music on).
2. Watch it in the player: the motion should be smooth, every photo should be whole (nothing cut off), and the music should be soft.
3. Make it again with "Soft music" off: the video should be silent.
4. Press Save or Share and play the file in your phone's gallery or WhatsApp.

**Test 2: your own words and every step (three minutes).**
1. Take a case with several ticked steps, one of them typed by you (not from the suggestions).
2. Make the video. The film is short, so it shows three key steps. (The full length with every step comes with the next screen; you can look at the full sample videos now.)
3. A typed step should appear as you typed it. If you type a patient's name into a step, that step should not appear in the film.

**Test 3: the sample videos (ten minutes, on your phone or computer).**
1. Open the six videos in `docs/round-27-preview/`. For each, tell me: is the motion smooth, are all photos whole, is the text easy to read, do the words sound right.
2. Listen to the five music files. Which moods do you want to keep?
3. Look at the Arabic one: it should read from right to left, with the Arabic words in the right order.

**What to tell me:** which look and music you like for which kind of dentist, anything that looks cut, jumpy or hard to read, and any wording you would change.

Nothing here is on `main`. Branch `feat/video-engine`.

## Case video studio

There is now a **Video** tile on the Export page, next to PowerPoint, PDF and Web page. It is always there: you do not have to make the files first. It opens the studio (a full-screen sheet on a phone, a large window on a computer). The case menu still has "Make a case video" and opens the same studio.

In the studio, the preview at the top plays the real film as you change things. Under it:
- **Look:** the shape (Story, Square, Wide), four styles (each card has a small moving picture of how that style moves), five kinds of music (each has a 5 second taste) or no music, and the length (Short or Full story, with how many seconds your case makes).
- **Words:** what the video will say, chapter by chapter. Tap a line to change it, or switch it off. A line that would show the patient (name, age, date of birth, file number, phone) is refused with a plain message. Any part can be hidden and shown again. The closing card is always there.
- **Photos:** switch a photo off, drag photos into a new order (or use the three-dots menu: Move earlier, Move later), choose the cover and the before and after pair for the reveal.
- **Made with CaseCapture:** on by default. Switch it off and the studio says "+1 credit for this video". It is charged once when you make the video, and only once for that case: making a clean version of the same case again is free. The free first video does not cover it. On the sample case it is free.

Everything you choose is remembered for that case, also on your other devices, so reopening the studio shows the same thing. Nothing about the video goes to our server except the charge.

Then press **Make the video**: you see how many seconds are left and can cancel. When it is ready you can watch it, Save it or Share it, or press "Make another version" to come back with all your choices kept.

Pictures: `docs/round-27-preview/studio-*.png`.

**Test 4: find it and make a video (five minutes, on your phone).**
1. Open a case, go to Export. Without making any file, find the Video tile and tap it.
2. Play the preview, move the bar, try Square and Wide, then each of the four styles. The preview should change at once.
3. Tap the small play button next to two kinds of music to hear them. Choose one.
4. Make the video and save or share it. Check it matches what the preview showed.

**Test 5: your own words and photos (five minutes).**
1. Open the Words tab, open "Findings", change one line to your own words, switch another off.
2. Try to type the patient's name in a line. It should be refused and nothing should change.
3. Open the Photos tab, turn one photo off, move one photo later, choose another before or after for the reveal.
4. Close the studio and open it again from the Export page and from the case menu. Everything should still be as you left it.

**Test 6: removing the CaseCapture line (three minutes).**
1. In the Look tab, switch "Made with CaseCapture" off. It should say "+1 credit for this video", and the bar at the bottom should say what pays it.
2. Make the video. The closing card should have no CaseCapture line. Check your credits and the history: one extra "Case video without the CaseCapture line".
3. Open the studio again on the same case and make it again: it should say it is already paid for and cost nothing more.
4. With no credits left, the switch should say so, and the video should wait until you switch the line back on.

**Also check in Arabic:** the studio should read from right to left and every word should be Arabic.

**What to tell me:** is it easy to find, does the preview feel smooth on your phone, are the four look cards clear, are the words under each choice right, and is "+1 credit for this video" clear.

Technical notes for me: migration 0043 (kind `video_clean` in the charges table) must be applied to the test database before this works for a dentist who removes the line. Branch `feat/video-studio`, built on `feat/video-engine`.
