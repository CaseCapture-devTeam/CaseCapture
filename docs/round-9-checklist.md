# Round 9: pictures that protect themselves, a steadier tooth pop-up, "What's new": how to test it

Everything below is on the **test site** (casecapture.pages.dev, build 2ef81eb). Nothing is on `main`. Built and checked on 2026-10-08
from what you reported that morning. No change to the server database. Use made-up cases, not real patients.

Pictures: `docs/round-9-preview/` (12 pictures).

## 1. Why the tablet showed broken pictures, and what the app does about it now

**What happened.** Chrome on Android keeps the text of your cases in one place and every picture in a separate folder of files. On your
tablet Chrome lost its grip on that folder: text fine, every picture unreadable. Restarting the tablet gave it back. Nothing was lost.
The fault is inside Chrome, so the app cannot stop it happening, but before today it did not even notice.

| Piece | What it does now |
|---|---|
| It notices | The app tests whether stored pictures can really be opened: a few seconds after it starts, when you come back to it, every 5 minutes, and the moment a picture fails to load |
| It protects | While a device cannot open its pictures: a photo cannot be deleted (your choice: "block with a message"), an export takes **no credit** and makes no file, a shared team case is **not re-sent without its pictures**, the Google Drive backup waits and says the real reason instead of "offline", and a backup file, a share link or a patient page is not made. Each one says in plain words that nothing was charged or lost |
| It repairs itself | It checks again, then refreshes the app by itself at a safe moment (your choice: not while you type, export or have a window open), at most once in 10 minutes. If that does not free Chrome, a bar stays: "This device cannot open your pictures right now. Your cases and pictures are safe. Close CaseCapture completely and open it again. If the pictures are still missing, restart this device." It keeps checking and says "Your pictures are back." when they are |
| Thumbnails that cannot break this way | A small copy of every thumbnail is now kept together with the case text. Lists, case cards and the Photos step draw from it, so they **keep their pictures even while Chrome is stuck** (picture 12). Your existing photos get their copy quietly in the background the first time you open the updated app |
| It tells you | Console → Insights counts, without any patient data, how often a device could not open its pictures and how often they came back |

**What I could and could not prove**
- I cannot make Chrome get stuck on purpose. I tested everything with **simulated** unreadable pictures in a real browser: thumbnails kept
  showing (0 of 8 broken), the warning came from the regular check, the app refreshed itself once and never looped, deleting was refused,
  and "Your pictures are back." appeared when reading worked again.
- A web app cannot restart Chrome. If its own refresh does not help, the bar tells the dentist what to do. With the sturdy thumbnails you
  can still see and browse your cases meanwhile; opening a photo full size, exporting and backing up wait until the pictures can be read.
- I do not know whether closing and reopening the app alone would have fixed your tablet (you restarted it). If it happens again, please
  try closing the app first and tell me which one helped: it tells us how strong the self-refresh really is.
- The small copies add about 10 to 40 KB per photo on the device (roughly 5 to 10 MB for your 289 photos). They never leave the device.

**Test:** nothing to do. Just use the tablet as usual. If the bar ever appears, send me a screenshot.

## 2. Tooth pop-up: nothing moves under your finger, no "finished" while planning

**What went wrong (my design fault):** after you tapped a suggestion the pop-up rearranged itself and the **Mark finished** button slid
exactly under your finger, so a second light touch marked the tooth finished. On the tablet the pop-up was also squeezed into a small box.

| Change | What it does now |
|---|---|
| Nothing you tap moves | A tapped suggestion (also "You use most", "Common in…" and "Same as last") stays where it is and shows as chosen; tap it again to take it off. I measured it with real touch taps: the same chip is under the finger before and after |
| No finishing while planning (your choice: "Remove it from planning") | "Mark finished" is gone from both tooth charts. A tooth becomes finished only when its steps are ticked in the Treatment journey. The pop-up shows the state in words only: Not started, Planned, In progress, Finished |
| Teeth you finished by accident | Such a tooth shows a small link at the very bottom of its pop-up: **Marked finished by hand · Undo**. One tap clears it |
| Tablets | Under 1024 px wide the pop-up opens as the roomy sheet from the bottom (as on the phone) instead of the squeezed box (picture 01) |

**Test:** on the tablet open a case → Treatment plan → tap a tooth that has a finding → tap a suggestion, then tap near it again. Open one
of the teeth that were marked finished by mistake and use Undo.

## 3. Notifications: our logo, bigger and clearer

The notification picture is now our mark drawn larger with bolder lines, and the tiny icon in the Android status bar is our mark in white
(before, it would have been a plain white square). Picture 11 shows before and after. The tablet takes this with the app update; the
notifications after that use it.

Honest note: our logo has many fine lines, so at the tiny size a phone uses it can never be razor sharp. If you want, I can draw two or
three simpler "notification marks" for you to choose from.

## 4. "What's new": four new scenes and a list for every improvement

| Change | What it does now |
|---|---|
| The list (your choice: "a short list + scenes for big ones") | The **See what's new** chip on Home now opens a sheet **What's new**: one plain line for every improvement, newest first, grouped by month, unseen lines marked "New", with **Watch** beside the lines that have a scene. It is also always reachable from How it works → What's new |
| Four new scenes | "Tap a tooth. It suggests the treatment." · "See the treatment move forward, tooth by tooth" · "Open a photo: draw on it, zoom into it" · "Never miss your turn on a shared case" (this one only for dentists with Team cases on) |
| From now on | Every change a dentist can notice gets its line in this list in the same piece of work; big features also get a scene. I wrote this into the project rules, so it happens without asking |

The list starts with 14 lines covering everything since the last "What's new": the charts, the progress mouth, the team page, phone
notifications, the photo pen and zoom, How it works in three parts, and today's fixes.

**Test:** Home → See what's new → read the lines → Watch the new scenes. Switch to Arabic and do the same.

## Things I decided myself while building (tell me if you disagree)

- Thumbnails look fine while a device is stuck, so the warning now usually comes from the 5-minute check, not at once. Deleting,
  exporting and backing up are refused at once in any case.
- A single damaged picture (others readable) shows no bar and no refresh; it is only noted. Bringing one lost picture back from Google
  Drive automatically is not built yet: tell me if you want it.
- Permanently deleting a whole case from the trash still works while a device is stuck (it is a confirmed delete with no Undo).
- The warning bar cannot be closed while the device is stuck; inside a case it stands above the Back / Next bar, never on it.
- "You use most", the suggestions and "Same as last" freeze in place for as long as the pop-up shows the same tooth, so nothing reorders
  while you tap.

## Please review

- The Arabic of the warning bar, of the four new scenes and of the 14 "What's new" lines.
- Whether the four scenes say what you want dentists to notice first.

## Waiting for you

- The two-phone notification test (round 8 checklist) with the new logo.
- The e-mail key for the test site (round 7).
- `docs/own-cases-anywhere-plan.md` (five decisions).
- Rounds 2 to 9 are on the test site waiting for your test. Say "merge" when you are happy.
