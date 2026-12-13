# Round 38: every device shows every link, and the "Link for another app" (branch `feat/link-for-another-app`)

Two things in one branch.

## Part 1 - every device can show every share link

Why: the Share dialog said "Made on another device: the link can only be shown there" for a link made before links kept a locked key (or on a device that had no account lock yet).
Now a device that holds the key of such a link locks it for your account **once** and sends only that locked copy; from then on your other signed-in devices show the same link (Copy, WhatsApp, Open, Update).

- Happens by itself: a little after the app opens (every link this device holds), and whenever a case's Share dialog or update bar is opened.
- Only fills an empty copy; a copy that is already there is never replaced. The server cannot open it.
- A link that nobody holds the key of any more (made on a device you no longer have) still shows "Made on another device" with Remove.

## Part 2 - Link for another app

> **Replaced on 2026-10-20 by version 2** (`docs/app-link-v2-checklist.md`): the case page with edit buttons, only your signed-in devices, no PIN. The text below describes version 1 and is kept for the record.

Share dialog -> **Link for another app** (only where team cases are switched on).

What it is: an address like `https://casecapture.pro/e/<id>#<key>.<code>` that another company's system (your clinic software) can show inside a frame. Whoever opens it types a **4-digit PIN once per browser**, then sees the
case **with the patient's name** and works on it like a colleague who owns every stage: tick steps, add steps and photos, comment, change the plan. **Every change goes straight into your real case** (no approval) and is listed in
the case's **Activity** as "Clinic system link: ...", each with an **Undo**.

### What you do
1. Case -> Share -> scroll to **Link for another app**. Choose a PIN (or keep the one suggested) -> **Make the link**.
   The first time, the case is shared quietly (same cost as sharing with colleagues: your first free shared cases, then one case, once per case; the line above the button says which). If the case was shared with the patient's name hidden, you are asked first.
2. **Copy** the address and give it to the clinic system, and tell them the PIN. **Show PIN** shows it again later (on any of your devices).
3. **Make a new link** stops the old one at once. **Stop this link** ends it for everybody at once.

### Test on your phone / computer
1. Make the link; open it in a private window: it asks for the PIN, shows the case, and the patient's name is there. Reload: it does not ask again in that window.
2. Type a wrong PIN four times: "N tries left"; the fifth wrong one locks the link ("This link is locked"); the right PIN no longer works. In Share the link shows "Locked ..."; make a new link.
3. In the link: tick a step, add a photo, write a comment, add a step to a stage. Within about a minute (your app open on any device) it is in your real case. On the case's team page -> Activity: "Clinic system link: ticked ..." with **Undo**; tap Undo: the step goes back and the line says "(undone)".
4. Tap **Stop this link**: the open link page says "This link is no longer active" at its next look (within 20 seconds).
5. Put the address into a throwaway page that frames it from another site (an `<iframe src="...">`): it must show inside the frame.
6. Arabic: add `?lang=ar` to the address: the page reads right to left. It works at phone and tablet widths.
7. Dark mode follows the browser; touch targets are 44 px and the PIN field brings up the number pad.

### What the server keeps (privacy)
Only: the link id, a fingerprint (SHA-256) of the secret code, a scrambled check of the PIN (made slowly on the device, then keyed on the server), the count of wrong PINs, the times, and the link's secrets **locked for your account**
(we cannot open it). Never the code, the PIN or the case key; the case stays encrypted. The paragraph for the Privacy page is in `docs/privacy-app-link-paragraph.md`.

### Known limits (honest)
- The link frame keeps nothing on the clinic's computer except the PIN's check (so the PIN is asked once). It needs the internet: a change made offline is not saved (it says so).
- Changes appear in your real case when one of your devices has the app open (a few seconds to a minute). The link's own page shows its changes at once.
- A plan edit through the link adds or removes steps of a stage (the same editor as a colleague's suggestion, without the reason); nothing else of the plan is editable there yet.
- You are not sent a notification for each change (the Activity lists them); colleagues on the case get the usual "activity" notice.
- Photos added through the link count towards the case's photo limits (80 photos, 32 MB).
- A scene in the "How it works" story for this feature is **not** made yet.
- A link that is really used keeps its case alive (the 180 quiet days start again, at most once a day); a link nobody opens for half a year with no other activity ends with its case.

### For the next merge
- Migration `0047_team_links.sql` (journal idx 47). Migration 0046 is the Issues branch: when both are merged, check the journal order; the snapshot `0047_snapshot.json` chains to the 0045 snapshot - set its `prevId` to the 0046 snapshot id after merging.
- Nothing was applied to any remote database. Apply the migration on the TEST database only after merging.
