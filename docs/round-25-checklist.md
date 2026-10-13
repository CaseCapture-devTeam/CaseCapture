# Round 25 checklist

(Each builder adds its own heading. This one is "Sync details".)

## Sync details

What changed, in plain words: the "Sync details" page (Settings, then Sync details) now says **where the time went** in each step of a sync, whether the device paused the page, how the device's own storage is doing, how the app's start went, and whether the instant mirror really works. Nothing on it holds a patient name, an address or a key.

**Test 1 — the tablet (five minutes).** On the Huawei tablet:
1. Open CaseCapture from the installed app icon. Keep the screen on and the app in front for five minutes. Do not touch anything.
2. Open Settings, then Sync details, then press "Copy details".
3. Paste it into a message to me and send it.

What I will look for in it: for every step that took 2 seconds or more it now says `internet … (of it … before the request left), this device's storage … , waiting …, paused by the device …`. That tells us in one look whether the time went to the network, to the tablet's own storage, or to the tablet not running the page at all.

**Test 2 — the instant mirror, on two devices (two minutes).**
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
