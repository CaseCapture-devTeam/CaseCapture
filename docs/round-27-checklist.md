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
