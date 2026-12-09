# Small changes by note: stress test and before / after report

Branch `feat/sync-notes` (from `preview/next`). Date of the runs: 2026-10-20. Switch: `syncNotes` in the console (Features), **OFF by default in the code (the real site), switched ON for the test site in its database (2026-10-20)**; one emergency switch per device in Sync details.
What is built: phase 1 (the fast lane: small locked notes on the live line, a fingerprint check after each change, the old whole-case way as the fallback) and phase 2 (catch-up files in the dentist's own Google Drive for a device that was off).
Not built (by design): phase 3 (writing the big case file to Drive less often) and phase 4 (retiring the whole-case copy).

---

## 1. The verdict in plain words

- **It converges.** Three devices, 255,000 random edits in 17 heavy runs, with lost, repeated and late messages, clocks 10 minutes wrong, a device off for a whole day, removals of every kind, undo, an 80 KB case, two devices changing the same point in the same millisecond, the app closed in the middle of a save, the whole case in the trash and deleted for good: **17 of 17 runs ended with the three devices holding the same case, equal to what an independent program says it must be.** No tick was lost (3,280 explicit checks), nothing removed came back (37,791 checks), and the fingerprint check never complained (216,584 comparisons, 0 differences).
- **It is lighter and faster where it matters:** 6 to 10 times fewer characters on the live line per tick; the second device no longer downloads the whole case from Google Drive after each change; about 2.6 times less work on the receiving device; a device that was off for an hour catches up with 3 times fewer bytes.
- **It does not make Google Drive traffic of the sending device smaller yet.** The sender still uploads the whole case file after each change (phase 3 would change that) and now also writes a small catch-up file now and then. Over both devices, Google Drive bytes per tick fall by about 43 percent; the number of requests stays about the same.
- **Everything old still works unchanged when the switch is off.** With it on, a save that notes cannot carry (the trash, charges, sharing, the patient link ...) still travels the whole-case way, and a fingerprint that does not match falls back to it.

## 2. Before and after, for a dentist

The same scripted sessions (60 ticks, typed words and new steps, one dentist, two devices, a made-up internet with no delay) were run through the OLD way and the NOTES way, with the real code on both sides (real locking with the account key, real Drive engine and Google code against a request-level imitation of Google Drive, real local database code on an in-memory database).

| What | Old way | With notes | What it means for you |
|---|---|---|---|
| Data on the live line for one tick (normal case, 13 photos) | about 4,900 characters | about 800 characters | **6 times lighter.** Matters on slow connections and for the phone battery. |
| Same, big case (60 photos) | about 7,900 | about 770 | **10 times lighter.** A big case costs the same as a small one. |
| What the second device downloads from Google Drive after a tick (normal case) | 1.1 requests, 14.4 KB | 0.1 requests, 0.03 KB | **Nothing is downloaded again**: the device already has that very version from the notes. |
| Same, big case | 1.1 requests, 30.6 KB | 0.1 requests, 0.03 KB | The saving is bigger for big cases. |
| What the first device sends to Google Drive for a tick | 1.7 requests, 14.7 KB up (+1.5 KB down) | the same, plus 0.9 requests, 0.8 KB up for the catch-up file | **Unchanged for now.** Phase 3 is what would reduce it. |
| All Google Drive traffic of both devices for one tick (normal case) | 2.8 requests, 30.6 KB | 2.75 requests, 17.3 KB | **43 percent fewer bytes**, about the same number of requests. |
| Same, big case | 2.8 requests, 66.7 KB | 2.75 requests, 37.1 KB | 44 percent fewer bytes. |
| Work the receiving device does to take one change (median, 95th percentile) | 27 ms, 45 ms | 10 ms, 17 ms | **About 2.6 times less work.** (On a second run with other programs busy on the same PC: 68 ms against 19 ms: the same ratio, 3 times.) A tablet is several times slower in absolute terms; the ratio should hold. |
| Same, big case | 48 ms, 67 ms | 9 ms, 13 ms | 5 times less. |
| Waiting built into the design before the other device can show a change | save after 0.6 s, then up to 0.4 s gap | 0.15 s gap, no waiting for the save | **About 0.2 s instead of 0.7 to 1.1 s** by design. The real relay time and your internet are the same for both and were **not measured**. |
| A device that was off for an hour catches up (5 cases, 40 changes) | 23 requests, 82 KB | 28 requests, 26 KB | **3 times fewer bytes**, a few more (tiny) requests. Every case ended equal on both devices. |

Reading the table: the biggest honest wins are the live line (6 to 10 times lighter), the second device's Google Drive download (gone) and the catch-up (3 times fewer bytes). The sender's own upload is not smaller yet.

## 3. The stress test

File: `apps/web/src/features/drive/syncNotes.stress.test.ts` (rig in `apps/web/src/features/syncnotes/rig.ts`). Three devices of one dentist, the real `NotesDevice` on each (the rules, the clock, the vector, the fingerprint), a simulated live line, a simulated Google Drive with catch-up files, and an **oracle**: a different, much simpler program that takes every note ever made, sorts them by clock and writes them one after the other into a plain copy of the starting case. Every device must end equal to it.

Random edits of every kind a dentist makes: ticks and un-ticks, steps added (also in the middle), removed and moved, a chip's highlight, typed words, findings and their flag, plan rows added, removed and renamed, plan values, reasons, added stages with steps, tooth-chart entries, ceph numbers, tags, photo links, long texts, undo and redo.

Pass means all of: every device holds the same case; equal to the oracle; the newest tick of every step is on every device; every removal that is the newest word on its point is still removed everywhere; no list holds a member twice; every device has applied every note of every other device; the fingerprint check never complained.

### Heavy run: `CC_STRESS=1`, 3 devices x 5,000 edits (15,000 per run)

| Scenario | What goes wrong | Result | Notes made | Messages sent / lost / repeated | Catch-up files read | Closed mid-save |
|---|---|---|---|---|---|---|
| clean | nothing | **PASS** | 23,600 | 14,442 / 0 / 0 | 0 | 0 |
| lost | 15 % of messages never arrive | **PASS** | 23,622 | 14,494 / 4,464 / 0 | 4,174 | 0 |
| repeated | 30 % arrive twice | **PASS** | 23,604 | 14,509 / 0 / 8,677 | 0 | 0 |
| late | up to 30 s late, any order | **PASS** | 23,697 | 14,561 / 0 / 2,878 | 788 | 0 |
| clocks | one clock +10 min, one -10 min | **PASS** | 23,973 | 14,631 / 0 / 0 | 26 | 0 |
| off for a day | one device off a whole day, then catches up from Google Drive | **PASS** | 23,787 | 12,391 / 1,962 / 0 | 4,320 | 0 |
| removals | 3 times the removals | **PASS** | 18,065 | 11,082 / 2,207 / 0 | 2,183 | 0 |
| big case | 80 KB case | **PASS** | 23,501 | 14,470 / 2,906 / 2,628 | 2,834 | 0 |
| same moment | two devices, same point, same millisecond (2,994 duels, 293 with exactly equal clocks) | **PASS** | 23,601 | 16,218 / 0 / 0 | 0 | 0 |
| undo and redo | 12 % of actions | **PASS** | 23,810 | 14,578 / 2,991 / 0 | 2,943 | 0 |
| closed mid-save | app closed after the notes were written and before the case was saved, and in the middle of taking a note | **PASS** | 23,737 | 14,534 / 2,881 / 0 | 3,658 | 1,349 |
| trash | whole case to the trash and back; a second case on two devices | **PASS** | 22,509 | 13,817 / 0 / 0 | 0 | 0 |
| deleted for good | one device deletes the case while the others edit | **PASS** (the case is gone everywhere and no late note brought it back) | 11,630 | 7,105 / 2,806 / 0 | 2,524 | 0 |
| joined messages | half the edits go out in the same message | **PASS** | 23,875 | 7,273 / 1,469 / 0 | 5,895 | 0 |
| everything at once, seed 1 | all of the above, Google Drive fails 1 request in 20 | **PASS** | 21,429 | 9,173 / 2,314 / 2,581 | 6,973 | 760 |
| everything at once, seed 2 | same | **PASS** | 21,831 | 8,779 / 2,133 / 2,457 | 7,001 | 735 |
| everything at once, seed 3 | same | **PASS** | 21,800 | 9,205 / 2,311 / 2,606 | 7,149 | 782 |

**Total: 17 runs, 17 passed, 0 failed.** 255,000 edits, 378,071 notes, 211,262 messages (28,444 lost, 21,827 repeated), 50,468 catch-up files read, 3,626 closings of the app mid-work, 3,280 tick checks, 37,791 removal checks, 216,584 fingerprint comparisons with 0 differences. Total run time about 36 minutes on a shared PC (four runs in parallel).
(The "removals" and "deleted for good" runs have almost no surviving ticks to check, by their nature; the other runs carry those checks.)

### Normal run in the test suite (CI): 3 devices x 300 edits

The same 17 runs at 900 edits each: 15,300 edits, 22,786 notes, 12,865 messages, 17 of 17 pass, 0 fingerprint differences, 36 seconds.

### Can the test fail? Yes: a mutation check

To be sure the stress test is not blind, each of these deliberate bugs was put into the code, one at a time, and the stress test run. **9 of 10 were caught** (the 10th is equivalent: the code it removes is a second guard for something the writer already refuses):

| Bug put in | Caught |
|---|---|
| equal clocks not settled by device id | yes |
| newer notes below a rewritten point not put back | yes |
| an older note below a newer one not dropped | yes |
| removed member does not block writes inside it | no (equivalent: the writer cannot write into a missing member anyway) |
| order of lists never written | yes |
| an older note can overwrite a newer one | yes |
| a gap in the notes never noticed | yes |
| the clock does not follow what it saw | yes |
| catch-up reads nothing | yes |
| putting a case right after the app was closed does nothing | yes |
| (later) a joined message keeps the OLDEST note of a point instead of the newest | yes |

Also: with the end-of-run delivery and catch-up switched off the judge reports the devices as different (a test of its own).

### Other tests added

Unit tests for the rules (a small proof over 300 random histories delivered in six orders), the note maker, the device (numbers, gaps, quarantine of clocks a day ahead, fingerprint), catch-up files, the runtime with real local databases and the real locking, the editor hooks (including undo only taking back the dentist's own action), the save stamp, the Sync details screen and its copied text, the Google Drive code for catch-up files, the live-line contract (shared) and the relay (API, including "stores nothing, logs nothing"). **The existing three-device test of the old paths (`merge.devices.test.ts`) now has a fourth mode "quick look from notices, with change notes": all its scenarios (about 40) pass in the new mode, plus six new ones.** That differential test found three real design faults that were fixed (see section 6).

## 4. How to run it again

```
# normal size (part of npm test), about 35 s
npx vitest run src/features/drive/syncNotes.stress.test.ts            (from apps/web)
# heavy: 3 devices x 5,000 edits per scenario, writes the numbers to a file
CC_STRESS=1 CC_STRESS_OUT=heavy.json npx vitest run src/features/drive/syncNotes.stress.test.ts
#   (CC_STRESS_EDITS=1500 sets another size; -t "clean:" runs one scenario)
# the old way against notes
CC_MEASURE=1 CC_MEASURE_OUT=compare.json npx vitest run src/features/drive/syncNotes.compare.measure.test.ts
```

## 5. What this does not prove yet

1. **Real devices and the real internet.** Nothing here ran on a phone, a tablet or over a real connection. The relay time through Cloudflare, Google Drive's real delays (and its search that can show a new file a few seconds late), rate limits and a weak connection are not measured. The "0.2 s" is the delay built into the design, not a measurement. Your Sync details screen now shows "arrived in X s by note" against "by the whole case" so we can read the real numbers (checklist).
2. **A tablet's own slow database.** Work per change was measured on a PC with an in-memory database. The ratio (about 3 times less work) should hold, the absolute times will be bigger.
3. **Several browser tabs.** Only one tab of a browser makes notes (a lock; the tab on screen takes it over). That logic is written and reasoned but there is no test with two real tabs.
4. **Typing while a note arrives.** A note waits (up to 3 s) while the editor has unsaved typing; this uses the editor's "saving" state as the sign. Not tried with real keyboard focus on a phone.
5. **Photos and changes made by services.** Photos, the trash, charges, sharing, the patient link and changes written straight into the database by services (for example the team journal folded into the lead's case) are not notes. They travel the old way, as before; their mix with notes is tested in the three-device test but not in the random stress test (the stress treats trash and delete as stand-ins for the real removal signal).
6. **Older app versions on one of the devices.** They ignore the new messages and keep using the whole-case way; a device with notes on and one with notes off both work (the differential test covers a device that is switched off), but a long period of mixed versions is not simulated. Because the whole-case copy is no longer sent for a covered save, an old-version device gets such a change through Google Drive (seconds) instead of the instant mirror (about a second) while both are on.
7. **A device off longer than 14 days.** Its catch-up files are gone by then and it uses the whole case files as always. Not simulated end to end (the cleaning of old files and the merging of old small files are unit-tested).
8. **Forty or more cases edited in one minute, and very long sessions.** The Drive request budget for the catch-up files (about one small write per 15 s of activity) was measured for a steady session, not for a very large account.
9. **Phase 3.** Until it is built the sender's Google Drive upload per change is the same as today.
10. **The test site's database, deployed relay and console switch** were not touched (nothing was deployed or migrated). The relay code has unit tests only.

## 6. What the differential test found while this was built (all fixed, all covered by tests now)

- A version number of a case means "this copy holds everything of every older version". A device that applies a few notes must therefore only take the sender's version number when its case is now equal to the sender's; otherwise it makes a new version of its own (one past both, a few milliseconds of its own so two devices never put two different files under one number) and uploads it, and the old merge does the rest. Without this a change that arrived the old way could be skipped for good.
- A save that holds something notes cannot carry is stamped by the clock, never with the notes' time.
- The device's own notes counter and clock are stored under a name that is never put into a backup or the Drive library (`drive.notes.meta`; the emergency switch `sync.notes` was added to the device-only list).
- A fingerprint difference makes the receiver a waiting copy (so its next pass merges as for two devices that edited at once) and asks Drive for the case only when nothing of its own was waiting, so two devices do not upload over each other's file at the same moment.

## 7. Numbers of the live-line message, for the record

A tick: one note, about 800 characters on the line (of which 342 are the lock for the account key, which every message pays). Several quick edits are joined into one message and a note that a newer note of the same message replaces (a word typed letter by letter) is left out. A batch too big for one message (more than 120,000 characters) is not sent live: the catch-up file carries it and the whole-case copy is sent as well.

---

## 7. Update after the merge with "diagnosis rows as chosen" (2026-10-20, evening)

When the two new features met, four device scenarios failed with notes on: the tooth chart's row groups and their photo links could lose an entry. Cause: those fields (photo links of findings, finding/problem marks, problem treatments, ortho growth, the two tooth charts) only ever grow or combine, and a note that replaced one of them whole sent "removed" for the other device's entries. Fix: these fields never travel as notes; they always take the whole-case way (which already combines them correctly), and the fingerprint check ignores the tooth charts.

| Check after the fix | Result |
|---|---|
| Device scenarios, all 4 ways of syncing | 192 passed, 0 failed |
| Stress test, normal size | 20 of 20 passed |
| Heavy stress (3 devices × 5,000 edits, 18 scenarios incl. a new "diagnosis rows" one) | 17 of 18 on the first run; the 18th failed only because the TEST's random generator made the same stage id twice (fixed: wider id space); that scenario then passed |
| Heavy totals | 270,000 edits, 346,467 notes, 34,977 edits sent the whole-case way on purpose, 0 fingerprint differences, 2,949 tick checks and 36,982 removal checks all clean |
| Full suites on the merged test branch | web 16,241 passed, server 2,586 passed, shared 849 passed |
