# Round 27: owner's test checklist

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
