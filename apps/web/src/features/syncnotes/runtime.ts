import { LIVE_NOTES_MAX_BOX_CHARS, liveNotesSchema, type LiveNotes } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { noteChipChanges } from '@/features/cases/chipLog';
import { MIRROR_CONFIRM_GRACE_MS, demoteUnconfirmed, noteMirrorApplied } from '@/features/drive/mirrorBook';
import { lockWith, openWith } from '@/features/live/mirror';
import type { CaseCaptureDB, NoteClockRow, NoteLogRow } from '@/storage/db';
import { applyWrites, materialize, refreshWrites } from './apply';
import { dropStamp, editorAccess, noteStamp, setCoverCheck, setEditorChangeListener, setFlushListener, type EditorAccess } from './bridge';
import { NotesDevice, type ReceiveResult } from './device';
import { excludedChanged } from './diff';
import { SEP, type Batch, type DeviceMeta } from './model';
import { SEGMENT_RETENTION_MS, SEGMENT_WRITE_AFTER_MS, coalesceBatches, expiredSegments, neededSegments, parseBatch, parseSegment, segmentsOf, type SegmentEntry } from './segments';
import { editedOf, setEditedAt } from '@/domain/edited';
import { RecTable, type Rec } from './table';
import { recordArrival, useNotes, type NotesSkip, type NotesState, type NotesStats, type NotesStoreHook } from './store';

/**
 * CHANGE NOTES, the device's runtime (the contract is in packages/shared/src/live.ts, the rules in apply.ts, the pure device in device.ts).
 *
 *  MAKING. Right after the dentist's own action changed the open case (`changed`), the notes of the change are made and taken into the clock table at once (synchronously: the editor never
 *  waits), then written down on the device in ONE transaction with the device's counter (`noteLog`, `noteClocks`, `kv`), and only then sent: so a device that is closed at any moment never sends a
 *  note it cannot remember, and never reuses a number. What goes out is the batch, compressed and LOCKED with the account's key exactly like the instant mirror (`lockWith`); the server only relays it.
 *  The save of the case follows 0.6 s later and uses the same version time (`noteStamp`), so the version Google Drive shows is the one the other devices already hold.
 *
 *  TAKING. A batch from another device (live, or read from a catch-up segment) is applied by the same rules (`NotesDevice.receive`) to the stored copy of the case in one transaction (the copy, the
 *  clock table and the vector together), or to the copy open in the editor (and then to the stored one). The version bookkeeping is the one a mirrored copy gets: the case is stamped as matching Drive at
 *  that version (the sending device puts the same version there), remembered in the mirror book until Drive shows it, and handed back to this device's own upload if Drive never does.
 *
 *  CATCHING UP. Every note is also written into a small immutable SEGMENT file in the dentist's own Google Drive (a few seconds after, or at once when the page is hidden). A device that missed notes
 *  (it was off, its line dropped, a gap showed) reads the segments it lacks. A device off for longer than the retention window uses the whole case files, as it always did.
 *
 *  SAFETY. The whole-case path (the instant mirror and Google Drive) is never switched off by this: a fingerprint that does not match asks Drive for the whole case; a change notes cannot carry (the
 *  trash, charges, sharing, ...) still travels the whole-case way; the mirror's whole-case copy is skipped only for a save whose every change went out as notes.
 *
 *  PRIVACY. The frames hold the locked batch, the anonymous case code, the sending device's random id and two numbers. Segments are in the dentist's own Drive, like the case files. Nothing is logged.
 *  Every function the line or the editor calls is guarded and never throws.
 */

export const META_KEY = 'drive.notes.meta';
export const DEVICE_SWITCH_KEY = 'sync.notes';
/** Notes made within this long of each other go out in one message. */
export const NOTES_GAP_MS = 150;
/** A device sends at most this many notes messages a minute (the server's own cap is higher). */
export const NOTES_SEND_PER_MINUTE = 360;
export const NOTES_SEND_BURST = 40;
/** Notes are looked for in Google Drive at least this often while the app is on screen (a lost message is never noticed otherwise). */
export const NOTES_CATCHUP_EVERY_MS = 5 * 60_000;
/** After a gap showed, the look is made this long afterwards (more messages are probably on their way). */
export const NOTES_GAP_LOOK_MS = 1_500;
/** Catch-up files are read this many at a time. */
export const SEGMENT_READ_PARALLEL = 4;
/** A device that was away from the live line for less than this long does not look in Google Drive when the line comes back (nothing it could have missed that a gap would not show). */
export const LINE_AWAY_LOOK_MS = 20_000;
/** Own segments older than this are merged into fewer files, once there are at least `SEGMENT_MERGE_MIN` of them. */
export const SEGMENT_MERGE_AFTER_MS = 30 * 60_000;
export const SEGMENT_MERGE_MIN = 8;
/** Waits between looks at Google Drive while a gap is still open (the first look is NOTES_GAP_LOOK_MS after the gap showed). */
export const GAP_RETRY_MS = [20_000, 60_000, 5 * 60_000, 15 * 60_000] as const;
/** An open case being typed into waits at most this long for a calm moment before a note is written into it. */
export const NOTES_TYPING_WAIT_MS = 3_000;
/** Notes older than this are forgotten by the clock table; segments older than this are removed. */
export const NOTES_RETENTION_MS = SEGMENT_RETENTION_MS;
/** A made note stays in the log this long after it is saved, sent and in Drive. */
const LOG_KEEP_MS = 24 * 3_600_000;

