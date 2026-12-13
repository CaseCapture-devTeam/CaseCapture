# Small changes by note: your test on the phone, the tablet and the PC

Branch: `feat/sync-notes`. Switch: **ON** on the test site (Console, Settings, Features, "Change notes"). On the real site it is decided later.

**What changed, in one line.** A tick or a typed word now travels to your other devices as a few small locked notes (not the whole case), appears in the open case without an "Update now" bar,
and every note is also kept in small files in your own Google Drive so a device that was off can catch up. The whole case file in Drive and the instant mirror still exist and still work.

**What you need.** The same account on three devices (phone, tablet, PC), Google Drive connected on each, the test site open on each. One test case with at least five steps (a sample case does NOT
travel between devices: make a normal case or use one you already have).

**How to read "Small changes" (Settings, Data, Sync details, the block called "Small changes (change notes)").**

| Line | What it means |
|---|---|
| Small changes by note | **On** = working on this device. Anything else says why not (switched off by the owner / on this device, no account key, the live line is closed). |
| Since the app opened | `made here` = changes you made on this device. `sent` = messages put on the live line. `received` = messages that came from your other devices. `written here` = changes taken into a case here. |
| Checked against the sender | After a change is taken in, this device compares its case with the sender's. **different must stay 0.** If it is not 0 the app asks Google Drive for the whole case and the number shows here. |
| Whole case asked for again | How many times that happened. Should be 0. |
| Missed messages noticed | A message that did not arrive (for example the phone had no internet) and was noticed at the next one. A small number is normal. |
| Waiting | Changes made on this device that are not yet sent / not yet in Google Drive. They go to 0 by themselves. |
| Caught up from Google Drive | The last time this device read the small files in Google Drive to catch up, and how many changes it brought. |
| How the last changes from your other devices arrived | The most important lines. Each says **"arrived in 0.3 s by note"** or **"by the whole case (instant mirror)"** or **"by the whole case (Google Drive)"**. Compare the times. |
| Not sent or not written | Reasons why something did not go as a note (too big, no key, ...). |

Tip: **Copy details** on that screen copies all of this as text. Send it to me if anything looks wrong.

---

## Test 1. Tick on one, see it on the other (1 minute)

1. Phone and tablet: open the same case (the case page with the steps). Leave both open.
2. Phone: tick one step.
3. **You should see:** on the tablet the same step is ticked within about a second, **without** any "Updated" or "Update now" bar. The case on the tablet stays where you were.
4. Open Sync details on the tablet. **You should see:** "How the last changes ... arrived" has a line like "arrived in 0.4 s by note". On the phone: `made here` and `sent` went up by 1 or 2.
5. Do it three more times, on the tablet this time, and watch the PC (open the same case): each tick shows on the others in about a second.

## Test 2. A typed word

1. Phone: in the case, type a word in the chief complaint (stop typing for a second).
2. **You should see:** the tablet shows the word about a second after you stopped. If you keep typing on the phone, the tablet waits and shows it when you pause.
3. Type on the tablet at the same moment, in a **different** field (for example the patient name): **both** words stay on both devices.

## Test 3. Airplane mode, then back

1. Phone: turn on airplane mode. Tick three steps and type a word.
2. Sync details on the phone: **Waiting** shows a number (for example "4 to send").
3. Turn airplane mode off.
4. **You should see:** within seconds the tablet shows all three ticks and the word; on the phone **Waiting** goes back to 0.
5. If the tablet was in the middle of nothing, it also shows in "Caught up from Google Drive" or in the list of arrivals.

## Test 4. Two devices editing the same case

1. Phone and tablet, same case open.
2. At the same moment: on the phone tick step 1, on the tablet tick step 2.
3. **You should see:** both ticks on both devices, nothing lost.
4. Now both devices change **the same** thing (the same word field, or tick and un-tick the same step) at the same moment.
5. **You should see:** the same final answer on both devices (the later one wins, the same on both). Nothing breaks, no duplicate.
6. Sync details on both: "Checked against the sender ... different" is still 0.

## Test 5. Remove a step on one while the other has the case open

1. Phone and tablet, same case open. Tablet: tick step 3.
2. Phone: remove step 3.
3. **You should see:** step 3 disappears on the tablet and **does not come back**, even though the tablet had ticked it a moment before.
4. Repeat with a whole plan row (phone removes it, tablet adds a value to it): the row is gone on both and stays gone.
5. Phone: put the case in the trash. **You should see:** the case leaves the tablet's list within seconds (that is the older way, unchanged).

## Test 6. One device switched off overnight

1. Tablet: close the app (or switch the tablet off) in the evening.
2. Phone: during the evening make about ten changes in two or three cases (ticks, a few words, a new step).
3. Next morning: open the tablet.
4. **You should see:** within a few seconds the tablet shows every change. Sync details, "Caught up from Google Drive": "about 10 changes, <time>".
5. In Google Drive (web), in the folder CaseCapture there is a folder `.sync` with a few small files `<device>-<from>-<to>.ccn`. They are small (a few kilobytes) and can be deleted by hand without harm (the device then uses the whole case files).

## Test 7. Compare the two ways on your own devices

1. Phone, Sync details, switch off **"Use small changes on this device"** (the emergency switch). Now the phone works the earlier way.
2. Do Test 1 again. **You should see:** on the tablet the arrival line now says "by the whole case (instant mirror)" with its time. Write down both times.
3. Switch it back on.
4. The owner's switch (Console, Settings, Features, "Change notes") turns it off for every device. Leave it on.

## Test 8. Things that must keep working exactly as before

- Add a photo on one device: it reaches the other through Google Drive as before (pictures never travel as notes).
- Make a patient page / share a case / export a PowerPoint: it works as before; the other device gets the change (these use the whole-case path, and the screen still says "Small changes ... On").
- Close the phone app right after a tick (swipe it away within a second): open it again; the tick is still there, and the tablet has it.
- Sign out and in again: nothing is lost.

## If something looks wrong

Take a screenshot of Sync details on both devices (the "Small changes" block) and press **Copy details**. Note: which case, what you did, what you saw, what you expected.
Emergency: switch off "Use small changes on this device", or ask me to switch the owner's switch off. Nothing is lost either way: Google Drive and the instant mirror carry every change as before.
