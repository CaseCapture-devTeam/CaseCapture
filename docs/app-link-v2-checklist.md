# Link for another app, version 2 (branch `feat/app-link-v2`)

This replaces the "Part 2" of `docs/round-38-checklist.md`. Why: you tested the first version inside your clinic system and chose four changes.

## What changed, in plain words

1. **It looks like the shared case page** (the page a share link shows), not the team page. On it are small buttons:
   - a **round tick** before every step (tap to mark it done, tap again to take it back);
   - a **camera** after every step (add a photo to that step);
   - a **pencil** on every plan line (add or take out values of that line);
   - a **camera** on every key finding and every problem (add a photo to that finding).
   Nothing else on the page changes, and ordinary exports and share links do not have the buttons.
2. **Only your own signed-in devices can open it. No PIN.** The PIN question is gone everywhere (the section in Share, the page, the words).
   A person who gets the link but is not signed in to your account sees "This link does not open on this account" (or "Sign in to CaseCapture on this device first" on a device nobody is signed in on). Even a different CaseCapture account gets nothing.
3. **The phone problem is fixed.** On your phone, inside the other app, the box first showed an empty or error screen, and later the PIN. The cause was the page's safety net: when the app needed more than 12 seconds to start on a slow phone,
   it threw the page away and loaded it again, and the second time it gave up with an error box. Inside a frame the page now never reloads itself and never updates itself; it waits up to 40 seconds, and if it really cannot start it says so in words with two buttons (**Try again** and **Open in a tab of its own**).
4. **"Updated 1 Jan 1970" is gone.** If the time is not known the line is simply not shown; when it is known it shows the real time of the last change.

## What you do

1. Case -> Share -> **Link for another app** -> **Make the link** (no PIN to choose). Copy the address and give it to the clinic system.
   Links you made before still work, and now open only on your signed-in devices; the PIN you set no longer matters. Make a new link if you want the address to carry the "open in the app" help (`?c=...`); the old one works the same otherwise.
2. In the clinic system, the box shows your case. Tap a tick / camera / pencil. After a change the page redraws by itself (it keeps its place), and a message offers **Undo** (for ticks and plan changes).
3. A change reaches your real case when one of your devices has the app open (a few seconds to a minute), and is listed in the case's **Activity** as "Clinic system link: ...".

## Test it (phone and computer)

1. On the phone **inside the clinic system**: open the case box. Expected: it opens straight onto the case page (no PIN). If your phone's browser asks "Continue with your CaseCapture account", tap it once.
2. Tap a **tick**: a message "Marked done: ..." with **Undo** appears and the tick fills. Tap **Undo**: it goes back.
3. Tap a **camera** on a step: the photo window opens (camera or files). Send a photo; within a moment it shows under the step.
4. Tap a **pencil**: a window shows the values of that plan line. Add a value, send: "Plan changed". Undo works.
5. Tap the **camera on a finding** (a key finding at the top, or a problem): send a photo; it shows under that finding ("Findings in pictures"). On your real case it is linked to that finding after your device has the app open.
6. On a device where **nobody is signed in** (a private window): the box says "Sign in to CaseCapture on this device first"; the button opens the sign-in; after signing in, tap "I have signed in".
7. Sign in with **another CaseCapture account** and open the same link: "This link does not open on this account".
8. A phone app whose own browser cannot allow it: "This app cannot show your CaseCapture inside it" and the button **Open in my CaseCapture app** opens the case in the app.
9. Arabic: add `&lang=ar` to the address; the page reads right to left, and the buttons have Arabic names.
10. Slow phone: with a weak connection the box shows the loading ring for a while; it must **not** flash an error and start again.

## Known limits (honest)

- **Undo inside the box** puts the opposite change back (un-tick, the opposite plan change). It does not remove a photo (take a photo out in the app: Activity -> Undo).
- A photo on a finding is linked by the finding's **words** (the words you typed or the app's own words). If the app wrote that finding in another language than the page is shown in, the photo still arrives in your case but may not hang under the finding.
- Some browsers (Safari, some phone apps) only let a frame use the sign-in after **one tap** ("Continue with my CaseCapture account"), and only if you opened CaseCapture itself on that device recently. Where the browser never allows it, the button to open the app is shown.
- The server's sign-in cookie is now `SameSite=None; Secure` (needed for the frame), and the two calls that use it (`/auth/refresh`, `/auth/logout`) must carry the header `X-CC-Auth`, which only our own pages send. The app is updated at the same time; an old open copy of the app is updated by the normal forced update.
- The page's look is the light "Clinical" web style (the shared copy does not carry your export style).
- No database change: the old PIN columns stay in the table, empty and unused. Nothing was applied to any remote database.

## For the privacy page

Replace the old paragraph with `docs/privacy-app-link-paragraph.md` (English and Arabic; no PIN, only your signed-in devices).