export interface SegmentPort {
  put(seg: { d: string; first: number; last: number }, json: string): Promise<void>;
  list(): Promise<SegmentEntry[]>;
  get(fileId: string): Promise<unknown | null>;
  remove(fileIds: readonly string[]): Promise<void>;
}

export interface NotesDeps {
  getDb(): CaseCaptureDB;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(id: unknown): void;
  deviceId(): Promise<string | null>;
  lock(keyText: string): Promise<string | null>;
  unlock(box: string): Promise<string | null>;
  hasKey(): Promise<boolean>;
  /** Put a text frame on the open live line; false when there is none. */
  sendFrame(frame: string): boolean;
  /** Are change notes on for this device (the owner's switch, this device's own switch, and this tab is the one that makes notes)? */
  enabled(): boolean;
  /** When they are not: why (for the Sync details screen). */
  disabledWhy?(): NotesState;
  /** The open case (the editor registers it with the bridge). */
  editor?(): EditorAccess | null;
  /** Is the dentist typing right now (the editor holds a change that is not saved yet)? */
  typing?(): boolean;
  /** Ask Google Drive for the whole case (the targeted look). */
  askDrive(cases: { code: string; at: number }[]): void;
  /** Google Drive's side of catch-up segments; null when Drive is not connected here. */
  segments?(): SegmentPort | null;
  /** The made-up sample case is never put on the line. */
  isSample?(c: Pick<CaseRecord, 'sample'>): boolean;
  /** Tell the mirror's key check that a note could not be opened. */
  keyProblem?(): void;
  store?: NotesStoreHook;
}

export interface Notes {
  /** The dentist's own action changed the open case. */
  changed(before: CaseRecord, after: CaseRecord): void;
  /** Were all the changes since the last save carried by notes? (Answers once.) */
  coversSave(caseId: string): boolean;
  /** A message from another device. */
  receive(msg: LiveNotes): Promise<void>;
  /** The live line opened (`serverNotes`: its hello said it relays notes) or closed. */
  setLine(open: boolean, serverNotes: boolean): void;
  /** Look in Google Drive for the notes this device lacks. Resolves when done. */
  catchUp(why: string): Promise<void>;
  /** Write this device's notes that are not yet in Google Drive into segments now. */
  writeSegments(): Promise<void>;
  /** Merge many small old segments of this device into fewer files. Resolves with how many files were merged away. */
  compact(): Promise<number>;
  /** Put cases right that were closed in the middle of a save. */
  recover(): Promise<number>;
  /** Forget everything in memory (sign-out, leadership lost, tests). */
  reset(): void;
  /** The clock table and the counter are read from the device again at the next use (after another tab made notes, or a write failed). */
  forget(): void;
  /** Resolves when nothing is being made, sent, received or written. */
  idle(): Promise<void>;
  /** Tell the screens whether notes work, and why not. */
  refreshState(): void;
  /** A save of the case to this device begins (returns a mark) / has finished (the notes up to the mark are in the saved case). */
  flushStart(caseId: string): number;
  flushed(caseId: string, mark: number): void;
}

const isMeta = (v: unknown): v is DeviceMeta => {
  if (!v || typeof v !== 'object') return false;
  const m = v as Record<string, unknown>;
  const h = m.hlc as Record<string, unknown> | undefined;
  return typeof m.seq === 'number' && !!h && typeof h.l === 'number' && typeof h.c === 'number' && !!m.vv && typeof m.vv === 'object';
};

const clockRow = (code: string, k: string, rec: Rec): NoteClockRow => ({ id: `${code}${SEP}${k}`, c: code, t: [rec.t.l, rec.t.c], d: rec.d, dead: rec.dead ? 1 : 0, p: rec.p, ...(rec.dead ? {} : { v: rec.v }) });

