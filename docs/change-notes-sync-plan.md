# Change notes: the heart of sync (measure + plan, nothing built)

**Update 2026-10-20: phases 1 (the fast lane) and 2 (catch-up segments in the dentist's own Drive) are BUILT on branch `feat/sync-notes`, behind the switch `syncNotes` (console, Features). Phases 3 and 4 are not built. Results, stress test and what is still unproven: `docs/sync-notes-stress-report.md`; the test on his devices: `docs/sync-notes-checklist.md`.**

Status when this plan was written: PLAN AND MEASUREMENTS ONLY. No product code was changed. Three measurement scripts were added (skipped unless `CC_MEASURE=1`), see the last section.
Written 2026-10-20 from the code on `preview/next` (commit 67c29e2e). Branch: `docs/change-notes-sync-plan`.

---

## Part 1. In plain words (for the owner)

**What you asked for.** "Only the changed point should travel, from the latest device, at once, to the others. Not the whole case."

**What happens today when you tick one step on the tablet.**

1. The tablet saves the whole case on itself (after 0.6 seconds).
2. The tablet sends the **whole case file** (about 14,000 characters for a normal case, 30,000 to 80,000 for a big one) to Google Drive, 1.5 to 4 seconds later.
3. Your other devices hear "case Y changed" and **download the whole file again**, then merge it with their own copy.
4. If the live line is open, the whole case also goes through the live line (locked, so we cannot read it). That is the "instant mirror". It already makes the second device show the tick in about one second. It still sends the whole case every time.

**What I measured (real numbers from this code).**

| Thing | Today | With change notes |
|---|---|---|
| One tick, normal case (ortho sample, 13 photos) | 4,800 characters on the live line, 14,100 bytes to Drive | 650 characters on the live line (**7 times less**), about 150 to 250 bytes to Drive once Drive carries notes (step 2) |
| One tick, big case (60 photos) | 14,400 characters on the live line, 30,000 to 83,000 bytes to Drive | 600 characters (**24 times less**), about 150 to 250 bytes to Drive (step 2) |
| Ten ticks in a row (a busy minute) | 47,400 characters (ten whole cases) | 820 characters (**58 times less**) |
| Typing a word in the chief complaint | the whole case | one note of 80 bytes |
| Choosing a treatment at a tooth (plan line + step + reason + chart) | whole case | 22 notes, 2,700 bytes (700 compressed) |
| Drive requests for one tick | 1 request (7 requests once every 3 minutes, or on "Sync now") | still 1 request, but tiny (steps 2 and 3); in step 3 the big file is written only now and then, so most ticks cost no Drive request at all |

**The honest picture.** The instant mirror already got us close to "real time" when both devices are open and connected (about 1 second). Change notes do **not** make that dramatically faster by themselves; what they change is:

1. **Weight**: 7 to 58 times fewer bytes. This is what makes big cases, slow connections (Egypt addresses, the tablet) and the phone battery behave.
2. **Correctness when two devices edit together**: today the newer whole copy wins and a special merge repairs the rest. With notes, two edits to different points simply both stay (I tested this on the real case shape: 700 random three-device histories with lost, repeated, late messages and clocks an hour wrong all ended identical on every device).
3. **Zero wait is possible**: we can send the note the moment you tap, not 0.6 s later, and put it into the other device's **open** case without the "Update now" bar.
4. **Offline devices catch up cheaply**: "give me the 14 changes since I left" instead of "download every case that changed".
5. **Google Drive stays the safe copy.** The full case file stays in Drive. It is just written less often (a safety copy, "compacted").

**What notes will not fix**: the first sync of a new device (99 requests for a normal case with 13 photos, 287 for 60 photos; the pictures themselves), a tablet whose own database is slow, a network that does not reach our server.

**My recommendation (one line).** Build it in **three steps behind a switch**: (1) a "fast lane" where notes ride on top of everything that exists today and every result is double-checked against the old way (safe, you can feel it), (2) offline catch-up through small note files in Google Drive, (3) only then write the big case file less often. Nothing is replaced until step 1 has proved itself on your own devices.

### Options for you (nothing is decided yet)

| Option | What it means for the business | My view |
|---|---|---|
| **A. Fast lane only** (notes on the live line; the case file in Drive works exactly as now; each result is checked against the old way and falls back to it if different) | Instant, light, very low risk; Drive traffic does not drop yet; if a note is lost, the old way repairs it within seconds to minutes | **Do first.** About one round. |
| **B. Full change notes** (A + notes saved as small files in the dentist's own Google Drive for devices that were off; the big case file written only now and then) | Devices that were off catch up with a few small files; far fewer and lighter Drive requests; the safety copy is a little older (up to about a minute) | **Do second**, only if A felt right on your devices. About two more rounds. |
| **C. Cheaper trick: send only the changed section** (for example only "journey" instead of the whole case) | 3 to 5 times lighter (not 7 to 58); keeps today's merge; does not fix two-devices-at-once | Not worth it: it throws away most of the gain and still needs new code on both sides. |
| **D. Do nothing but shorten the timers** (autosave 0.6 s, mirror gap 0.4 s) | Maybe 0.3 s faster; no weight or correctness gain | No. |
| Server remembers the order of notes (**"cursor of note ids"**) | One simple "am I behind?" question; but our server would then keep a list of when each (anonymous) case of an account changed; the privacy page would need a new sentence | **Not needed.** Devices can count their own notes (see 3.5), so the server stays as blind as today. |

Three questions I will ask later (not now): how long a note file may live (14 or 30 days), whether a device off for more than that must use the old full download (my answer: yes), and one screenshot of "Sync details" from the tablet after one tick (to see how much of its slowness is the tablet itself, which no script on this PC can show).

---

## Part 2. What I measured

All numbers below come from the three scripts in `apps/web/src/features/drive/syncNotes.*.measure.test.ts`, run on this PC (desktop CPU, in-memory test Drive, in-memory test database). The raw output of the last run is summarised here. Anything that depends on a real network or the real tablet is marked **ASSUMED** or **NOT MEASURED**.

### 2.1 Size of a case (what Drive and the mirror carry)

Cases were built with the app's own sample builder (`features/sample/build.ts`), all 15 specialties, English and Arabic = 30 cases, each with its photo details (not the pictures). "File" is the JSON the Drive engine writes (`caseBackupFile`).

| | File (bytes) | Compressed (bytes) | One mirror message on the live line (characters) |
|---|---|---|---|
| Smallest sample (sleep, English) | 7,348 | 2,210 | 3,333 |
| **Median of the 30** | **11,698** | **2,887** | **4,236** |
| Typical (ortho sample, 13 photos) | 15,803 | 3,292 | 4,776 |
| 90th percentile (perio, Arabic) | 21,074 | 4,126 | 5,888 |
| Biggest sample (full rehab, Arabic) | 21,822 | 4,685 | 6,633 |
| **Heavy, built on purpose** (60 photos, a third edited with notes and arrows, 4 extra stages with 8 steps, removal memory at its 300+300 cap, 25 reasons) | **82,755** | 10,502 | **14,389** |

Where the bytes sit in the typical file: widgets (tooth charts and tools) 5,835; photo details 4,945 (about 380 per photo); journey 1,206; steps 824; problem 817; plan 721; reasons 455; the rest under 200 each.
In the heavy case the **removal memory (`chipLog`) alone is 31,905 bytes, 39 % of the file**, and the photo details 27,856. Note-synced cases would not need the removal memory in the file (the notes carry the times), which is itself a saving.

The mirror's real frames were also measured with the real mirror code (real RSA + AES + gzip): typical 4,921 characters, heavy 14,551. My formula (342-character account box + base64 of the locked, compressed text) predicted 4,812 and 14,437, within 0.3 %. Every mirror message pays the **342-character account box** (RSA); it is more than half of the weight of a tick note (see 2.3).

CPU on this PC (a tablet is several times slower; NOT MEASURED there): whole-case merge `mergeCaseFields` 0.7 ms typical, 1.9 ms heavy; building the file 0.16 / 0.72 ms; reading it 0.11 / 0.62 ms; compressing it 0.27 / 1.5 ms; the whole send, lock, relay, open path of the mirror about 35 ms. So **CPU is not the problem; round trips and the tablet's database are.**

### 2.2 What one edit weighs as a field-level note

A prototype note maker (`diffNotes` in the sizes script) turns "case before" and "case after" into one note per changed point (keyed lists for chips, rows, ids; a removal is a note too). The same edits were measured on the typical and the heavy case.

| Edit | Notes | Raw bytes (notes only) | With clock + device + case header | Locked, on the live line (characters) | Whole case today (characters) | Times lighter |
|---|---|---|---|---|---|---|
| Tick one step | 1 | 148 | 237 | 644 | 4,788 | 7.4 |
| Type a 45-character chief complaint | 1 | 82 | 171 | 593 | 4,802 | 8.1 |
| Add a step | 1 | 107 | 196 | 596 | 4,800 | 8.1 |
| Remove a step (and its tick) | 2 | 96 | 207 | 588 | 4,772 | 8.1 |
| Add a photo (details only) | 2 | 475 | 586 | 832 | 4,840 | 5.8 |
| Choose a treatment at a tooth (real chooser: plan line, step, reason, chart) | 22 | 2,178 | 2,729 (690 compressed) | 1,309 | 4,776 | 3.6 |
| Move the case to the trash | 2 | 99 | 210 | 577 | 4,801 | 8.3 |
| **Same edits on the heavy case** (tick / type / add step / remove step / photo / trash) | 1 to 2 | 59 to 495 | 148 to 606 | 573 to 836 | 14,346 to 14,434 | **17 to 25** |
| **Ten ticks in five seconds, one batch** | 10 | n/a | 1,147 | 821 | 47,400 (ten mirrors) | **58** |

Reading: a note is tens of bytes; what dominates the live-line message is the fixed 342-character box and the base64 expansion. Batching (the 400 ms gap already used by the mirror) pays the box once per batch. A later optimisation (one session key announced once instead of one box per message) would take a tick from about 640 to about 330 characters; not needed in step 1.

### 2.3 Drive requests and bytes per pass (real engine, real Google provider, request-level fake Drive, two devices)

| Moment | Requests | Bytes up | Bytes down | Which requests |
|---|---|---|---|---|
| Sender, one tick, steady state (typical) | **1** | 14,099 | 333 | one `PATCH` of the whole case file |
| Sender, one tick, steady state (sample-built 60-photo case) | **1** | 29,601 | 333 | the same |
| Sender, one tick, more than 3 minutes after the last check, or "Sync now" (typical) | **7** | 14,150 | 10,316 | 4 folder checks, the `PATCH`, 2 picture listings |
| Same, 60 photos | 7 | 29,667 | 41,994 | the two picture listings are 21 KB and 19 KB |
| Receiver told "case changed" (targeted look), typical | **1** | 0 | 13,812 | one `GET` of the whole case file |
| Same, 60 photos | 1 | 0 | 29,314 | the same |
| Receiver, ordinary look (nothing named) | 4 | 0 | 14,622 (30,139) | folder check, listing, 2 downloads |
| Sender, first pass of a new session (case + 13 photos goes up) | 99 | 24,904 | 16,036 | 287 requests for 60 photos |
| New device, first restore (13 photos) | 35 | 370 | 22,678 | 82 requests for 60 photos |

So **today one tick is already one Drive request on each side**; the cost is the 14 to 83 KB it carries each way, plus 7 requests every third minute. Notes make the request tiny; they do not make the first sync or the picture traffic smaller.

### 2.4 Time of a pass

Where the time goes for one tick (one request each side). The network delay per request is **ASSUMED** (the fake Drive has none); the device work is real but on this PC with an in-memory database.

| Assumed delay per request | Sender pass | Receiver look |
|---|---|---|
| 0 ms (pure device work) | 13 ms (7 ms in the send step) | 60 ms (restore step 7 to 29 ms) |
| 120 ms | 146 ms | 180 ms |
| 400 ms | 422 ms | 416 ms |
| 900 ms | 924 ms | 975 ms |

Reading: a quiet pass is one round trip plus about 10 to 30 ms. Network round trips decide it. Whether the tablet adds seconds of its own database time (the earlier finding: sync used to read everything) can only be seen in its own "Sync details" (the pass report already splits internet / storage / waiting per step). **NOT MEASURED here.**

### 2.5 How long a change takes to reach the other device today (from the code's constants)

| Path | Steps in time | Total |
|---|---|---|
| Live line open on both (the instant mirror) | autosave 0.6 s (`stores.ts`) + mirror gap at most 0.4 s (`MIRROR_GAP_MS`) + build/lock about 35 ms + relay + open/merge | about **1.0 to 1.3 s** (relay time NOT MEASURED). If the case is open on the receiver and not at a calm moment: the "Update now" bar instead of applying |
| Through Drive, line open (the beat) | 0.6 s + wait for quiet 1.5 s (up to 4 s if still typing, `SEND_QUIET_MS`, `SEND_MAX_WAIT_MS`) + 1 request + beat (up to 2 s gap, `BEAT_GAP_MS`, usually at once) + 1 request to our server + 1 download | about **3 to 7 s** (2.1 s of waits + about 3 round trips of 0.12 to 0.9 s, ASSUMED) |
| No live line | the 20 s pulse; "Faster" setting 1 minute; standard 5 minutes (`EVERY_MS`); a full look 30 minutes (`RESTORE_EVERY_MS`) | **20 s to 5 minutes** |
| **Change notes (target)** | note made at the tap (no autosave wait) + coalesce 100 to 200 ms + lock (about 30 ms) + relay + apply into the open case | about **0.2 to 0.4 s** (ESTIMATE; relay time NOT MEASURED) |

### 2.6 Does the proposed model converge? (the prototype proof)

`syncNotes.convergence.measure.test.ts` runs the proposed rules on the real case shape with random histories: 2 or 3 devices, 40 to 150 edits each (tick, un-tick, add/remove a step with its tick, type, toggle a finding, add/remove a plan row and its values), 15 % of deliveries lost, 20 % delivered twice, delivered in any order, clocks of 0, +1 hour and -30 minutes, then a catch-up that delivers everything, then everything delivered again, compared with an "oracle" that applies all notes one after the other in clock order.

| Histories | Devices x edits | Same on every device | Same after a second delivery (idempotent) | Same as the oracle |
|---|---|---|---|---|
| 300 | 2 x 40 | 300 | 300 | 300 |
| 300 | 3 x 60 | 300 | 300 | 300 |
| 100 | 3 x 150 | 100 | 100 | 100 |

It failed first (84 %, 63 %, 51 % converged), and the three reasons became **design rules** (3.3): never write a whole container as one note; a path must never be mistaken for the start of another path; a whole element that arrives after newer notes for fields inside it must have those notes put back on top. This is the main evidence that the model is sound, and also why a design review of exactly these cases is part of the test plan. **Not covered by the prototype** (listed in 4.1): the order of items in a list, retention of clocks, team cases, photos, the old merge path.

---

## Part 3. The design

### 3.1 The idea in one paragraph

Every dentist action that changes a case is turned into a small list of **notes**. A note says "at this moment, on this device, this one point of this case became this" (or "was removed"). The note is applied on the sending device at once, sent to the other open devices through the live line (locked with the account key, exactly like the mirror), and written into a small note file in the dentist's own Google Drive for devices that are off. A device that receives a note applies it with rules that give the same result in any order, however often it is delivered. The full case file in Drive stays, as the safety copy and the starting point for new or long-off devices.

### 3.2 The note

```
Note {
  id    "<deviceId>:<n>"    the sending device's own counter; this is also the idempotency key
  c     case code           the anonymous syncId already used by the mirror and the removal signal
  t     [ms, counter]       hybrid logical clock (below); the device id breaks ties
  d     deviceId            12-character random id (the one the beat and mirror already use)
  p     path                the one point, as a list of parts: field names and list-member keys
  op    set | del           a value, or its removal
  v     value               only for set
}
```

- **Batch**: notes made by one edit (or within 100 to 200 ms) travel together: `{ c, d, base, n:[...], after }`, with `base` = the sender's note counters before the batch and `after` = after it (see 3.5), so the header (case, device, clock) is paid once.
- **Path units** ("what is one point"): decided by a small table, not by guessing (3.3). Examples: `patient.cc`; `journey.marks[<stage>|<step key>]`; `steps.<slot>[<chip key>]`; `plan[<row id>].values[<value>]`; `widgets.teeth.teeth[<fdi>]`; `photos[<photo id>]`; `trashAct`.
- **Clock**: a hybrid logical clock per device: `ms = max(own wall clock, highest clock seen)`, a counter for the same millisecond. Two properties we need: a device's note is always ordered after everything that device had seen when it made the note (a wrong clock cannot make it jump behind what it saw), and ties are broken by device id, the same on every device.
- **Never** an "increment" or "append text" note. Only "set to" and "remove", so a note applied twice is harmless.

### 3.3 The rules that make devices agree (and how they map to today's merge)

Three kinds of point, each with one rule. The applier keeps, per case, the newest note it has seen for every point it knows (`lastWrite[path] = clock, removed?`).

| Kind of point | Rule | Today's equivalent |
|---|---|---|
| **A single value** (typed text, a setting, one tooth entry, `trashAct`, `heroId`, a mark `{s, at}` as a whole) | The note with the later clock wins; equal clock: higher device id. | "The copy with the newer `updatedAt` wins" (whole case), `mergeTrash` (later trash action wins), step marks (newer `at` wins) |
| **A member of a list that has keys** (a chip: step, finding, problem; a plan value; a plan row; a photo; an id in `beforeIds`) | A member is a point of its own: added with `set`, removed with `del`; the later note for that member wins, so a re-add after a removal brings it back and an old add after a newer removal does not. | the removal memory `chipLog.born / gone` and `mergeChips` (`winnerRemoved`, `loserRemoved`) |
| **A removal that has dependants** (a step with its tick, photo links and teeth; a plan row with its values; an added stage with its steps) | **Remove wins** over notes for points inside it that are older than the removal or that arrive for a member that is not there; the editor also writes the dependants' removals as explicit notes in the same batch, and the applier prunes anything left over (as `pruneToLive` does today). A new `set` of the whole member (a re-add) with a later clock brings it back and puts back any newer notes for its inside. | "a stage that goes takes its steps, ticks, un-tick memories, step photos, step teeth" in `mergeFields.ts` |

Design rules found by the prototype (each one was a real failure):

1. **A new plain object is never one note.** `journey.cleared` appearing for the first time is written field by field. Written as one note it would wipe a field another device added at the same moment. (Members of keyed lists and tooth/mark entries are written whole on purpose.)
2. **Points are compared as lists of parts, never as joined text**, otherwise `extraction: 1` is taken for the start of `extraction: 14`.
3. **A whole member that arrives after newer notes for points inside it** (the plan row is created on one device, its second value removed on another, the removal arrives first) must have those newer notes re-applied on top.
4. **A note for a point inside a removed member is dropped** (remove wins), whichever arrives first.

Fields with their own "never lose" rule (`team`, `teamCharge`, `charge`, `patientPageCharge`, `videoCharge`, `videoCleanCharge`, `videoStudio`, `revivedAt`, `exportedAt`, `sharedAt`, `countedAt`, `syncId`, `patientPage`): their notes are applied **through the existing `merge*` functions** (`mergeTeam`, `newerCharge`, `mergePatientPage` ...), not by newest-wins. This is a registry: path prefix -> `lww | keyedSet | custom(mergeFn) | atomic`. A path the registry does not know is not guessed: the receiver keeps the note unapplied and asks Drive for the full file (the old path).

**Both-devices-changed.** Today `decideRemoteCase` returns `restore_conflict` / `keep_local_conflict`, the newer copy wins and `mergeCaseFields` adds the rest, saving the loser as a version. With notes two edits to different points commute, so they just both apply. When a note overwrites a value this device itself wrote after the note's `base` (a real clash on one point), the overwritten value is saved as a version in `snapshots`, exactly as the conflict path does today, so nothing is lost.

**The removal memory (`chipLog`) keeps being written.** The applier runs `noteChipChanges(before, after, t.ms)` for every applied note, so a note-synced device still hands an honest removal memory to an old device or to the full-file path. Rule: *notes never skip the chipLog.*

**Removals of whole cases.**
- Trash and restore: `trashAct {at, on}` is a single value; `deletedAt` is derived (as `mergeTrash` does). Unchanged semantics, much faster delivery (the removal signal already does this and stays as is).
- Delete for good: the existing tombstone (a row in `tombstones`, `deleted` file in Drive) stays the authority. A note for a case that has a tombstone is dropped, unless the case was revived from a file later (`caseVsTombstone`, `revivedAt`). Notes of a deleted case are removed from this device's log at once and from Drive note files at the next compaction (at most the retention window; they are in the dentist's own Drive, like the case file was).
- A **late note after a removal**: an element-level `del` newer than the note wins (the note is dropped, kept in the log so the next device gets the same answer); an `add` newer than the `del` brings it back.

**Lists whose order matters** (the order of steps inside a stage, of plan rows, of photos in a category, `beforeIds`): the prototype compared lists by members, not by order. The design needs an order value per member (a fractional position, written together with the member; for photos the existing `order` field already is one). **Open item, to be solved in step 1 before any list is switched on.** Until then the order of a list follows the winner of the old full-file path, which is what happens today.

### 3.4 Where notes are made and applied

- **Made** in the editor store's `update()` / `replace()` / `undo()` / `redo()` (`apps/web/src/app/stores.ts`), the same place that already computes `withChipLog(cur, next)` from the case before and after. A path-diff of `cur` and `next` gives the notes at the tap, before the 0.6 s autosave (this is what removes the wait). Undo and redo are ordinary edits (their notes are new, later than the first).
- **Never made** from a change that only arrived (a restore from Drive, a note, the mirror, a team journal entry): same rule as the mirror's "what a device received is never sent on".
- **Persisted** in a new Dexie table `noteLog` (id, case, clock, path, op, value, `sent`, `inDrive`, `folded`), written in the same transaction as the case row so a crash cannot lose a note or make one up.
- **Applied** by one function `applyNotes(caseId, notes)` that reads the case row, applies the rules above, writes the row (and `chipLog`), and for a case open in the editor patches the editor's in-memory copy in place (this is what removes the "Update now" bar for notes; a point being typed right now is held back and applied when the field loses focus, the typed text wins locally and the older note is logged as a version).
- **Photos**: the picture pipeline is untouched. A note that adds a photo carries its details (`photos[<id>]`, about 400 bytes); the receiver creates a `pending` photo and asks Drive for the thumbnails (the existing `needs_drive` path of the mirror). Edits of a photo's details (category, order, cover, name) are notes; a changed image is still a Drive upload plus a `sig` note.
- **Team cases**: the team journal (`features/team/journal.ts`) already is "each member keeps their own append-only list". It is not replaced. Entries applied from the journal into a lead's own copy are *not* notes (never re-sent), the lead's other devices pull the same journal themselves, and `case.team.journal position` keeps moving forward through `mergeTeam`. The Activity bug from the memory list (`journalsOf` drops entries up to `foldedSeq`) is separate and must be fixed regardless; notes do not depend on it.

### 3.5 Transport, order and catch-up (no server memory)

**Live line (real time).** A new frame `{type:'notes', box, code, from, n:[i,total], id}` next to `mirror`, locked on the sending device with the same account key (the mirror's `lockText` is reused), relayed by `AccountLine.relayMirror`-style code that stores, logs and counts nothing by case. The server says `notes: true` in `hello` (a device sends notes only to a server that said so, as for `mirror`). Rate caps already there (120 a minute, burst 20 per line) are plenty because a batch is one frame. Messages above `LIVE_MIRROR_MAX_FRAME_CHARS` are not a problem (a tick is about 650 characters).

**Order without a server list.** Each device numbers its own notes 1, 2, 3 ... A device remembers, for every other device, the highest number it has applied **without a gap** (a *version vector*, a few numbers per device, kept in `kv`). A batch carries its first and last number. If a batch starts beyond `known + 1` the receiver *knows* it missed notes (a gap), without any server help, and asks for them (below). This replaces the owner's idea of a server-held cursor of note ids: same ability to detect missing notes, nothing about the dentist's activity stored on our side.

**Catch-up for a device that was off (Google Drive, the dentist's own).**
- Each device writes its notes into small **immutable segment files** `CaseCapture/.sync/<deviceId>-<firstN>-<lastN>.ccn` (all cases of that device together; plain JSON in the dentist's own Drive like the case files; no appending, no rewriting, so no races). One segment per at most 15 to 30 seconds of activity, 1 request, a few hundred bytes to a few KB.
- A device coming online lists `.sync/` once (`modifiedTime` newer than its last look; one request for all devices) and downloads only the segments whose last number is beyond what it knows. The `drive-beat` notice gets one more optional field (`notes: {device, upTo}`) so that a device that was only briefly away fetches exactly the right segment.
- **Compaction** (the safety copy): the full case file is still written, with the sender's version vector inside (`syncVv`). It is written when the case is closed, 60 seconds after the last note, every 100 notes, and when the app is hidden. A device that reads a full file whose vector it already covers **skips downloading it** (the big saving on the Drive path). Segments older than the retention window (proposed 14 days) are removed by the device that wrote them (one request each, or fewer with merging per day).
- **A device off longer than the window**, or one that finds a gap it cannot fill, uses the **old full-file path** (`decideRemoteCase`, `mergeCaseFields`, the chipLog). That path is kept for good as the fallback.

**Clock store.** `lastWrite[path]` is derived from the `noteLog` of the last retention window, not stored inside the case file. Argument: a note can only arrive from a device whose offline gap is within the window; every write it can be concurrent with happened after that device last synced, therefore inside the window, therefore its clock is still in the log. A point with no entry in the window can safely be treated as "older than anything". This avoids putting hundreds of clocks into the case file (they would be as big as the file itself).

### 3.6 Failure cases, one by one

| Case | What happens |
|---|---|
| **Two devices offline, both edit the same field** | On reconnect each applies the other's note: later clock wins, same answer on both; the overwritten value is saved as a version on the device whose value lost. Different fields: both stay. |
| **Two devices offline, one removes a step, the other ticks it** | Remove wins (the step and its tick are gone on both); same as today's `winnerRemoved` result. |
| **A late note after a removal** | Dropped if the removal is newer; kept in the log so every device answers the same. A re-add with a newer clock wins. |
| **A late note after the whole case was deleted for good** | Dropped by the tombstone rule (unless the case was revived from a file later). |
| **A clock that is an hour wrong (ahead or behind)** | The hybrid clock never orders a note before what its device had seen. A device far **ahead** makes its concurrent edits win and pushes everyone's clock ahead (later edits then still come after). Notes more than 24 hours ahead of the receiver's own wall clock are *quarantined* (applied to a copy, shown in Sync details as "clock of device X is wrong", not applied to the case) until the dentist confirms. Tested with +1 h and -30 min in the prototype. |
| **A device on an old version** | It ignores the `notes` frame (an old app skips what it cannot read) and keeps using the full file; a new device still reads its full files. The account's device list carries a `caps: ['notes@1']` flag; **note-only shortcuts (3.5 compaction relaxations) are used only when every device that was seen in the last 30 days has the flag.** Until then step 1's *fast lane* mode is the only mode. |
| **A note the receiver cannot place** (unknown path, newer note version) | Kept unapplied, counted, the full file is requested. Never dropped silently. |
| **Duplicate or reordered delivery** | Same result (idempotent by note id and by the "newest wins per point" rule; tested). |
| **Lost frame** (line dropped, rate cap, server restart) | The next batch from that device shows a gap; the receiver fetches the missing segment from Drive. Without a gap it never knows, so the periodic safety check stays: every 5 minutes the line already forces a pulse, and the full-file path catches the rest. |
| **The digest check fails** (receiver's case differs from what the sender says it should be) | The receiver marks the case *suspect*, requests the full file, merges it with the old rules, and records a counter (Issues tab). This is the safety net of step 1. |
| **A device with no account key** | Cannot lock or open live notes (as for the mirror). It uses Drive segments only (slower) and the full file. |
| **Photos not in Drive yet** | The photo note creates a pending photo; the existing targeted look brings the thumbnail. |
| **Rate cap hit** | Notes stay in the outbox (they are in `noteLog`), go out in the next batch or via Drive. Nothing is dropped as long as the outbox lives. |

### 3.7 Migration from today (both engines side by side)

1. **Phase 0 (this document).** Nothing runs.
2. **Phase 1, "fast lane" (option A).** New code: note maker, applier with the rule registry, `noteLog` table (a Dexie upgrade), the `notes` frame and `hello.notes` flag on the API, version vector, digest check. The Drive engine, the mirror and every merge function stay exactly as they are and keep running. For a case where all online devices advertise `notes@1`, the mirror's whole-case message is not sent (the notes replace it); otherwise the mirror works as now. The result of every applied batch is compared with the sender's digest (a 32-bit hash of the canonical case without device fields, computed with the sender's `after` vector); a mismatch falls back to the old path. Switch: per device in `kv` (`sync.notes`, default **off**) AND a console flag per account (default off), so I can turn it on for the owner's account only.
3. **Phase 2, offline catch-up (option B, part 1).** Drive note segments, the segment listing, the beat field, retention and cleanup, the "caught up N changes" line in Sync details.
4. **Phase 3, lazy safety copy (option B, part 2).** The full case file is written on close / 60 s idle / 100 notes / hide instead of at every send; a device skips a full download when its vector covers the file's. Only after Phase 2 has been right for a while on the owner's devices and every device of the account carries the flag.
5. **Phase 4, tidy.** Retire the whole-case mirror message (the full-file path stays for the stale-device fallback).

A **one-time baseline**: when a case first goes into note mode, the device writes the full file with `syncVv` = its current vector and starts counting from 1; devices that read that file adopt the vector. Nothing is converted in bulk; a case enters note mode the first time it is edited on a device with the switch on.

### 3.8 Privacy (CLAUDE.md rule 7)

- Live notes are locked on the sending device with the account key; the account object relays them blind, stores nothing, logs nothing, counts nothing per case: the same sentence as the instant mirror's (`docs/privacy-instant-mirror-paragraph.md`), which needs only a clause "and small changes" added, not a new exception.
- Drive segments hold patient text, in the dentist's own Google Drive, like the case file does today. Nothing readable reaches our server.
- The server learns nothing new except that a `notes` frame was relayed (it already sees every mirror frame). **No** note-id list is kept on our side. If the owner prefers the "server-held cursor of note ids" it would store, per account, when each anonymous case code changed, which is new activity metadata and needs a new sentence on the Privacy page; I advise against it.

### 3.9 Cost

No new server storage, no new tables, no KV or D1 writes. Live-line message count is the same as the mirror's (one frame per batch, fewer in busy minutes thanks to coalescing), the bytes are 7 to 58 times smaller. Google Drive requests per edited minute fall from one per 1.5 to 4 seconds of activity (each carrying 14 to 83 KB) to about 2 to 4 small segment writes in Phase 2, then to a few full-file compactions in Phase 3. I did not price Cloudflare; no change in plan class is expected, to be confirmed on the next bill (the Durable Object is billed on messages and active time, both flat or lower).

---

## Part 4. Risks and test plan

### 4.1 What the prototype proved and did not

Proved (700 random histories): convergence, idempotence, equality with a clock-ordered oracle, under loss, duplication, reordering and +1 h / -30 min clocks, on the real case shape.
Not proved yet (to be covered in step 1): list order; clock retention (the prototype keeps every clock forever); interplay with the old merge path and the chipLog; the team journal; the trash and delete-for-good paths; photos; multi-field "one edit = one batch" atomicity in the open editor; a segment write that fails half way.

### 4.2 Risks

| Risk | Why it matters | How it is handled |
|---|---|---|
| A wrong path-unit table loses data | "What is one point" is the whole design | The table is data with a test per entry; unknown paths fall back to the full file; the digest check catches a mismatch live. |
| Removal clocks forgotten | A removed step coming back is the worst bug (the owner's rule: removal must follow the last action) | Removal notes live in the log for the whole retention window; a device off longer uses the old path; property tests with removal at every step. |
| Silent divergence ("All synced" while different) | The 2026-10-12 fault | Digest check, `suspect` counter in the Issues tab, a "Sync details" line per case (last note applied, vector, suspect count). |
| Open editor surprises (typing, undo) | Remote notes land in a case being edited | A point under the cursor is held back; undo history is per device (an undo makes new notes, never rewrites sent ones); tests with a scripted editor. |
| Tablet / slow IndexedDB | A note write is one more write | `noteLog` is a small table; the case row is written once per batch as today; measured on his tablet before Phase 2. |
| Clock far wrong | Edits that always win | Quarantine at +24 h, clear message in Sync details, hybrid clock for causal order. |
| Mixed versions | Old device on the full file | `caps` flag; the fast lane works beside the old path; compaction relaxations wait for all devices. |
| Drive note files pile up or are deleted by hand | Small files | Retention cleanup; a missing segment falls back to the full file; deleting by hand is safe. |
| Code size | A second engine next to the first | Phases; notes only add; nothing old is removed until Phase 4. |

### 4.3 Tests

1. **Rule tests** (table driven, one per path unit): value, keyed member, remove with dependants, custom `merge*` fields, unknown path.
2. **Differential tests against today**: for every scenario in `drive/merge.devices.test.ts` (it already runs each scenario in three modes: whole look, quick look from notices, and with the mirror) add a **fourth mode "with notes"**; the end state must equal the old modes'. Same for `removal.devices.test.ts` (trash, restore, delete for good, clock one hour ahead). Differences are written down one by one and each is decided (better / worse / same).
3. **Property tests**: promote `syncNotes.convergence.measure.test.ts` to a normal test with a seeded generator (no new dependency; `fast-check` is not installed). Add: offline stretches with later catch-up, a stale device that falls back to the full file, retention truncation, a device that only does the full-file path, batches that are cut in two, trash / restore / delete in the generator, 3 and 4 devices, skews up to +/- 2 h and a +25 h quarantine case. Assertions: all devices equal; equal to the oracle; applying everything twice changes nothing; shuffling the order of delivery changes nothing; the count of notes applied equals the count made.
4. **Device scenario simulations** (using `mirrorRig.ts`' fake line and `FakeDrive`/`HttpDrive`): two devices and three devices; both online; one offline then catching up through segments; both offline editing the same and different fields; an open case on the receiver; a line that drops frames (gap detection); a server restart (hibernation); a failed segment write (retry); the digest check forced to fail (fallback); a device without the account key; an old-version device (ignores `notes`).
5. **Server tests**: `AccountLine` relays a valid `notes` frame to the other sockets only, drops an invalid or oversize one, stores and logs nothing (the same privacy test as the mirror's).
6. **Real devices** (his): phone + tablet + PC, flag on for his account only; checklist in plain words; Sync details shows notes sent / applied / waiting / suspect and the time from tap to arrival.

### 4.4 Staged rollout

1. Code merged with both switches **off** (device and account). Nothing changes for anyone.
2. Switch on for the owner's account in the console, digest check on, whole-case mirror still sent as a second path for a week. He tests with the checklist.
3. Fast lane on for everyone who has the live line, mirror whole-case message retired only when the suspect counter has been zero for two weeks of real use.
4. Phase 2 and 3 repeat the same three stages. The old full-file path is never removed.

---

## Part 5. Effort and order (plain words)

| Step | What he can feel | Size | Needs from him |
|---|---|---|---|
| **1. Fast lane** | A tick, a typed word, a trash action show on the other device in a fraction of a second, even in a big case; an open case updates without "Update now"; Sync details shows notes | About one round of the size of Round 17 (devices in step): note maker and applier, the `notes` frame on the server, the local table, tests in all device scenarios | His two-device test; one "Sync details" screenshot from the tablet |
| **2. Offline catch-up** | A device that was off for a day shows "caught up 14 changes" in a moment instead of downloading every changed case | About one round: small note files in Drive, listing, cleanup, beat field | His test with a device switched off overnight |
| **3. Lazy safety copy** | Less Google Drive traffic and battery; the Drive copy may be up to about a minute behind during heavy editing | About one round; only after 2 has been right for a while | A decision on the "up to a minute" |
| **4. Tidy** | Nothing visible | Small | None |

Order: **1, then pause and let him live with it**, then 2, then 3. First thing inside step 1, before anything is switched on: settle list order (3.3) and the exact path table, with a review of that table against `mergeFields.ts` line by line.

---

## Appendix: how the numbers were made (and their limits)

Scripts (all skipped unless `CC_MEASURE=1`, none part of the product, none run by `npm test`):

| File | What it does | Run |
|---|---|---|
| `apps/web/src/features/drive/syncNotes.sizes.measure.test.ts` | Builds the 30 sample cases + a heavy one; sizes of file / mirror frame / notes; verifies the mirror frame with the real mirror and a real RSA key; CPU of merge and JSON | `CC_MEASURE=1 CC_MEASURE_OUT=out.json npx vitest run src/features/drive/syncNotes.sizes.measure.test.ts` (about 25 s) |
| `apps/web/src/features/drive/syncNotes.passes.measure.test.ts` | Two devices, the real Drive engine and Google provider on the request-level fake Drive; per-request bytes; pass times with an assumed delay | `... syncNotes.passes.measure.test.ts` (about 20 s) |
| `apps/web/src/features/drive/syncNotes.convergence.measure.test.ts` | The convergence proof of the model on random histories | `... syncNotes.convergence.measure.test.ts` (about 2.5 minutes) |

Limits, in plain words: the Drive is a fake (no real latency, no 429s, no search lag beyond what `HttpDrive` imitates), the database is in memory, the PC is faster than a tablet, and the "typical" case is a sample the app made, not one of his real cases. The "heavy" case is built on purpose, not observed. The 342-character box and the 400 ms / 600 ms / 1.5 s / 2 s constants are read from the code. The Cloudflare relay time and the real Drive latency are **not measured** here; to get them, read "Sync details" on his devices after one tick (the pass report splits internet, storage and waiting per step).