export function createNotes(deps: NotesDeps): Notes {
  const store = deps.store ?? useNotes;
  let dev: NotesDevice | null = null;
  let loading: Promise<NotesDevice | null> | null = null;
  let epoch = 0;
  let lineOpen = false;
  let serverNotes = false;
  let chain: Promise<void> = Promise.resolve();
  const working = new Set<Promise<unknown>>();
  /** Edits made before the device was ready (replayed in order). */
  const early: Array<{ before: CaseRecord; after: CaseRecord; at: number }> = [];
  /** Per case: were all the changes since the last save carried by notes? */
  const cover = new Map<string, boolean>();
  const lastStamp = new Map<string, number>();
  const codeOf = new Map<string, string>();
  /** Batches made and not yet written down. */
  let fresh: Batch[] = [];
  /** Batches written down and not yet sent (in order). */
  let outbox: Batch[] = [];
  let sendTimer: unknown = null;
  let segTimer: unknown = null;
  let catchTimer: unknown = null;
  let demoteTimer: unknown = null;
  let tokens = NOTES_SEND_BURST;
  let tokensAt = deps.now();
  let keyAsked = false;
  let gapTries = 0;
  /** Did the case written last have work of its own waiting for upload (see `settle`)? */
  let lastWaiting = false;
  /** When the live line went down (null: it is open, or never was). */
  let lineDownAt: number | null = null;

  const patch = (fn: (s: ReturnType<typeof store.getState>) => Partial<ReturnType<typeof store.getState>>): void => store.setState((s) => fn(s));
  const count = (f: (s: NotesStats) => Partial<NotesStats>): void => patch((s) => ({ stats: { ...s.stats, ...f(s.stats) } }));
  const skip = (why: NotesSkip): void => patch((s) => ({ stats: { ...s.stats, skipped: { ...s.stats.skipped, [why]: s.stats.skipped[why] + 1 } } }));
  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    working.add(run);
    void run.then(
      () => working.delete(run),
      () => working.delete(run),
    );
    return run;
  };

  function takeToken(): boolean {
    const now = deps.now();
    tokens = Math.min(NOTES_SEND_BURST, tokens + (Math.max(0, now - tokensAt) * NOTES_SEND_PER_MINUTE) / 60_000);
    tokensAt = now;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  }

  function refreshState(): void {
    let state: NotesState = 'on';
    if (!deps.enabled()) state = deps.disabledWhy?.() ?? 'off';
    else if (!lineOpen) state = 'lineClosed';
    else if (!serverNotes) state = 'oldServer';
    else if (keyAsked) state = 'noKey';
    patch(() => ({ state, waiting: { drive: waitingDrive, line: outbox.length + fresh.length } }));
  }
  let waitingDrive = 0;

  /* ------------------------------ the device ------------------------------ */

  async function loadDevice(): Promise<NotesDevice | null> {
    const mine = epoch;
    const id = await deps.deviceId();
    if (!id) return null;
    const db = deps.getDb();
    const found = (await db.kv.get(META_KEY))?.value;
    const meta: DeviceMeta = isMeta(found) ? structuredClone(found) : { seq: 0, hlc: { l: 0, c: 0 }, vv: {} };
    // (The counter is written in the same transaction as the notes, so the log is never ahead of it; this is only a guard.)
    const top = (await db.noteLog.orderBy('first').last())?.last ?? 0;
    meta.seq = Math.max(meta.seq, top);
    if (mine !== epoch) return null;
    const d = new NotesDevice(id, () => deps.now(), meta);
    // Notes written down and not yet sent go out when the line is open.
    outbox = (await db.noteLog.filter((r) => r.sent === 0).toArray().catch(() => [] as NoteLogRow[])).map((r) => r.batch).sort((a, b) => a.first - b.first);
    return d;
  }

  function device(): Promise<NotesDevice | null> {
    if (dev) return Promise.resolve(dev);
    loading ??= loadDevice()
      .then((d) => {
        dev = d;
        return d;
      })
      .catch(() => null)
      .finally(() => {
        loading = null;
      });
    return loading;
  }

  /** The clock table of a case, read from the device the first time it is needed. */
  async function ensureTable(d: NotesDevice, code: string): Promise<void> {
    if (d.tables.has(code)) return;
    const rows = await deps.getDb().noteClocks.where('c').equals(code).toArray();
    if (d.tables.has(code)) return;
    const prefix = code.length + 1;
    d.setTable(
      code,
      RecTable.fromRows(rows.map((r) => ({ k: r.id.slice(prefix), rec: { t: { l: r.t[0], c: r.t[1] }, d: r.d, dead: r.dead === 1, p: r.p, ...(r.dead === 1 ? {} : { v: r.v }) } }))),
    );
  }

  /** The changed rows of the clock tables and the counter, to be written inside a transaction. */
  async function writeState(d: NotesDevice, codes: Iterable<string>): Promise<void> {
    const db = deps.getDb();
    const put: NoteClockRow[] = [];
    const del: string[] = [];
    for (const code of codes) {
      const table = d.tables.get(code);
      if (!table) continue;
      const delta = table.takeDelta();
      for (const { k, rec } of delta.put) put.push(clockRow(code, k, rec));
      for (const k of delta.del) del.push(`${code}${SEP}${k}`);
    }
    if (put.length) await db.noteClocks.bulkPut(put);
    if (del.length) await db.noteClocks.bulkDelete(del);
    await db.kv.put({ key: META_KEY, value: structuredClone(d.meta) });
  }

  /** A write failed: what is in memory may be ahead of the device. It is read again, and the case is asked for from Drive. */
  function lostWrite(code?: string, at?: number): void {
    dev = null;
    loading = null;
    count((s) => ({ fallbacks: s.fallbacks + 1 }));
    skip('failed');
    if (code) {
      try {
        deps.askDrive([{ code, at: at ?? 0 }]);
      } catch {
        /* the next look at Drive finds it */
      }
    }
  }

  /* ------------------------------ making notes ------------------------------ */

  function changed(before: CaseRecord, after: CaseRecord): void {
    try {
      if (!deps.enabled()) return;
      if (deps.isSample?.(after) || after.sample) return;
      const code = after.syncId;
      if (!code) return;
      codeOf.set(after.id, code);
      const at = Math.max(deps.now(), (after.updatedAt ?? 0) + 1, (lastStamp.get(after.id) ?? 0) + 1);
      if (!dev) {
        // (Not ready yet: replayed in order the moment it is. The whole-case copy still goes for this save.)
        cover.set(after.id, false);
        early.push({ before, after, at });
        void device().then(() => replayEarly());
        return;
      }
      record(dev, before, after, at);
    } catch {
      cover.set(after.id, false);
    }
  }

  function replayEarly(): void {
    const d = dev;
    if (!d) return;
    for (const e of early.splice(0)) {
      try {
        record(d, e.before, e.after, e.at);
      } catch {
        cover.set(e.after.id, false);
      }
    }
  }

  function record(d: NotesDevice, before: CaseRecord, after: CaseRecord, at: number): void {
    const code = after.syncId!;
    // (A save that holds a change notes cannot carry is stamped by the clock when it is saved, a moment after the tap: the notes' own time stays behind it, never equal to it.)
    const res = d.record(code, before, after, excludedChanged(before, after) ? at - 1 : at);
    if (res.uncovered) {
      // A change notes cannot carry is in this save too: the save is stamped by the clock (newer than the notes), so the whole-case copy is taken as the newer version by the other devices.
      cover.set(after.id, false);
      dropStamp(after.id);
    }
    if (!res.batch) return;
    lastStamp.set(after.id, at);
    if (!res.uncovered && cover.get(after.id) !== false) noteStamp(after.id, at);
    // A batch too big for one message is still carried (by the segment) but the whole-case copy is sent as well.
    cover.set(after.id, cover.get(after.id) !== false && res.batch.n.length <= 600);
    count((s) => ({ made: s.made + res.batch!.n.length }));
    fresh.push(res.batch);
    schedulePersist();
  }

  let persistQueued = false;
  function schedulePersist(): void {
    if (persistQueued) return;
    persistQueued = true;
    void enqueue(async () => {
      persistQueued = false;
      const d = dev;
      if (!d || fresh.length === 0) return;
      const batch = fresh;
      fresh = [];
      const db = deps.getDb();
      try {
        await db.transaction('rw', [db.noteLog, db.noteClocks, db.kv], async () => {
          await db.noteLog.bulkPut(batch.map((b): NoteLogRow => ({ first: b.first, last: b.last, c: b.c, at: b.at, batch: b, sent: 0, inDrive: 0, folded: 0 })));
          await writeState(d, new Set(batch.map((b) => b.c)));
        });
      } catch {
        // The notes could not be written down: they are not sent (the whole-case copy carries the change) and the device is read again.
        for (const b of batch) {
          for (const [caseId, code] of codeOf) if (code === b.c) cover.set(caseId, false);
        }
        lostWrite();
        return;
      }
      outbox.push(...batch);
      waitingDrive += batch.length;
      refreshState();
      scheduleSend();
      scheduleSegments();
    }).catch(() => undefined);
  }

  /* ------------------------------ sending ------------------------------ */

  function scheduleSend(ms = NOTES_GAP_MS): void {
    if (sendTimer !== null || !lineOpen || !serverNotes) return;
    sendTimer = deps.setTimer(() => {
      sendTimer = null;
      void enqueue(flushOutbox).catch(() => undefined);
    }, ms);
  }

  async function flushOutbox(): Promise<void> {
    const d = dev;
    if (!d || !lineOpen || !serverNotes || outbox.length === 0 || !deps.enabled()) return;
    const mine = epoch;
    const frames = coalesceBatches(outbox);
    let done = 0; // batches of the outbox that are out
    for (const frame of frames) {
      const members = outbox.filter((b) => b.c === frame.c && b.first >= frame.first && b.last <= frame.last);
      if (mine !== epoch || !lineOpen) break;
      const box = await lockWith(deps.lock, JSON.stringify(frame));
      if (!box) {
        skip('noKey');
        keyAsked = true;
        refreshState();
        break;
      }
      if (box.length > LIVE_NOTES_MAX_BOX_CHARS) {
        // Too big for one message: the segment (and the whole-case copy) carry it. It counts as out.
        skip('tooBig');
        done += members.length;
        continue;
      }
      const message: LiveNotes = { type: 'notes', box, code: frame.c, from: frame.d, first: frame.first, last: frame.last };
      if (!liveNotesSchema.safeParse(message).success) {
        skip('failed');
        done += members.length;
        continue;
      }
      if (!takeToken()) {
        skip('rateCap');
        scheduleSend(1_000);
        break;
      }
      const text = JSON.stringify(message);
      if (!deps.sendFrame(text)) break;
      count((s) => ({ sent: s.sent + 1, sentChars: s.sentChars + text.length }));
      done += members.length;
    }
    if (done === 0) {
      refreshState();
      return;
    }
    const gone = outbox.splice(0, done);
    try {
      const db = deps.getDb();
      await db.noteLog.bulkUpdate(gone.map((b) => ({ key: b.first, changes: { sent: 1 as const } })));
    } catch {
      /* they are sent again at the next opening of the line (harmless) */
    }
    refreshState();
    if (outbox.length > 0) scheduleSend(NOTES_GAP_MS);
  }

  /* ------------------------------ catch-up segments (Google Drive) ------------------------------ */

  function scheduleSegments(ms = SEGMENT_WRITE_AFTER_MS): void {
    if (segTimer !== null || !deps.segments?.()) return;
    segTimer = deps.setTimer(() => {
      segTimer = null;
      void writeSegments().catch(() => undefined);
    }, ms);
  }

  async function writeSegmentsNow(): Promise<void> {
    const d = dev;
    const port = deps.segments?.() ?? null;
    if (!d || !port || !deps.enabled()) return;
    const db = deps.getDb();
    const rows = await db.noteLog.filter((r) => r.inDrive === 0).toArray();
    const batches = rows.map((r) => r.batch).sort((a, b) => a.first - b.first);
    waitingDrive = batches.length;
    if (batches.length === 0) {
      refreshState();
      return;
    }
    for (const file of segmentsOf(d.id, batches, deps.now())) {
      try {
        await port.put({ d: d.id, first: file.first, last: file.last }, JSON.stringify(file));
      } catch {
        // Drive is not reachable now: tried again later (a segment is never half written, and a repeat makes the same file).
        scheduleSegments(60_000);
        refreshState();
        return;
      }
      count((s) => ({ segmentsWritten: s.segmentsWritten + 1 }));
      const inside = rows.filter((r) => r.first >= file.first && r.last <= file.last);
      await db.noteLog.bulkUpdate(inside.map((r) => ({ key: r.first, changes: { inDrive: 1 as const } }))).catch(() => undefined);
      waitingDrive = Math.max(0, waitingDrive - inside.length);
    }
    refreshState();
    void tidyLater();
  }

  function writeSegments(): Promise<void> {
    return enqueue(writeSegmentsNow);
  }

  /** Own segments older than half an hour, once there are many small ones, are merged into fewer files (rebuilt from the log; the old files are then removed). Returns how many files were merged away. */
  async function compactNow(): Promise<number> {
    const d = dev;
    const port = deps.segments?.() ?? null;
    if (!d || !port || !deps.enabled()) return 0;
    const now = deps.now();
    const db = deps.getDb();
    const mine = (await port.list()).filter((e) => e.d === d.id).sort((a, b) => a.first - b.first);
    if (mine.length < SEGMENT_MERGE_MIN) return 0;
    // "Old" is judged by the time of the notes themselves (this device's log), so it does not depend on what Google Drive says about the files.
    const rows = (await db.noteLog.filter((r) => r.last >= mine[0]!.first && r.first <= mine[mine.length - 1]!.last).toArray()).sort((a, b) => a.first - b.first);
    const run: SegmentEntry[] = [];
    for (const e of mine) {
      const inside = rows.filter((r) => r.first >= e.first && r.last <= e.last);
      const complete = inside.reduce((n, r) => n + (r.last - r.first + 1), 0) === e.last - e.first + 1;
      if (!complete || inside.some((r) => now - r.at < SEGMENT_MERGE_AFTER_MS)) break; // only the oldest files, and only those the log holds whole
      run.push(e);
      if (run.length >= 24) break;
    }
    if (run.length < SEGMENT_MERGE_MIN) return 0;
    const first = run[0]!.first;
    const last = run[run.length - 1]!.last;
    const batches = rows.filter((r) => r.first >= first && r.last <= last).map((r) => r.batch);
    for (const file of segmentsOf(d.id, batches, now)) await port.put({ d: d.id, first: file.first, last: file.last }, JSON.stringify(file));
    await port.remove(run.filter((e) => !(e.first === first && e.last === last)).map((e) => e.fileId));
    return run.length;
  }

  let tidied = 0;
  async function tidyLater(): Promise<void> {
    const now = deps.now();
    if (now - tidied < 3_600_000) return;
    tidied = now;
    const d = dev;
    const port = deps.segments?.() ?? null;
    try {
      if (d && port) {
        const old = expiredSegments(await port.list(), d.id, now);
        if (old.length) await port.remove(old.map((e) => e.fileId));
        await compactNow();
      }
      // The log: notes that are saved, sent and in Drive for a day (or any note older than the window) are forgotten; so are clock records older than the window.
      const db = deps.getDb();
      await db.noteLog.filter((r) => (r.folded === 1 && r.sent === 1 && r.inDrive === 1 && now - r.at > LOG_KEEP_MS) || now - r.at > NOTES_RETENTION_MS).delete();
      const cutoff = now - NOTES_RETENTION_MS;
      await db.noteClocks.filter((r) => r.t[0] < cutoff).delete();
      if (d) for (const table of d.tables.values()) table.prune(cutoff);
    } catch {
      /* tidied at the next chance */
    }
  }

  async function catchUpNow(why: string): Promise<void> {
    const d = await device();
    const port = deps.segments?.() ?? null;
    if (!d || !port || !deps.enabled()) return;
    void why;
    let entries: SegmentEntry[];
    try {
      entries = await port.list();
    } catch {
      return;
    }
    count((s) => ({ catchUps: s.catchUps + 1 }));
    const need = neededSegments(d.meta.vv, entries, d.id);
    let changes = 0;
    // The files are read a few at a time (a day's notes may be dozens of small files), and applied in order.
    const read: Array<{ e: SegmentEntry; file: ReturnType<typeof parseSegment>; failed: boolean }> = need.map((e) => ({ e, file: null, failed: false }));
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < read.length) {
        const slot = read[next++]!;
        try {
          slot.file = parseSegment(await port.get(slot.e.fileId));
        } catch {
          slot.failed = true;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(SEGMENT_READ_PARALLEL, read.length) }, worker));
    for (const { file, failed } of read) {
      if (failed) break; // read again later
      if (!file) continue;
      count((s) => ({ segmentsRead: s.segmentsRead + 1 }));
      for (const b of file.batches) {
        if (d.covered(b.d, b.first, b.last)) continue;
        count((s) => ({ fromDrive: s.fromDrive + 1 }));
        if ((await handleBatch(b, 'catchup')) === 'applied') changes += b.n.length;
      }
    }
    if (need.length > 0) patch(() => ({ lastCatchUp: { at: deps.now(), changes } }));
    // A gap that is still open (the sending device has not written its segment yet, or Drive was not reachable): looked at again, less and less often.
    if (d.hasHoles()) {
      scheduleCatchUp(GAP_RETRY_MS[Math.min(gapTries, GAP_RETRY_MS.length - 1)]!, 'gap');
      gapTries++;
    } else gapTries = 0;
  }

  function catchUp(why: string): Promise<void> {
    return enqueue(() => catchUpNow(why));
  }

  function scheduleCatchUp(ms: number, why: string): void {
    if (catchTimer !== null) return;
    catchTimer = deps.setTimer(() => {
      catchTimer = null;
      void catchUp(why).catch(() => undefined);
    }, ms);
  }

  /* ------------------------------ taking notes ------------------------------ */

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => void deps.setTimer(resolve, ms));
  }

  /** The dentist is typing into the open case: wait a moment, so a note never replaces a word as it is typed. */
  async function calm(): Promise<void> {
    const waited = { ms: 0 };
    while (deps.typing?.() && waited.ms < NOTES_TYPING_WAIT_MS) {
      await sleep(300);
      waited.ms += 300;
    }
  }

  /**
   * The version bookkeeping after notes were written into a case (see the top of the file). The version number of a case says "this copy holds everything of every older version": so a
   * device may only take the sender's version number when its case is now EQUAL to the sender's (the fingerprint check said so, with the same notes applied on both sides).
   *  - Equal, and nothing waiting here: the case is stamped as that version and as matching Drive (the sending device puts the same version there), and remembered until Drive shows it.
   *  - Anything else (not equal, not comparable because the two devices hold different notes, or work of its own is waiting for upload here, which may hold things notes do not carry): the case holds
   *    something the sender's version does not, so it is a NEW version, one past both, and it is waiting for upload: the old way (a case file from Drive meeting a case with its own work) merges the
   *    rest, exactly as it does for two devices that edited at once. Two different case files never carry the same version number.
   */
  function settle(before: Pick<CaseRecord, 'updatedAt' | 'driveSyncedAt' | 'editedAt' | 'autoAt'>, after: Record<string, unknown>, batch: Batch, res: ReceiveResult): { stamped: boolean } {
    const waiting = before.updatedAt > (before.driveSyncedAt ?? 0);
    lastWaiting = waiting;
    const newest = Math.max(before.updatedAt, batch.at);
    // (The notes are the other dentist-device's real edits: the case was last edited when they were made, or later if this device's copy was.)
    const lastEdit = Math.max(editedOf(before), batch.at);
    try {
      if (res.check === 'ok' && !waiting) {
        after.updatedAt = newest;
        after.driveSyncedAt = newest;
        return { stamped: true };
      }
      after.updatedAt = bumped(newest);
      return { stamped: false };
    } finally {
      setEditedAt(after as unknown as CaseRecord, lastEdit);
    }
  }

  /**
   * A version that is NEW (merged here): one past both copies and not behind this device's clock (like the case files the old way merges), plus a few milliseconds that are this device's own (from its id),
   * so that two devices that merge the same thing at the same moment never end with two different case files under the same version number.
   */
  function bumped(newest: number): number {
    const id = dev?.id ?? '';
    let spread = 0;
    for (let i = 0; i < id.length; i++) spread = (spread + id.charCodeAt(i) * (i + 1)) % 61;
    return Math.max(newest + 1, deps.now()) + spread;
  }

  function scheduleDemote(): void {
    if (demoteTimer !== null) deps.clearTimer(demoteTimer);
    demoteTimer = deps.setTimer(() => {
      demoteTimer = null;
      void demoteUnconfirmed(deps.getDb(), deps.now()).catch(() => undefined);
    }, MIRROR_CONFIRM_GRACE_MS + 5_000);
  }

  type Outcome = 'applied' | 'duplicate' | 'unknownCase' | 'quarantined' | 'failed';

  /** One batch from another device (live or from a segment). Never throws. */
  async function handleBatch(b: Batch, via: 'live' | 'catchup'): Promise<Outcome> {
    try {
      const d = await device();
      if (!d || !deps.enabled()) return 'failed';
      if (b.d === d.id) return 'duplicate';
      if (d.covered(b.d, b.first, b.last)) {
        count((s) => ({ duplicates: s.duplicates + 1 }));
        return 'duplicate';
      }
      await ensureTable(d, b.c);
      const db = deps.getDb();
      for (let attempt = 0; attempt < 3; attempt++) {
        const row0 = await db.cases.where('syncId').equals(b.c).first();
        const access = deps.editor?.() ?? editorAccess();
        if (row0 && access?.openId() === row0.id) {
          await calm();
          const r = await applyOpen(d, b, row0.id, access);
          if (r) return finish(d, b, r.res, via, r.code);
          continue;
        }
        const r = await applyClosed(d, b, row0?.id ?? null);
        if (r === 'open') continue; // opened meanwhile: again, the open way
        return finish(d, b, r.res, via, row0?.syncId ?? b.c);
      }
      return 'failed';
    } catch {
      lostWrite(b.c, b.at);
      return 'failed';
    }
  }

  /** Counters, the fingerprint check and the arrival time after a batch was taken. */
  async function finish(d: NotesDevice, b: Batch, res: ReceiveResult, via: 'live' | 'catchup', code: string): Promise<Outcome> {
    if (res.gap) {
      count((s) => ({ gaps: s.gaps + 1 }));
      scheduleCatchUp(NOTES_GAP_LOOK_MS, 'gap');
    }
    switch (res.status) {
      case 'duplicate':
        count((s) => ({ duplicates: s.duplicates + 1 }));
        return 'duplicate';
      case 'unknownCase':
        count((s) => ({ unknownCase: s.unknownCase + 1 }));
        return 'unknownCase';
      case 'quarantined':
        skip('quarantined');
        return 'quarantined';
      case 'applied': {
        count((s) => ({ applied: s.applied + 1 }));
        if (res.check === 'ok') count((s) => ({ checked: s.checked + 1 }));
        else if (res.check === 'unchecked') count((s) => ({ unchecked: s.unchecked + 1 }));
        else {
          // The two cases should be equal and are not: the whole case is asked for (the old way settles it), and the dentist sees the count.
          count((s) => ({ checked: s.checked + 1, mismatches: s.mismatches + 1, fallbacks: s.fallbacks + 1 }));
          // The case is now a new version waiting for upload (see `settle`): its own pass looks at Drive first and merges, as for two devices that edited at once. A quick look is asked for only when nothing
          // of its own was waiting (a pass that uploads at the same moment as another device's can overwrite its file).
          if (!lastWaiting) {
            try {
              deps.askDrive([{ code, at: b.at }]);
            } catch {
              /* the next look at Drive finds it */
            }
          }
        }
        const now = deps.now();
        recordArrival({ at: now, afterMs: Math.max(0, now - b.at), how: via === 'live' ? 'note' : 'catchup' }, store);
        void d;
        return 'applied';
      }
    }
  }

  /** The case is not open: the notes go into the stored copy, with the clock table and the vector, in one transaction. 'open' = it was opened meanwhile. */
  async function applyClosed(d: NotesDevice, b: Batch, caseId: string | null): Promise<{ res: ReceiveResult } | 'open'> {
    const db = deps.getDb();
    const access = deps.editor?.() ?? editorAccess();
    let stamped = false;
    const out = await db
      .transaction('rw', [db.cases, db.noteClocks, db.kv, db.tombstones], async () => {
        const row = caseId ? await db.cases.get(caseId) : undefined;
        if (row && access?.openId() === row.id) return 'open' as const;
        if (!row) {
          const res = d.receive(b, undefined);
          await writeState(d, [b.c]);
          return { res };
        }
        const doc = structuredClone(row) as unknown as Record<string, unknown>;
        const res = d.receive(b, doc);
        if (res.status === 'applied') {
          const after = doc as unknown as CaseRecord;
          const chips = noteChipChanges(row, after, res.maxT || deps.now());
          if (chips) after.chipLog = chips;
          else delete after.chipLog;
          stamped = settle(row, doc, b, res).stamped;
          await db.cases.put(after);
          if (stamped) await noteMirrorApplied(db, row.id, after.updatedAt, row.driveSyncedAt ?? null, deps.now());
        }
        await writeState(d, [b.c]);
        return { res };
      })
      .catch((e: unknown) => {
        d.forgetCase(b.c);
        throw e;
      });
    if (out !== 'open' && stamped) scheduleDemote();
    return out;
  }

  /** The case is open in the editor: the notes go into the open copy (and its undo history) first, then the stored copy. */
  async function applyOpen(d: NotesDevice, b: Batch, caseId: string, access: EditorAccess): Promise<{ res: ReceiveResult; code: string } | null> {
    const cur = access.current();
    if (!cur || cur.id !== caseId) return null;
    const doc = structuredClone(cur) as unknown as Record<string, unknown>;
    // (From here to the editor's new copy nothing waits: the dentist's next action starts from the copy that holds the notes.)
    const res = d.receive(b, doc);
    if (res.status === 'applied') {
      const after = doc as unknown as CaseRecord;
      // (The same rule as the stored copy's, see `settle`: the sender's version only when the two cases are equal.)
      after.updatedAt = res.check === 'ok' ? Math.max(cur.updatedAt, b.at) : bumped(Math.max(cur.updatedAt, b.at));
      setEditedAt(after, Math.max(editedOf(cur), b.at));
      const chips = noteChipChanges(cur, after, res.maxT || deps.now());
      if (chips) after.chipLog = chips;
      else delete after.chipLog;
      if (!access.replaceOpen(caseId, after, res.writes)) {
        // The case was closed in the same moment: the stored copy gets the notes the closed way.
        d.forgetCase(b.c);
        dev = null;
        return null;
      }
    }
    const db = deps.getDb();
    let stamped = false;
    try {
      await db.transaction('rw', [db.cases, db.noteClocks, db.kv, db.tombstones], async () => {
        if (res.status === 'applied') {
          const row = await db.cases.get(caseId);
          if (row) {
            const next = structuredClone(row) as unknown as Record<string, unknown>;
            // What the table holds NOW for the points the batch touched: the dentist may have changed one of them again meanwhile.
            applyWrites(next, refreshWrites(d.table(b.c), res.writes));
            const after = next as unknown as CaseRecord;
            const chips = noteChipChanges(row, after, res.maxT || deps.now());
            if (chips) after.chipLog = chips;
            else delete after.chipLog;
            stamped = settle(row, next, b, res).stamped;
            await db.cases.put(after);
            if (stamped) await noteMirrorApplied(db, caseId, after.updatedAt, row.driveSyncedAt ?? null, deps.now());
          }
        }
        await writeState(d, [b.c]);
      });
    } catch (e) {
      d.forgetCase(b.c);
      throw e;
    }
    if (stamped) scheduleDemote();
    return { res, code: b.c };
  }

  /* ------------------------------ messages from the line ------------------------------ */

  async function openFrame(msg: LiveNotes): Promise<Batch | null> {
    let opened: Awaited<ReturnType<typeof openWith>>;
    try {
      opened = await openWith(deps.unlock, deps.hasKey, msg.box);
    } catch {
      skip('unusable');
      return null;
    }
    if ('failed' in opened) {
      skip(opened.failed);
      if (opened.failed === 'cannotOpen') deps.keyProblem?.();
      if (opened.failed === 'noKey') {
        keyAsked = true;
        refreshState();
      }
      return null;
    }
    let batch: Batch | null;
    try {
      batch = parseBatch(JSON.parse(opened.text));
    } catch {
      batch = null;
    }
    // What was opened must be what the plain envelope named.
    if (!batch || batch.d !== msg.from || batch.c !== msg.code || batch.first !== msg.first || batch.last !== msg.last) {
      skip('unusable');
      return null;
    }
    return batch;
  }

  function receive(msg: LiveNotes): Promise<void> {
    try {
      if (!deps.enabled()) return Promise.resolve();
      count((s) => ({ received: s.received + 1 }));
      return enqueue(async () => {
        const d = await device();
        // Cheap first: a range this device has applied already needs no opening at all.
        if (d && msg.from !== d.id && d.covered(msg.from, msg.first, msg.last)) {
          count((s) => ({ duplicates: s.duplicates + 1 }));
          return;
        }
        const batch = await openFrame(msg);
        if (batch) await handleBatch(batch, 'live');
      }).catch(() => undefined);
    } catch {
      return Promise.resolve();
    }
  }

  /* ------------------------------ saved cases, recovery ------------------------------ */

  function flushStart(caseId: string): number {
    void caseId;
    return dev?.meta.seq ?? 0;
  }

  function flushed(caseId: string, mark: number): void {
    const code = codeOf.get(caseId);
    if (!code || mark <= 0) return;
    void enqueue(async () => {
      const db = deps.getDb();
      await db.noteLog.where('c').equals(code).filter((r) => r.folded === 0 && r.last <= mark).modify({ folded: 1 });
    }).catch(() => undefined);
  }

  /** Cases whose notes were written down and whose copy was not saved (the device was closed in between): the notes the copy lacks are written into it again. */
  async function recoverNow(): Promise<number> {
    const d = await device();
    if (!d) return 0;
    const db = deps.getDb();
    const rows = await db.noteLog.filter((r) => r.folded === 0).toArray();
    if (rows.length === 0) return 0;
    const codes = [...new Set(rows.map((r) => r.c))];
    let fixed = 0;
    for (const code of codes) {
      await ensureTable(d, code);
      const access = deps.editor?.() ?? editorAccess();
      const row = await db.cases.where('syncId').equals(code).first();
      if (row && access?.openId() === row.id) continue; // the editor holds it (and saves it)
      if (row) {
        const doc = structuredClone(row) as unknown as Record<string, unknown>;
        if (materialize(d.table(code), doc) > 0) {
          const after = doc as unknown as CaseRecord;
          const own = rows.filter((r) => r.c === code).reduce((m, r) => Math.max(m, r.at), 0);
          const waiting = row.updatedAt > (row.driveSyncedAt ?? 0);
          after.updatedAt = Math.max(row.updatedAt, own);
          if (!waiting && after.updatedAt === row.updatedAt) after.updatedAt = row.updatedAt + 1;
          await db.cases.put(after);
          fixed++;
        }
      }
      await db.noteLog.where('c').equals(code).filter((r) => r.folded === 0).modify({ folded: 1 });
    }
    return fixed;
  }

  /* ------------------------------ the line ------------------------------ */

  function setLine(open: boolean, server: boolean): void {
    const wasOpen = lineOpen;
    lineOpen = open;
    serverNotes = open && server;
    if (!open) {
      if (wasOpen || lineDownAt === null) lineDownAt = deps.now();
      if (sendTimer !== null) deps.clearTimer(sendTimer);
      sendTimer = null;
    } else {
      const away = lineDownAt === null ? Number.POSITIVE_INFINITY : deps.now() - lineDownAt;
      lineDownAt = null;
      keyAsked = false;
      // What was made while the line was down goes out now, and what other devices made meanwhile is looked for.
      const go = (): void => {
        scheduleSend(0);
        if (away > LINE_AWAY_LOOK_MS || dev?.hasHoles()) scheduleCatchUp(500, 'line');
        scheduleSegments(2_000);
      };
      if (dev) go();
      else void device().then((d) => (d ? go() : undefined));
    }
    refreshState();
  }

  function reset(): void {
    epoch++;
    dev = null;
    loading = null;
    early.length = 0;
    cover.clear();
    lastStamp.clear();
    codeOf.clear();
    fresh = [];
    outbox = [];
    waitingDrive = 0;
    persistQueued = false;
    lineOpen = serverNotes = false;
    lineDownAt = null;
    keyAsked = false;
    for (const t of [sendTimer, segTimer, catchTimer, demoteTimer]) if (t !== null) deps.clearTimer(t);
    sendTimer = segTimer = catchTimer = demoteTimer = null;
    tokens = NOTES_SEND_BURST;
    tidied = 0;
    chain = Promise.resolve();
    store.setState({ state: 'off', waiting: { drive: 0, line: 0 } });
  }

  function forget(): void {
    // Notes made but not yet written down are let go (another window now holds the numbering): the whole-case copy carries those changes. What was written down is read again with the device.
    for (const b of fresh) for (const [caseId, code] of codeOf) if (code === b.c) cover.set(caseId, false);
    fresh = [];
    outbox = [];
    dev = null;
    loading = null;
    epoch++;
  }

  return {
    changed,
    coversSave(caseId) {
      const c = cover.get(caseId);
      cover.delete(caseId);
      return c === true && deps.enabled();
    },
    receive,
    setLine,
    catchUp,
    writeSegments,
    compact: () => enqueue(compactNow),
    recover: () => enqueue(recoverNow),
    reset,
    forget,
    refreshState,
    flushStart,
    flushed,
    async idle() {
      for (let i = 0; i < 30; i++) {
        const before = [...working];
        await Promise.all([...before, chain, loading ?? Promise.resolve()]);
        if (working.size === 0 && !persistQueued && fresh.length === 0) return;
      }
    },
  };
}

/** The two bridge hooks the app wires to its runtime. */
export function wireBridge(n: Notes): () => void {
  setEditorChangeListener((before, after) => n.changed(before, after));
  setCoverCheck((caseId) => n.coversSave(caseId));
  setFlushListener({ start: (caseId) => n.flushStart(caseId), done: (caseId, mark) => n.flushed(caseId, mark) });
  return () => {
    setEditorChangeListener(null);
    setCoverCheck(null);
    setFlushListener(null);
  };
}

