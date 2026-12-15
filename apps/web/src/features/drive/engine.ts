import type { CaseCaptureDB, PhotoSyncRow } from '@/storage/db';
import { traceOp } from '@/features/diagnostics/criticalOps';
import { readLibraryData } from '@/storage/backup';
import { photoStamp } from '@/storage/merge';
import { forgetSync, forgetSyncOfCases, photosOfCase, prunePhotoSync, setSync, syncRowOf, unchangedSince } from '@/storage/photoSync';
import { unreadableOf } from '@/features/photos/health/probe';
import { deviceKnownStuck, requestHealthCheck, watchHealth } from '@/features/photos/health/signal';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { KV, resetDriveBookkeeping } from './bookkeeping';
import { clockMs, type RequestNote, type RetryNote } from './netLog';
import { createRecorder, outcomeOf, type PassReport, type PassWhy, type RecorderOptions } from './passReport';
import { createPauseWatch } from './diag/pauseWatch';
import { timingsBetween } from './diag/resourceTimings';
import { STORAGE_KINDS, spansBetween, type StorageKind } from './diag/storageTiming';
import { hiddenSoFar, markStart, startMark } from './diag/startup';
import { installDuring } from './diag/swWatch';
import { readUnsent } from './waiting';
import { byTombstoneOrder, noteTombstoneSent, setTombstoneMarker, waitingTombstones } from './tombstoneMarker';
import { isSample } from '@/features/sample/flag';
import { ALIVE_MS, folderLink } from './driveCore';
import { AuthExpired, Cancelled, Offline, PicturesUnreadable, QuotaExceeded, RateLimited, RootGone, ServerError, TimedOut, type BackupProvider, type PutCaseResult, type RemoteCaseEntry } from './provider';
import { RESTORE_EVERY_MS, dropHeldFile, heldFileOf, neutralPlaceholder, runMirrorRestore, runRestore, runTargetedRestore, type MirrorResult, type RestoreDeps, type RestoreLabels, type RestoreOutcome, type TargetItem } from './restore';
import { caseBackupFile, libraryBackupFile, origSizeOfSignature, photoSignature, sha256Hex, type CaseBackupFile } from './serialize';
import { isPermanent, mapLimit } from './pool';
import { caseDisplayOf } from './caseNames';
import { TIDY_CASES_PER_PASS } from './layout';
import { parseCaseBackup } from './serialize';

/**
 * Automatic backup to the provider (Google Drive). No queue: what is waiting is worked out from the data itself.
 *  - a case is waiting while `updatedAt > (driveSyncedAt ?? 0)`;
 *  - a photo while `(updatedAt ?? createdAt) > (driveSyncedAt ?? 0)` or it has no `driveFileId` (a photo whose full image is
 *    not on this device yet, `pending`, is never uploaded: only the real image is);
 *  - a deletion note while it is newer than `drive.lastTombstoneAt`;
 *  - the library file while its hash differs from the one last uploaded.
 * A pass starts with a RESTORE step when one is due (see `restore.ts`; only when `deps.restore` is given): a cheap listing of what is in
 * Drive, compared with the device; whatever is new or newer comes in first, then the upload step runs, in the same pass under the same
 * lock, so the two never fight. A case that was just restored is not waiting (its stamps match Drive), so it is never sent back.
 * Per case the order is: the thumbnails of the new or changed pictures (small), the case file, the notice for the other devices
 * (for this case), then the full images, and last the stamp. A device that reads the case file in between shows the thumbnails
 * and keeps those photos `pending`; their full images come on a later look. The stamp is written only if the case did not change
 * meanwhile, so an edit during an upload simply stays waiting. A crash anywhere leaves the case waiting, and the next pass repeats
 * only what is missing (uploads are idempotent: no duplicates).
 */

type EnginePhase = 'idle' | 'restoring' | 'backing_up' | 'paused_offline' | 'paused_pictures' | 'error_auth' | 'error_full' | 'error';

export interface EngineStatus {
  phase: EnginePhase;
  /** Cases waiting (plus deletion notes and the library file when they are waiting too). */
  pending: number;
  /** Of those, the cases whose TEXT is not in Drive yet (the others wait only for their pictures). */
  pendingText: number;
  /** While backing up cases: how many of how many. */
  progress: { done: number; total: number } | null;
  lastBackupAt: number | null;
  /**
   * A short code (never patient data) of the last problem: 'offline', 'pictures', 'rate_limited', 'server', 'some_cases_failed'…
   * 'timeout' = Google Drive did not answer in time; 'our_server' / 'our_server_timeout' = our own server (the sign-in renewal) could not be reached / did not answer in time.
   */
  lastError: string | null;
  nextRetryAt: number | null;
  /** While cases are being brought in from Drive: how many of how many. */
  restore: { done: number; total: number } | null;
  /** While an older Drive folder is being tidied into the readable layout: how many cases of how many. */
  tidy: { done: number; total: number } | null;
  lastRestoreAt: number | null;
  /** When Drive was last looked at for newer copies in THIS session (a time; null until the first look). Unlike `lastRestoreAt` it is also set when the look ended in a question or a "Not now". */
  lastLookAt: number | null;
  /** An empty device and Drive has this many cases: waiting for the dentist's yes. */
  restoreOffer: number | null;
  /** Cases waiting for the editor to be closed before a newer copy from Drive can come in. */
  restoreHeld: number;
  /** Which cases those are (ids stay on this device: the status is only read by the app's own screens). */
  restoreHeldIds: string[];
  /** Of those, the ones that were changed on BOTH devices (they are never brought in by themselves while open). */
  restoreHeldConflict: string[];
  /** Of those, the ones whose newer copy is only the app's own bookkeeping: brought in as usual, but the dentist is not told (no bar, not counted in `restoreHeld`). */
  restoreHeldQuiet: string[];
  /** Case files of the last restore that could not be read (skipped). */
  restoreUnreadable: number;
  /** The last time a case from another device came in: how long after it was saved on that device it was written here (ms, never negative: the two clocks may differ), and when. */
  lastArrival: { afterMs: number; at: number } | null;
  /** The last send that put something into Drive: how many requests its sending step made, and when. */
  lastSend: { requests: number; at: number } | null;
}

/** What a restore step did (see `RestoreOutcome`), for the toast and the screens. */
export interface RestoreSummary extends Omit<RestoreOutcome, 'remote' | 'newestArrival'> {
  /** The time (set by the device that saved it) of the newest case version written here by this step; null or missing when none. */
  newestArrival?: number | null;
  /** The dentist asked for it (the button, or "Restore them"), as opposed to the automatic check. */
  manual: boolean;
}

interface RestoreHooks {
  /** Is this case open in the editor? (Never replaced under the dentist's hands.) */
  isOpen?: (caseId: string) => boolean;
  /**
   * An open case may still be replaced by the newer copy when this says so: `'newer'` = this device has no changes of its own waiting for it,
   * `'conflict'` = both devices changed it. Asked again at the very moment of writing, so a moment that turned wrong in between holds it back.
   */
  mayReplaceOpen?: (caseId: string, kind: 'newer' | 'conflict') => boolean;
  /**
   * Change notes (features/syncnotes): a version that Drive's notice names and that this device already holds (the notes carried it here) is not downloaded again. Asked at each targeted look; absent or false: every announced case is read, as always.
   */
  skipKnownVersion?: () => boolean;
  /**
   * An open case was just replaced by the newer copy (called right after it was written, before anything else is done): the editor must load it.
   * `quiet`: it came through the instant mirror, which can bring a copy every second: the editor loads it without the "Updated from your other device" notice.
   */
  onOpenReplaced?: (caseId: string, opts?: { quiet?: boolean }) => void;
  /** An open case was removed here because another device deleted it for good or moved it to the trash: the editor must let go of it (without saving) and the dentist is told. */
  onOpenGone?: (caseId: string, why: 'deleted' | 'trashed') => void;
  /** Texts of the versions saved when two devices changed the same case. */
  labels?: () => RestoreLabels;
  placeholder?: () => Blob;
  /** Every restore step that ran. */
  onDone?: (summary: RestoreSummary) => void;
  /** How often the full check repeats while the app stays open (default 30 minutes; a visible tab also looks about every 5 minutes, see `keepFresh`). */
  everyMs?: number;
}

export interface EngineDeps {
  db: CaseCaptureDB;
  provider: BackupProvider;
  /** Renews the sign-in (forcing a new access token). Throws `AuthExpired` when the dentist must connect again. */
  refreshAuth: () => Promise<unknown>;
  now: () => number;
  /** Is the internet there (browser flag and the session's own view)? */
  isOnline: () => boolean;
  onStatus: (s: EngineStatus) => void;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
  /** Photos uploaded at the same time inside one case. */
  photoConcurrency?: number;
  /**
   * Runs `fn` while holding a lock shared by every tab of this dentist (see `passLock.ts`). An automatic pass does not wait: it resolves undefined when
   * another tab holds the lock. A pass the dentist asked for (`wait: true`) waits its turn (a short while, not for ever) instead, so the request is not dropped.
   * `fn` gets a signal that is cancelled when the pass must stop (the page was frozen or hidden for good, or another tab took the lock over); the pass then
   * ends quietly and the lock call resolves undefined too.
   */
  withLock?: <T>(fn: (signal?: AbortSignal) => Promise<T>, opts?: { wait?: boolean }) => Promise<T | undefined>;
  /** Told after every step of every pass with the log of the last 20 passes, newest first (the "Sync details" screen; kept in memory only). */
  onReport?: (reports: PassReport[]) => void;
  /** Told once when a pass has ended, with its final report (the problem reports of features/issues). */
  onPassEnded?: (report: PassReport) => void;
  /** How long the very first pass of this session waits on top of the usual start delay (ms): a random 0 to 20 s after an update, so the devices of one dentist never start in the same second. */
  startStagger?: () => number;
  /** Makes sure the sign-in is valid (renewing it through our server when it is about to expire): the first step of a pass, timed and reported on its own. */
  checkToken?: () => Promise<unknown>;
  /** A clock for timing the steps (milliseconds, monotonic). Default: `performance.now()`. */
  perf?: () => number;
  /**
   * What the report is told besides requests: the browser's timing of requests, the device database's busy spans, service worker installs and the heartbeat that
   * notices a paused page. With the real clock they are the real ones (features/drive/diag); a test with its own `perf` gets none unless it gives them here.
   */
  diag?: Pick<RecorderOptions, 'timings' | 'storage' | 'sw' | 'watch'>;
  /** Listen to the browser (online, tab hidden). Off in tests that drive passes by hand. */
  listen?: boolean;
  /** Bring cases back from the provider (restore) before each upload when due. Without it the engine only backs up. */
  restore?: RestoreHooks;
  /**
   * "Faster" device catch-up: while `enabled()` and `allowed()` hold, look at Drive about every `everyMs` (default one minute) in a
   * quiet pass: the cheap listing, and uploads only when something is waiting. It stays out of the way of a running pass and of a
   * backoff after a problem. When it is off or not allowed, the normal cadence carries on unchanged.
   */
  fast?: FastCheck;
  /**
   * While the tab is visible, the 5-minute tick also looks at Drive (quietly) when the last look is older than `everyMs`. This keeps the sync panel honest
   * without nagging: it never says "All synced" when the last look at Drive is over 10 minutes old, so a visible tab must not let it get that old.
   */
  keepFresh?: { everyMs: number; visible: () => boolean };
  /**
   * Called once after a pass in which something was really SENT to the provider (a case file, a deletion note, the library file): never after a pass
   * that only looked, and never for what came in from the provider. The app uses it to tell the account that this Drive changed (see `beat.ts`).
   * Must not throw or wait: a failure here is ignored.
   */
  onSent?: () => void;
  /**
   * With it, a case file that was sent is announced for that case alone, right after its file is in Drive (before its full-size pictures), as its anonymous
   * code (`CaseRecord.syncId`) and the time of the version sent. `onSent` then fires only for what has no finer notice (deletion notes, a case without a code).
   * Without it, every send is announced by `onSent` after the pass, as before. Must not throw or wait.
   */
  onSentCase?: (n: { code: string; at: number }) => void;
  /** The library file (the dentist's own templates and learned words) was sent. Only used together with `onSentCase`. Must not throw or wait. */
  onSentLibrary?: () => void;
  /** Is the editor in the middle of saving? A pass for an edit then waits a moment (never past `SEND_MAX_WAIT_MS` after the first unsent change). */
  editorBusy?: () => boolean;
}

/** What another device's notice named: the cases it just put into Drive (anonymous codes and the time of the version) and whether the library file changed too. */
export interface LookTargets {
  cases: { code: string; at: number }[];
  library: boolean;
}

export interface FastCheck {
  everyMs?: number;
  /** The dentist's setting. */
  enabled: () => boolean;
  /** Right now is a good moment (tab visible, online, no data saver, no unsaved typing). */
  allowed: () => boolean;
}

export interface DriveEngine {
  start(): void;
  stop(): void;
  /** "Back up now": clears a paused or error state and runs one pass. Resolves when it ends. */
  runNow(): Promise<void>;
  /** Run a pass (once) after `ms`. */
  schedule(ms: number, why?: PassWhy): void;
  status(): EngineStatus;
  /** Re-count what is waiting (cheap), e.g. while offline. */
  refreshPending(): Promise<void>;
  /** Run a pass now if nothing is running; resolves when the running or new pass ends. */
  runPass(why?: PassWhy): Promise<void>;
  /** "Restore from Google Drive": restores everything new (an empty device too, without asking), then backs up. */
  restoreNow(): Promise<void>;
  /** Look at Drive in the next pass even if it was looked at recently (e.g. the editor was closed). Asks first on an empty device. */
  checkRestore(): Promise<void>;
  /** The dentist said "Not now" to restoring an empty device: no more questions this session. */
  declineOffer(): void;
  /** Cases a newer copy is waiting for (they are open in the editor). */
  heldCases(): string[];
  /**
   * The app came back to the front: take the same quiet look at Drive as a "Faster" tick, unless that would be a bad moment (stopped, a dead
   * sign-in, a pass running, a backoff after a problem, offline) or Drive was looked at less than 2 minutes ago. Returns whether a look started.
   */
  lookOnForeground(): boolean;
  /**
   * Look at Drive now, quietly: because another device said its Drive changed, or because a case was just opened. Like `lookOnForeground` without the
   * 2-minute minimum (`ifOlderThanMs`: skip it when Drive was looked at more recently than that), and also while a case waits for readable pictures
   * (that is a problem of SENDING; it must not delay RECEIVING). Never when stopped, not started, the sign-in is dead or Drive is full, offline, or backing
   * off after a problem. While a pass is running the look is not lost: it follows right after. Returns whether a look was started or promised.
   */
  lookNow(opts?: { ifOlderThanMs?: number; why?: PassWhy; /** The notice named these cases: fetch just them (see `targetedStep`). Without it, or when it cannot be answered quickly, Drive is looked at in full. */ targets?: LookTargets }): boolean;
  /**
   * The newer copy of an OPEN case was downloaded earlier and kept (the moment was not calm); the moment is right now: write it from memory instead of looking again.
   * Returns false when nothing is kept for that case (then the caller asks for a look as before), true when a pass was started or promised.
   */
  applyHeld(caseId: string): boolean;
  /**
   * A case file that came through the instant mirror (the live line; no pictures): judged and merged like a case file read from Drive at that time, by the same restore code
   * (`runMirrorRestore`), with the same open-case rules (an open case that is not at a calm moment keeps it as the held copy, and the "Update now" bar shows). `needs_drive`:
   * it lists other pictures than this device has, nothing was written, Drive must bring the case. Resolves `ignored` when the engine is not running.
   */
  applyMirror(file: CaseBackupFile, concurrent?: boolean): Promise<{ result: MirrorResult; savedAt: number | null }>;
  /** A request ended (kind, time, status: never an address): goes into the log of the pass that is running. */
  noteRequest(n: RequestNote): void;
  /** A request is about to be tried again (why and how long): goes to the log of the open pass. */
  noteRetry(n: RetryNote): void;
  /** The log of the last 20 passes, newest first. */
  reports(): PassReport[];
}

/** The old fixed wait after an edit. Still the pause for the follow-ups that are not an edit (a re-send, a tidy-up step, a retry after a problem). */
export const AFTER_ACTIVITY_MS = 5_000;
/** A pass for an edit starts this long after the LAST local change (every further save moves it, so typing in bursts is one pass)... */
export const SEND_QUIET_MS = 1_500;
/** ...but never later than this after the FIRST change that is not sent yet, so a dentist who keeps on editing still gets it sent. */
export const SEND_MAX_WAIT_MS = 4_000;
/** A change made while a pass is running starts the next pass right when that one ends. */
export const SEND_AFTER_PASS_MS = 0;
/** While the editor is in the middle of saving, a pass for an edit looks again this often (until the longest wait above is over). */
export const EDITOR_BUSY_RECHECK_MS = 300;
export const EVERY_MS = 5 * 60 * 1000;
/** The "Faster" setting looks at Drive this often (when allowed). */
export const FAST_EVERY_MS = 60 * 1000;
/** Coming back to the front looks at Drive again only when the last look is at least this old. */
export const FOREGROUND_LOOK_MIN_MS = 2 * 60 * 1000;
const START_DELAY_MS = 1_500;
/** An automatic pass that found another tab holding the lock tries again after this long, at most `BUSY_RETRIES` times in a row; then the normal rhythm carries on. */
export const BUSY_RETRY_MS = 2_000;
export const BUSY_RETRIES = 3;
/** The early send (the first pass of a session) sends the text of at most this many waiting cases before the slow steps. */
export const EARLY_SEND_MAX = 6;
/** A notice naming more cases than this makes a full look (and so does a pile of them from several notices). */
export const MAX_TARGETED_CASES = 5;
/** A pass that was told to stop (see `withLock`) gets this long to notice before the engine moves on. */
const ABANDONED_PASS_GRACE_MS = 3_000;
const BACKOFF_BASE_MS = 5_000;
const BACKOFF_MAX_MS = 15 * 60 * 1000;
/** After a pass that tidied some cases but not all, the next pass follows soon. After a hiccup the tidy-up waits 30 s, 1 min, 2 min… (at most 30 min). */
const TIDY_AGAIN_MS = 10_000;
/** At most this many re-sends of one case's pictures per hour; each follows after at least a few minutes once the first has been tried. */
const MAX_RESENDS_PER_HOUR = 3;
const RESEND_BACKOFF_MS = 5 * 60 * 1000;
/** A case held back because this device cannot open its pictures is tried again at this rhythm (and at once when they open again). */
export const PICTURES_RETRY_MS = 5 * 60 * 1000;
const TIDY_BACKOFF_BASE_MS = 30_000;
const TIDY_BACKOFF_MAX_MS = 30 * 60 * 1000;
/** A look that could do nothing (every case waiting or refused) is repeated on the normal look (every 30 minutes, RESTORE_EVERY_MS), without the progress banner. */
const TIDY_STALL_MS = RESTORE_EVERY_MS;

/**
 * Our own bookkeeping writes are not changes to the data: stamps and ids, and a photo's full image arriving from Drive
 * (`pending` turning off, without a new `updatedAt`: that is not an edit and must not make the case wait for backup).
 */
const isDriveOnly = (mods: Record<string, unknown>) =>
  Object.keys(mods).length > 0 && (Object.keys(mods).every((k) => k.startsWith('drive') || k === 'dirty') || ('pending' in mods && !('updatedAt' in mods)));

export function createDriveEngine(deps: EngineDeps): DriveEngine {
  const { db, provider } = deps;
  const random = deps.random ?? Math.random;
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const concurrency = deps.photoConcurrency ?? 2;

  let started = false;
  let stopped = false;
  let running: Promise<void> | null = null;
  let rerun = false;
  // When the first change that no pass has taken yet was made (null: none), and whether a change was made while a pass was running (that pass may have
  // missed it, so the next one follows as soon as it ends).
  let busyRetries = 0;
  let firstUnsentAt: number | null = null;
  let changedWhileRunning = false;
  let sticky: 'error_auth' | 'error_full' | null = null;
  let failures = 0;
  let rootChecked = false;
  let rootSeen = false;
  // When the CaseCapture folder was last confirmed to be there (null: not yet this session, or a problem was met since). It is trusted for `ALIVE_MS`; a pass the
  // dentist asked for, a tidy-up pass, the first pass of a session and every pass after a problem ask Drive again (and make the provider forget its own answers).
  let rootAliveAt: number | null = null;
  let askAgain = true;
  // The tidy-up of an older Drive folder: whether it still has cases to do, when Drive was last looked at, and when to try again after a hiccup.
  let layoutPending = false;
  let lastTidyAt: number | null = null;
  let tidyPausedUntil = 0;
  let tidyFailures = 0;
  // Restore: when Drive was last looked at (this session), what was asked for, the answers given, and what waits for the editor.
  let lastRestoreCheck: number | null = null;
  let restoreRequested = false;
  let restoreForced = false;
  // The targeted look: cases another device named (code -> the version it announced), whether the library was named, and open cases whose kept copy is to be written.
  const targetCases = new Map<string, number>();
  let targetLibrary = false;
  const heldToApply = new Set<string>();
  let declined = false;
  let held = new Set<string>();
  let heldConflict = new Set<string>();
  let heldQuiet = new Set<string>();
  /** The held-cases part of the status: `restoreHeld` counts only the cases the dentist is to hear about (a copy of only the app's bookkeeping waits quietly). */
  const heldStatus = () => ({ restoreHeld: [...held].filter((id) => !heldQuiet.has(id)).length, restoreHeldIds: [...held], restoreHeldConflict: [...heldConflict], restoreHeldQuiet: [...heldQuiet].filter((id) => held.has(id)) });
  // The quiet look that is running started while a case waits for readable pictures: it must not show "Backing up…" for that same case.
  let lookInBlockedState = false;
  // Something was really sent to the provider in the pass that is running (see `onSent`), and whether any of it has no finer notice than "something changed".
  let sentThisPass = false;
  /** The first picture trouble of this pass that is worth a retry (a case's text had already gone); `work` throws it once every case's text has been sent. */
  let pictureTrouble: unknown = null;
  /** Cases whose TEXT (this version) is in Drive although their pictures are not all there yet: caseId -> the version (`updatedAt`) sent. */
  const textGone = new Map<string, number>();
  let sentGeneric = false;
  let remoteIndex: Map<string, RemoteCaseEntry> | null = null;
  let timer: unknown = null;
  let interval: unknown = null;
  let fastTimer: unknown = null;
  // The next pass is a "Faster" check: it shows nothing unless it finds something to bring in or send.
  let quietNext = false;
  const unsubs: (() => void)[] = [];

  let st: EngineStatus = {
    phase: 'idle',
    pending: 0,
    pendingText: 0,
    progress: null,
    lastBackupAt: null,
    lastError: null,
    nextRetryAt: null,
    restore: null,
    tidy: null,
    lastRestoreAt: null,
    lastLookAt: null,
    restoreOffer: null,
    restoreHeld: 0,
    restoreHeldIds: [],
    restoreHeldConflict: [],
    restoreHeldQuiet: [],
    restoreUnreadable: 0,
    lastArrival: null,
    lastSend: null,
  };
  const emit = (patch: Partial<EngineStatus>) => {
    st = { ...st, ...patch };
    deps.onStatus(st);
  };
  // The log of the last 20 passes (see `passReport.ts`), and why the next pass starts.
  const perfNow = deps.perf ?? clockMs;
  const realClock = !deps.perf;
  const rec = createRecorder({
    perf: perfNow,
    wall: () => Date.now(),
    publish: (r) => deps.onReport?.(r),
    ended: (r) => deps.onPassEnded?.(r),
    // (With the real clock the real timings; a test that brings its own clock gets none unless it brings them too.)
    ...(realClock ? { timings: timingsBetween, storage: spansBetween, sw: installDuring } : {}),
    ...(realClock && typeof window !== 'undefined' ? { watch: createPauseWatch({ perf: perfNow, wall: () => Date.now() }) } : {}),
    ...deps.diag,
  });
  // How late the timer that starts the next pass fired (ms), and whether the first pass of this session has begun.
  let nextLate = 0;
  let firstPassBegun = false;
  /** The next full look may send the waiting text first (the first pass of a session; see `earlySend`). */
  let earlySendDue = false;
  const lateOf = (armedPerf: number, armedWall: number, ms: number): number => Math.max(0, Math.max(perfNow() - armedPerf, Date.now() - armedWall) - ms);
  /** One tiny read of the device database at the start of a pass: how long it took, and what the storage was busy with meanwhile. Not waited for: a stuck database must not hold the pass. */
  async function probeStorage(passId: number): Promise<void> {
    const t0 = perfNow();
    try {
      await db.kv.get('cc.storage.probe');
    } catch {
      /* the answer is the time it took */
    }
    const t1 = perfNow();
    const spans = (deps.diag?.storage ?? (realClock ? spansBetween : undefined))?.(t0, t1) ?? [];
    const kinds = new Set(spans.map((x) => x.kind));
    // (The probe is a read of the small settings table itself: that kind says nothing about what else was busy.)
    const busy = STORAGE_KINDS.filter((k): k is StorageKind => k !== 'settings' && kinds.has(k));
    rec.probe(passId, t1 - t0, busy);
  }
  let nextWhy: PassWhy | null = null;
  // The signal of the pass that holds the lock right now: cancelled when the page is frozen or the lock is taken over (see `withLock`).
  let passSignal: AbortSignal | undefined;
  const check = () => {
    if (stopped) throw new Cancelled('Stopped.');
    if (passSignal?.aborted) throw new Cancelled('This pass was cancelled.');
  };

  /** Cases whose newer copy from Drive could not be written in the last restore step because this device cannot open its pictures. */
  let restoreBlocked = 0;
  /** The one automatic retry after a clean picture check has been used (a case held again waits for the normal rhythm). Reset by a pass that holds nothing. */
  let picturesRetried = false;

  /* ------------------------------ what is waiting ------------------------------ */

  async function waiting() {
    // (The rule for what is waiting lives in `waiting.ts`, so the "Sync details" screen counts exactly what the backup does.)
    const unsent = await readUnsent(db, held);
    const ids = new Set(unsent.caseIds);
    const textCaseIds = unsent.textCaseIds;
    const tombstones = await waitingTombstones(db);
    const library = await libraryState();
    return { caseIds: [...ids], textCaseIds: textCaseIds, tombstones, library };
  }

  async function libraryState() {
    const data = await readLibraryData();
    const hash = await sha256Hex(JSON.stringify(data));
    const uploaded = (await db.kv.get(KV.libraryHash))?.value as string | undefined;
    return { data, hash, changed: hash !== uploaded };
  }

  /**
   * The number the sync card calls "cases not sent yet": the CASES that have something waiting, each once (a changed case, a case whose deletion note waits, a case whose
   * removed picture waits). Never a count of deletion notes (a deleted case with 12 pictures is 13 notes, one case), and not the library file (it is not a case).
   */
  const pendingCases = (w: { caseIds: string[]; tombstones: { caseId: string }[] }): number => new Set([...w.caseIds, ...w.tombstones.map((t) => t.caseId)]).size;

  async function countPending(): Promise<{ pending: number; pendingText: number }> {
    const w = await waiting();
    return { pending: pendingCases(w), pendingText: w.textCaseIds.length };
  }

  async function refreshPending() {
    if (stopped) return;
    try {
      const counts = await countPending();
      if (!stopped) emit(counts);
    } catch {
      /* the database may be closing */
    }
  }

  /* ------------------------------ the work ------------------------------ */

  /** At most this many deletion notes per pass (each costs several requests); the rest follow on the next passes, each pass resuming where the last stopped. */
  const TOMBSTONES_PER_PASS = 25;
  async function pushTombstones(rows: Awaited<ReturnType<typeof waiting>>['tombstones']): Promise<boolean> {
    // A case's pictures go first, then its deletion note: the note is what lets the provider tidy the (by then empty) patient folder away.
    const all = [...rows].sort(byTombstoneOrder);
    const ordered = all.slice(0, TOMBSTONES_PER_PASS);
    for (const [i, t] of ordered.entries()) {
      check();
      if (t.kind === 'case') {
        // Drive already says this case was deleted (we just learned it from there): nothing to tell it.
        const there = remoteIndex?.get(t.refId);
        if (!(there?.deleted && there.updatedAt >= t.at && !t.trashDriveFolder)) {
          await provider.markDeleted(t.caseId, t.at, t.trashDriveFolder ? { trashFolder: true } : undefined);
          sentThisPass = sentGeneric = true;
          // The choice has been carried out: it is not kept (it is never exported, shared or applied a second time).
          if (t.trashDriveFolder) await db.tombstones.update(t.id, { trashDriveFolder: undefined });
        }
      } else {
        await provider.deletePhoto(t.caseId, t.refId);
        sentThisPass = sentGeneric = true;
      }
      // Confirmed: the marker moves on at once (a pass that fails later does not start from the beginning). Notes with the same time are one group.
      // (When the pass stops inside a group of notes with one time, only the cursor moves: the next pass goes on after it.)
      await noteTombstoneSent(db, t, all[i + 1]?.at !== t.at);
    }
    // Not all of them fit in this pass: the caller asks for another one soon.
    return all.length > ordered.length;
  }

  /** A case file is in Drive: the other devices are told about THIS case (its anonymous code and the time of the version), or, when that cannot be said, that something changed. */
  function announceCase(row: Pick<CaseRecord, 'syncId'>, at: number): void {
    if (deps.onSentCase && row.syncId) {
      try {
        deps.onSentCase({ code: row.syncId, at });
      } catch {
        /* telling the account is a courtesy: it never breaks a pass */
      }
      return;
    }
    sentGeneric = true;
  }
  function announceLibrary(): void {
    if (deps.onSentCase && deps.onSentLibrary) {
      try {
        deps.onSentLibrary();
      } catch {
        /* a courtesy */
      }
      return;
    }
    sentGeneric = true;
  }

  /** Re-sends of a case's pictures (a folder was found gone, or pictures were missing) in the last hour: at most a few, as a safety net. */
  const resends = new Map<string, number[]>();
  function allowResend(caseId: string): boolean {
    const now = deps.now();
    const recent = (resends.get(caseId) ?? []).filter((t) => now - t < 60 * 60 * 1000);
    if (recent.length >= MAX_RESENDS_PER_HOUR) {
      resends.set(caseId, recent);
      return false;
    }
    resends.set(caseId, [...recent, now]);
    return true;
  }

  /**
   * Can every picture this case still has to send be read right now? Checked BEFORE anything is uploaded or stamped: a stuck reader makes the upload fail
   * like a lost connection, and the dentist would be told to look at the internet. A device known to be stuck holds the case without reading anything.
   */
  async function picturesBlocked(photos: readonly PhotoRecord[]): Promise<boolean> {
    const toSend = photos.filter((p) => !p.pending && !(p.driveFileId && p.driveSig === photoSignature(p)));
    if (!toSend.length) return false;
    if (deviceKnownStuck() || (await unreadableOf(toSend)).length > 0) {
      requestHealthCheck('drive');
      return true;
    }
    return false;
  }

  /**
   * 'unsent': pictures are still missing in Drive and may not be sent again for now: the case is NOT marked as backed up.
   * 'pictures': a picture to send cannot be read on this device right now: the case TEXT was sent and stamped, the pictures are tried again later.
   * 'photos': the case text was sent; a picture upload failed for a reason worth a retry (kept in `pictureTrouble`, thrown by `work` after the other cases' text has gone).
   */
  async function backUpCase(caseId: string, opts: { textOnly?: boolean } = {}): Promise<'ok' | 'unsent' | 'pictures' | 'photos'> {
    const row = await db.cases.get(caseId);
    // A sample (a made-up case) never goes to Google Drive, whoever asks.
    if (!row || isSample(row)) return 'ok';
    const readAt = row.updatedAt;
    // The case's pictures are read ONCE for this send (with what this device remembers about Drive for each, `photoSync`) and reused by every step below.
    let photos = await photosOfCase(db, caseId);
    const stamps = new Map(photos.map((p) => [p.id, photoStamp(p)]));
    // How the case is named in Drive: the patient's folder, its specialty folder and each picture's file name.
    const display = caseDisplayOf(row, photos);
    // THE CASE TEXT COMES FIRST, whatever the pictures do (links, ticks, plan, steps live in the case file): a picture that cannot be read, or that Drive refuses,
    // only holds back the pictures. It never holds back the text, and the text is never sent again because a picture failed (see "Text stamped" below).
    let blocked = await picturesBlocked(photos);

    // 0. The folders, BEFORE any picture: with two pictures going up at once, neither may make a folder the other is making.
    //    (A patient renamed, or a specialty changed, is put right here too.)
    check();
    const prepared = await provider.prepareCase(caseId, display, { folderId: row.driveFolderId, hadPictures: photos.some((p) => !p.pending && !!p.driveFileId) });
    if (prepared.recreated) {
      // The folder (or the pictures' folder) had been deleted in Drive and was made again: what this device believed was sent is gone, so
      // every picture of the case goes up again (like a new backup folder does for everything).
      await forgetSync(db, photos.map((p) => p.id));
      photos = photos.map((p) => ({ ...p, driveFileId: null, driveSig: null, driveSyncedAt: null }));
      // Every picture goes up again now: they have to be readable too.
      blocked = blocked || (await picturesBlocked(photos));
    }

    // 1. The case file FIRST: the other devices find the case's text now. It lists the pictures; a device that reads it before their thumbnails are in Drive shows a
    //    stand-in and keeps the photo `pending` (the real thumbnail is fetched on a later look, see `restore.ts`): a photo that is listed is never taken for a deleted one.
    const toSend = photos.filter((p) => !p.pending && !(p.driveFileId && p.driveSig === photoSignature(p)));
    const toSendIds = new Set(toSend.map((p) => p.id));
    // The text of this very version already went up in this session (a picture failed after it): it is not sent again for the pictures' sake.
    const textAlreadyUp = textGone.get(caseId) === readAt && !prepared.recreated && !!row.driveFolderId;
    let res: PutCaseResult = { folderId: row.driveFolderId ?? prepared.folderId, fileId: '' };
    if (!textAlreadyUp) {
      check();
      const json = JSON.stringify(caseBackupFile(row, photos, deps.now()));
      // The pictures this device believes an EARLIER pass stored (never one that is about to be sent: a search can lag behind a fresh upload).
      const believed = photos.filter((p) => !p.pending && !!p.driveFileId && !toSendIds.has(p.id)).map((p) => ({ id: p.id, fileId: p.driveFileId ?? null }));
      res = await provider.putCase(caseId, json, { updatedAt: readAt }, { folderId: row.driveFolderId, expectPhotos: believed }, display);
      // The case file is in Drive: another device has something new to read (even if the pictures must still be finished). It is told for THIS case, now.
      sentThisPass = true;
      announceCase(row, readAt);
    }
    const { folderId } = res;
    // The early send (see `earlySend`) stops here: the text is in Drive and the other devices are told; the pictures and the stamp follow in the normal send.
    if (opts.textOnly) return 'ok';
    textGone.set(caseId, readAt);

    // Text stamped: the TEXT of this case is in Drive, so it no longer waits (only if it did not change while we worked). The pictures that still wait keep the case
    // in the list through their own rows (`readUnsent`), as "pictures waiting", never as unsent text.
    const textStampedFrom = row.driveSyncedAt ?? null;
    // (Not written again when it is there already: a write is a change that asks for one more pass.)
    if (textStampedFrom !== readAt || row.driveFolderId !== folderId) {
      await db.cases
        .where('id')
        .equals(caseId)
        .modify((c) => {
          c.driveFolderId = folderId;
          if (c.updatedAt === readAt) c.driveSyncedAt = readAt;
        });
    }
    const unstampText = () =>
      db.cases
        .where('id')
        .equals(caseId)
        .modify((c) => {
          if (c.driveSyncedAt === readAt) c.driveSyncedAt = textStampedFrom;
        });
    if (blocked) return 'pictures';

    try {
      // 2. The SMALL pictures (thumbnails). Never the full image of a photo that is only a placeholder (`pending`).
      await mapLimit(toSend, concurrency, async (p) => {
        check();
        // A stand-in thumbnail (the real one was missing in Drive when restored) is never sent: it would replace the real one.
        if (!p.thumbPlaceholder) await provider.putPhoto(caseId, p.id, 'thumb', p.thumb, p.thumb.type || 'image/jpeg', undefined, { stamp: photoStamp(p) });
      });

      // A newer copy of the case in Drive (another device) that this device has not brought in yet decides what the pictures are: no re-send then.
      const remoteNewer = (remoteIndex?.get(caseId)?.updatedAt ?? 0) > readAt;
      const needsResend = !!res.recreated || (!!res.missing && res.missing.length > 0);
      const resendNow = needsResend && !remoteNewer;
      if (resendNow && allowResend(caseId)) {
        // A folder was found gone or in the bin while writing (everything sent into it is not stored), or some pictures are missing from
        // Drive: those pictures go up again and the case is NOT marked as backed up, so the next pass finishes the job. (The full images of this pass are
        // not sent into folders that were just found gone: they follow with the others.)
        const ids = res.recreated ? photos.map((p) => p.id) : res.missing!;
        await forgetSync(db, ids);
        textGone.delete(caseId);
        await db.cases.where('id').equals(caseId).modify((c) => void (c.driveFolderId = folderId));
        // Soon the first time; after that only gently (a loop of re-sends must never become an upload storm).
        schedule(resends.get(caseId)!.length > 1 ? RESEND_BACKOFF_MS : AFTER_ACTIVITY_MS);
        return 'ok';
      }

      // 3. The full images (and the untouched original of an edited photo).
      await mapLimit(toSend, concurrency, async (p) => {
        check();
        const sig = photoSignature(p);
        const stamp = photoStamp(p);
        const full = await provider.putPhoto(caseId, p.id, 'full', p.blob, p.mime, { fileId: p.driveFileId }, { stamp, ...(display.photoNames?.[p.id] ? { name: display.photoNames[p.id]! } : {}) });
        // An edited photo also keeps its untouched original in Drive, uploaded once (an edit that leaves the original alone does not send it again).
        const sentOrig = origSizeOfSignature(p.driveSig);
        if (p.orig && sentOrig !== p.orig.size) {
          check();
          await provider.putPhoto(caseId, p.id, 'orig', p.orig, p.orig.type || p.mime, undefined, { stamp });
        } else if (!p.orig && sentOrig !== undefined) {
          // The edit was undone: the original is just the picture again, and Drive keeps no second copy of it.
          await provider.deletePhoto(caseId, p.id, ['orig']);
        }
        rec.add({ photosSent: 1 });
        // Only claim the pictures are in Drive if they are still the ones that were sent (a picture changed meanwhile changed its stamp). Only this photo's small `photoSync` row is written, never its picture row.
        const stillTheSame = (await unchangedSince(db, new Map([[p.id, stamp]]))).has(p.id);
        await db.transaction('rw', db.photoSync, async () => {
          const cur = (await db.photoSync.get(p.id)) ?? syncRowOf(p);
          await db.photoSync.put({ ...cur, driveFileId: full.fileId, ...(stillTheSame ? { driveSig: sig } : {}) });
        });
      });
      if (resendNow) {
        // Too many re-sends of this case in the last hour (a loop is the safer thing to stop): it stays WAITING, is not marked as backed up, and
        // is reported as a case that could not be backed up, so the dentist is never told "backed up" while a picture is missing in Drive.
        await unstampText();
        schedule(RESEND_BACKOFF_MS);
        return 'unsent';
      }
    } catch (e) {
      // The text is already in Drive. A picture the device cannot read holds only the pictures (the case waits for readable pictures); anything the connection, the
      // sign-in or the storage quota says ends the pass as always; a picture Drive refuses for good is that case's failure; any other trouble with a picture is kept
      // and thrown AFTER the other cases' text has gone (`work`), so one bad upload never holds the text of the others.
      if (e instanceof PicturesUnreadable) {
        requestHealthCheck('drive');
        return 'pictures';
      }
      if (e instanceof Cancelled || e instanceof AuthExpired || e instanceof Offline || e instanceof QuotaExceeded || e instanceof RootGone || isPermanent(e)) {
        if (isPermanent(e)) await unstampText();
        throw e;
      }
      pictureTrouble ??= e;
      return 'photos';
    }

    // 4. Stamp it, but only what did not change while we worked.
    textGone.delete(caseId);
    // (The pictures' own rows are only READ here, from the `updatedAt` index; what is written is the case and the small `photoSync` rows.)
    await db.transaction('rw', db.cases, db.photos, db.photoSync, async () => {
      await db.cases
        .where('id')
        .equals(caseId)
        .modify((c) => {
          c.driveFolderId = folderId;
          if (c.updatedAt === readAt) c.driveSyncedAt = readAt;
        });
      const same = await unchangedSince(db, stamps);
      const stampRows: PhotoSyncRow[] = [];
      for (const p of photos) {
        if (!same.has(p.id)) continue;
        const cur = (await db.photoSync.get(p.id)) ?? syncRowOf(p);
        stampRows.push({ ...cur, driveSyncedAt: stamps.get(p.id)! });
      }
      await setSync(db, stampRows);
    });
    return 'ok';
  }

  async function ensureRootOnce() {
    if (rootChecked) return;
    const { id, created, layout } = await provider.ensureRoot();
    // The layout is judged once per session (and again for a new folder): later passes only confirm the folder is still there.
    if (!rootSeen || created) layoutPending = layout !== '2';
    rootSeen = true;
    if (created) {
      // The backup folder is new (first time, or the dentist deleted it): nothing counts as backed up any more.
      await resetDriveBookkeeping(db, deps.now());
      await provider.ackNewRoot?.();
    }
    // The dentist's "CaseCapture" folder: Settings opens it. (Found by its tag, so a rename never makes this look like a new folder.)
    await db.kv.put({ key: KV.exportsRoot, value: { id, link: folderLink(id) } });
    rootChecked = true;
  }

  /* ------------------------------ the restore step ------------------------------ */

  const restoreDue = () => !!deps.restore && (restoreRequested || lastRestoreCheck === null || deps.now() - lastRestoreCheck >= (deps.restore.everyMs ?? RESTORE_EVERY_MS));

  /** The dentist's request for a restore ("Restore from Google Drive", or "Restore them") is taken by whichever step can answer it. */
  function takeRestoreRequest(): boolean {
    const asked = restoreForced;
    restoreForced = false;
    return asked;
  }

  /**
   * THE EARLY SEND. The first pass after the app opened looks at Drive in full BEFORE it sends anything (so a case changed on two devices is merged, never overwritten). On a slow
   * device that look (the listing, the library, the cases that come in, the picture repair, the folder tidy-up) can take minutes, and a pass that is cut short (the page frozen
   * or closed, the sign-in renewed late) starts again from the beginning at the next app start, so the device's own edits could wait for ever. So, right after Drive has been
   * LISTED (one cheap step) and before the slow ones, the TEXT of the cases waiting here goes up, but only the cases Drive has nothing newer for: no copy in Drive, or none changed
   * since this device last matched it (exactly the cases the full look would leave alone). A case Drive changed meanwhile (a possible clash), a deleted one, one open in the
   * editor with a newer copy waiting, or one with unreadable pictures is NOT sent here: the normal order handles it. Only the case file and the small thumbnails go (no full
   * pictures, no stamp): the case stays waiting, and the normal send finishes it. At most `EARLY_SEND_MAX` cases; only on the first pass of a session.
   */
  async function earlyCandidates(remote: ReadonlyMap<string, RemoteCaseEntry>): Promise<string[]> {
    if (stopped) return [];
    try {
      const unsent = (await readUnsent(db, held)).caseIds;
      if (unsent.length === 0) return [];
      remoteIndex = new Map(remote);
      const ids: string[] = [];
      for (const caseId of unsent) {
        if (ids.length >= EARLY_SEND_MAX) break;
        const row = await db.cases.get(caseId);
        if (!row) continue;
        const entry = remote.get(caseId);
        if (entry && (entry.deleted || entry.updatedAt > (row.driveSyncedAt ?? 0))) continue;
        // A case this device once matched in Drive but that the listing no longer shows (removed there, or its folder is gone) is for the full look to judge, never for the early send.
        if (!entry && row.driveSyncedAt) continue;
        ids.push(caseId);
      }
      return ids;
    } catch {
      return [];
    }
  }
  async function earlySend(ids: string[]): Promise<void> {
    try {
      let sent = 0;
      for (const caseId of ids) {
        check();
        try {
          if ((await backUpCase(caseId, { textOnly: true })) === 'ok') sent++;
        } catch (e) {
          // One case Drive refuses for good, or whose pictures cannot be read, is left to the normal send; anything else (offline, sign-in, Google trouble) ends the pass as always.
          if (!(e instanceof PicturesUnreadable) && !isPermanent(e)) throw e;
        }
      }
      if (sent > 0) rec.add({ casesSent: sent });
    } catch (e) {
      if (e instanceof Cancelled || e instanceof AuthExpired || e instanceof Offline || e instanceof TimedOut || e instanceof QuotaExceeded || e instanceof RateLimited || e instanceof ServerError || e instanceof RootGone) throw e;
      // Anything unexpected only costs the early send: the normal order carries on.
    }
  }

  /** What the restore work needs from the engine and the app (the same for a full look and a targeted one). */
  function restoreDeps(): RestoreDeps {
    const hooks = deps.restore!;
    return {
      db,
      provider,
      now: deps.now,
      check,
      isOpen: hooks.isOpen ?? (() => false),
      ...(hooks.mayReplaceOpen ? { mayReplaceOpen: hooks.mayReplaceOpen } : {}),
      ...(hooks.skipKnownVersion ? { skipKnownVersion: hooks.skipKnownVersion } : {}),
      ...(hooks.onOpenReplaced ? { onReplacedOpen: hooks.onOpenReplaced } : {}),
      ...(hooks.onOpenGone ? { onOpenGone: hooks.onOpenGone } : {}),
      labels: hooks.labels ?? (() => ({ fromOtherDevice: 'Copy from another device', replacedHere: 'Replaced by a newer copy from another device' })),
      placeholder: hooks.placeholder ?? neutralPlaceholder,
      onProgress: (p) => emit({ phase: 'restoring', restore: p }),
      onListed: async (remote) => {
        if (earlySendDue) {
          earlySendDue = false;
          const ids = await earlyCandidates(remote);
          if (ids.length > 0) {
            rec.stage('early');
            await earlySend(ids);
          }
        }
        rec.stage('restore');
      },
      onRepair: () => rec.stage('repair'),
    };
  }

  /** A case from another device was written here: how long after it was saved there (about: the two clocks may differ; never below zero). */
  function noteArrival(savedAt: number | null): void {
    if (savedAt === null) return;
    const at = deps.now();
    emit({ lastArrival: { afterMs: Math.max(0, at - savedAt), at } });
  }

  const hasTargets = () => targetCases.size > 0 || heldToApply.size > 0 || targetLibrary;
  const clearTargets = () => {
    targetCases.clear();
    heldToApply.clear();
    targetLibrary = false;
  };

  /**
   * The quick way in: another device named the cases it just put into Drive (or an open case holds a kept copy that can go in now). Only those cases are fetched, each by
   * the Drive id remembered from the last listing: no listing, no library file (unless it was named), and then the very same decision and merge as for a case found by a
   * full look (`runTargetedRestore`). Whatever cannot be answered for sure this way makes it the full look: a case this device does not have (a new one), more than
   * `MAX_TARGETED_CASES`, a remembered file that is gone or older than announced. The full look every few minutes stays the safety net, and is not moved by this.
   */
  async function targetedStep(): Promise<void> {
    const hooks = deps.restore!;
    const codes = new Map(targetCases);
    const library = targetLibrary;
    const kept = [...heldToApply];
    clearTargets();
    const fullLook = async () => {
      restoreRequested = true;
      await restoreStep(false);
    };
    if (codes.size + kept.length > MAX_TARGETED_CASES) return fullLook();
    const items: TargetItem[] = [];
    for (const [code, at] of codes) {
      const row = await db.cases.where('syncId').equals(code).first();
      if (!row) return fullLook(); // a case this device does not have (yet): the full look brings it
      items.push({ caseId: row.id, at });
    }
    for (const caseId of kept) {
      if (items.some((i) => i.caseId === caseId)) continue; // announced again: fetched fresh
      const file = heldFileOf(db, caseId, deps.now());
      if (!file) return fullLook();
      items.push({ caseId, at: file.case.updatedAt, file });
    }
    rec.stage('restore');
    let result: Awaited<ReturnType<typeof runTargetedRestore>>;
    try {
      result = await runTargetedRestore(restoreDeps(), items, { library });
    } catch (e) {
      // (What was announced is not lost: the next full look finds it.)
      rec.endStage(e);
      throw e;
    }
    rec.add({ restored: result.out.restored }, 'restore');
    rec.endStage();
    if (!result.ok) return fullLook();
    const out = result.out;
    // The cases that were asked for are decided; the ones now waiting for the editor are the ones this look says are.
    for (const i of items) {
      held.delete(i.caseId);
      heldConflict.delete(i.caseId);
      heldQuiet.delete(i.caseId);
    }
    for (const id of out.held) held.add(id);
    for (const id of out.heldConflict) heldConflict.add(id);
    for (const id of out.heldQuiet) heldQuiet.add(id);
    if (out.blocked > 0) restoreBlocked = Math.max(restoreBlocked, out.blocked);
    emit({ ...heldStatus(), ...(out.unreadable > 0 ? { restoreUnreadable: out.unreadable } : {}) });
    noteArrival(out.newestArrival);
    if (out.restored + out.removed + out.conflicts > 0 || out.libraryChanged) {
      const { remote: _remote, ...summary } = out;
      try {
        hooks.onDone?.({ ...summary, manual: false });
      } catch (e) {
        console.warn('Restore notice failed', e);
      }
    }
  }

  /** See `DriveEngine.applyMirror`. */
  async function applyMirror(file: CaseBackupFile, concurrent = false): Promise<{ result: MirrorResult; savedAt: number | null }> {
    const hooks = deps.restore;
    if (!hooks || stopped || !started) return { result: 'ignored', savedAt: null };
    const base = restoreDeps();
    const quietDeps: RestoreDeps = { ...base, ...(hooks.onOpenReplaced ? { onReplacedOpen: (id: string) => hooks.onOpenReplaced?.(id, { quiet: true }) } : {}) };
    const { result, out } = await runMirrorRestore(quietDeps, file, concurrent);
    const caseId = file.case.id;
    if (result === 'applied' || result === 'held') {
      // The case is decided now; if it waits for the editor, the bar inside the open case says so (like for a copy found in Drive).
      held.delete(caseId);
      heldConflict.delete(caseId);
      heldQuiet.delete(caseId);
      for (const id of out.held) held.add(id);
      for (const id of out.heldConflict) heldConflict.add(id);
      for (const id of out.heldQuiet) heldQuiet.add(id);
      emit(heldStatus());
    }
    return { result, savedAt: out.newestArrival };
  }

  async function restoreStep(startedAsManual: boolean): Promise<void> {
    const hooks = deps.restore!;
    // A "look at Drive again" asked from now on (the editor was closed) must survive this step, so the flag is cleared first.
    const wasRequested = restoreRequested;
    restoreRequested = false;
    // The button may have been pressed after this pass started: that is the same answer, so no question is asked on top of it.
    let manual = startedAsManual || takeRestoreRequest();
    // The dentist pressed the button: show "checking" at once. An automatic check stays quiet unless it finds something to bring in.
    if (manual) emit({ phase: 'restoring', restore: null });
    // The first part of the step is looking at Drive (what is there); once that is known, the cases that are new or newer come in.
    rec.stage('look');
    const look = (confirmed: boolean) => runRestore(restoreDeps(), { confirmed, declined });
    let outcome: RestoreOutcome;
    try {
      outcome = await look(manual);
      // The button was pressed while the automatic check was still looking, and the check stopped at the question: that was the answer.
      if (outcome.offered !== null && takeRestoreRequest()) {
        manual = true;
        emit({ phase: 'restoring', restore: null });
        outcome = await look(true);
      }
    } catch (e) {
      if (wasRequested) restoreRequested = true;
      rec.endStage(e);
      throw e;
    }
    rec.add({ restored: outcome.restored }, 'restore');
    rec.endStage();
    noteArrival(outcome.newestArrival);
    lastRestoreCheck = deps.now();
    restoreBlocked = outcome.blocked;
    remoteIndex = outcome.remote;
    // A kept copy for a case that is not held any more (it was written, or removed) is forgotten.
    for (const id of held) if (!outcome.held.includes(id)) dropHeldFile(db, id);
    held = new Set(outcome.held);
    heldConflict = new Set(outcome.heldConflict);
    heldQuiet = new Set(outcome.heldQuiet);
    const patch: Partial<EngineStatus> = {
      lastLookAt: lastRestoreCheck,
      restore: null,
      restoreOffer: outcome.offered,
      ...heldStatus(),
      restoreUnreadable: outcome.unreadable,
    };
    if (outcome.offered === null && !outcome.declined) {
      const at = deps.now();
      await db.kv.put({ key: KV.lastRestoreAt, value: at });
      patch.lastRestoreAt = at;
    }
    emit(patch);
    const { remote: _remote, ...summary } = outcome;
    try {
      hooks.onDone?.({ ...summary, manual });
    } catch (e) {
      // A screen that fails to say "N cases arrived" must not turn a good restore into a backup problem.
      console.warn('Restore notice failed', e);
    }
  }

  /* ------------------------------ the tidy-up of an older Drive ------------------------------ */

  /**
   * An older Drive folder is brought into the readable layout a few cases per pass, BEFORE anything is restored or uploaded (under the
   * pass lock, so nothing else touches the folders meanwhile). Once the layout is done it only looks (a few listings) every half hour
   * for what an older app version on another device may have written since. A hiccup (offline, Google busy) is waited out quietly: the
   * backup carries on, and the tidy-up simply resumes later where it stopped. Only a dead sign-in or a stop surfaces.
   */
  /** Will this pass tidy (see `tidyStep`)? */
  function tidyDue(now: number): boolean {
    if (!provider.tidy || stopped || now < tidyPausedUntil) return false;
    return layoutPending || lastTidyAt === null || now - lastTidyAt >= (deps.restore?.everyMs ?? RESTORE_EVERY_MS);
  }

  async function tidyStep(): Promise<void> {
    if (!provider.tidy || stopped) return;
    const now = deps.now();
    if (now < tidyPausedUntil) return;
    const every = deps.restore?.everyMs ?? RESTORE_EVERY_MS;
    if (!layoutPending && lastTidyAt !== null && now - lastTidyAt < every) return;
    rec.stage('tidy');
    try {
      const result = await provider.tidy({
        limit: TIDY_CASES_PER_PASS,
        libraryRestored: !deps.restore || lastRestoreCheck !== null,
        check,
        // How the device names a case it has (the same names the backup uses).
        local: async (caseId) => {
          const row = await db.cases.get(caseId);
          return row ? caseDisplayOf(row, await db.photos.where('caseId').equals(caseId).toArray()) : null;
        },
        // How a case that is not on this device is named: from the case file read in Drive.
        fromBackup: (raw) => {
          const parsed = parseCaseBackup(raw);
          return parsed.ok ? caseDisplayOf(parsed.file.case, parsed.file.photos) : null;
        },
        onProgress: (p) => {
          emit({ phase: 'backing_up', tidy: p });
        },
      });
      rec.endStage();
      lastTidyAt = now;
      tidyFailures = 0;
      layoutPending = !result.finished;
      await checkStillThere(result);
      await db.kv.put({ key: KV.tidy, value: { done: result.done, total: result.total, finished: result.finished, at: now } });
      emit({ tidy: null });
      if (!result.finished) {
        // More cases to do: carry on soon. Nothing could be done this time (cases waiting for their specialty, or refused): wait longer.
        if (result.handled > 0) schedule(TIDY_AGAIN_MS);
        else tidyPausedUntil = now + TIDY_STALL_MS;
      }
    } catch (e) {
      rec.endStage(e);
      emit({ tidy: null });
      if (stopped || e instanceof Cancelled || e instanceof AuthExpired) throw e;
      const wait = Math.min(TIDY_BACKOFF_MAX_MS, TIDY_BACKOFF_BASE_MS * 2 ** Math.min(tidyFailures, 8));
      tidyFailures++;
      // Never sooner than Google asked.
      tidyPausedUntil = now + Math.max(wait, e instanceof RateLimited ? (e.retryAfterMs ?? 0) : 0);
      layoutPending = true;
    }
  }

  /** Cases the last look did not find in Drive although this device believes them backed up, confirmed twice or by reading the remembered file. */
  let unsureBefore = new Set<string>();
  async function checkStillThere(result: { liveCaseIds?: string[] }): Promise<void> {
    // "App data" (the library and the deletion notes) was binned: the library is sent again, and so are the deletion notes since this device
    // connected (never older ones: those belong to a time before this device could speak for the Drive). Decided only by reading the folder
    // the device remembers; a search that finds nothing proves nothing, and a folder made in this very look is never judged.
    if (provider.appDataGone && (await provider.appDataGone())) {
      await db.kv.delete(KV.libraryHash);
      const floor = (await db.kv.get(KV.tombstoneFloor))?.value as number | undefined;
      const marker = ((await db.kv.get(KV.lastTombstoneAt))?.value as number | undefined) ?? 0;
      if (floor !== undefined && marker > floor) await setTombstoneMarker(db, floor);
    }
    if (!result.liveCaseIds || !provider.confirmCaseFiles) return;
    const live = new Set(result.liveCaseIds);
    const suspects = (await db.cases.toArray()).filter((c) => !!c.driveSyncedAt && !live.has(c.id)).map((c) => c.id);
    if (suspects.length === 0) {
      unsureBefore = new Set();
      return;
    }
    const { gone, unsure } = await provider.confirmCaseFiles(suspects);
    const sure = [...gone, ...unsure.filter((id) => unsureBefore.has(id))];
    unsureBefore = new Set(unsure.filter((id) => !sure.includes(id)));
    if (sure.length === 0) return;
    // Like a new backup folder, for these cases only: nothing about them counts as backed up any more.
    await db.transaction('rw', db.cases, db.photos, db.photoSync, async () => {
      await db.cases.where('id').anyOf(sure).modify((c) => {
        c.driveFolderId = null;
        c.driveSyncedAt = null;
      });
      await forgetSyncOfCases(db, sure);
    });
  }

  async function work(quiet: boolean): Promise<{ failed: number; blocked: number }> {
    await ensureRootOnce();
    check();
    if (!quiet) emit({ phase: 'backing_up', restore: null });
    const w = await waiting();
    const total = w.caseIds.length;
    let done = 0;
    let failed = 0;
    let blocked = 0;
    pictureTrouble = null;
    // A quiet check that finds nothing waiting stays quiet: no "Backing up…" flicker once a minute.
    if (quiet && total + w.tombstones.length === 0 && !w.library.changed) return { failed: 0, blocked: restoreBlocked };
    // (A look made while a case waits for readable pictures stays in that calm state: if the case is still blocked it ends there again.)
    if (quiet && !lookInBlockedState) emit({ phase: 'backing_up', restore: null });
    emit({ pending: pendingCases(w), pendingText: w.textCaseIds.length, progress: total > 0 ? { done, total } : null });
    rec.stage('send');

    const moreNotes = await pushTombstones(w.tombstones);
    if (moreNotes) schedule(AFTER_ACTIVITY_MS);
    // The notes just sent no longer count; the ones that did not fit in this pass still do.
    const notesLeft = moreNotes ? await waitingTombstones(db) : [];
    for (const caseId of w.caseIds) {
      check();
      try {
        const result = await backUpCase(caseId);
        if (result === 'unsent') failed++;
        else if (result === 'pictures') blocked++;
        else if (result === 'photos') rec.add({ casesSent: 1 });
        else rec.add({ casesSent: 1 });
      } catch (e) {
        // A picture that cannot be read (the upload itself found out): this case waits, the others go on.
        if (e instanceof PicturesUnreadable) {
          requestHealthCheck('drive');
          blocked++;
        } else {
          // One case the provider refuses for good must not hold up the others (it is retried on later passes).
          if (!isPermanent(e)) throw e;
          failed++;
        }
      }
      done++;
      emit({ progress: { done, total }, pending: pendingCases({ caseIds: w.caseIds.slice(done), tombstones: notesLeft }), pendingText: w.textCaseIds.filter((id) => w.caseIds.slice(done).includes(id)).length });
    }

    check();
    const lib = await libraryState();
    if (lib.changed) {
      await provider.putLibrary(JSON.stringify(libraryBackupFile(lib.data, deps.now())));
      await db.kv.put({ key: KV.libraryHash, value: lib.hash });
      sentThisPass = true;
      announceLibrary();
    }
    // Every case's text (and the library) has gone; a picture upload that failed on the way is reported now, so the pass backs off and tries the pictures again.
    if (pictureTrouble) {
      const e = pictureTrouble;
      pictureTrouble = null;
      throw e;
    }
    return { failed, blocked: blocked + restoreBlocked };
  }

  /* ------------------------------ one pass ------------------------------ */

  function backoffDelay(e: unknown): number {
    const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(failures, 12));
    const jittered = exp * (0.5 + random() * 0.5);
    return Math.max(jittered, e instanceof RateLimited ? (e.retryAfterMs ?? 0) : 0);
  }

  function fail(e: unknown) {
    if (stopped || e instanceof Cancelled) return;
    if (e instanceof AuthExpired) {
      sticky = 'error_auth';
      emit({ phase: 'error_auth', progress: null, restore: null, lastError: 'auth', nextRetryAt: null });
      return;
    }
    if (e instanceof QuotaExceeded) {
      sticky = 'error_full';
      emit({ phase: 'error_full', progress: null, restore: null, lastError: 'full', nextRetryAt: null });
      return;
    }
    const delay = backoffDelay(e);
    failures++;
    // A request that was given up on because nobody answered (`TimedOut`) is an offline-like failure with its own word and a warning state: the
    // internet is there, something in between is not answering. It is retried with the same back-off as any other failure.
    const timedOut = e instanceof TimedOut;
    const offline = e instanceof Offline && !timedOut;
    emit({
      phase: offline ? 'paused_offline' : 'error',
      progress: null,
      restore: null,
      lastError: timedOut ? (e.where === 'server' ? 'our_server_timeout' : 'timeout') : e instanceof Offline && e.where === 'server' ? 'our_server' : offline ? 'offline' : e instanceof RateLimited ? 'rate_limited' : e instanceof ServerError ? 'server' : 'unknown',
      nextRetryAt: deps.now() + delay,
    });
    schedule(delay, 'retry');
  }

  /** One pass; afterwards, if it really sent something, the app is told once (even when the pass ended in a problem later: what went up is up). */
  async function pass(): Promise<void> {
    sentThisPass = false;
    sentGeneric = false;
    try {
      await passInner();
    } finally {
      // (A pass that ended in a way nobody wrote down, e.g. the engine was stopped in the middle, is closed here rather than left "running" in the log.)
      if (rec.open()) rec.finish('cancelled', 'cancelled');
      // The browser reports how long a request waited a moment AFTER it ended: the numbers of this pass are worked out once more then.
      if (realClock && !stopped) {
        const late = setTimeout(() => rec.refresh(), 700);
        (late as unknown as { unref?: () => void }).unref?.();
      }
      if (sentThisPass) {
        const generic = sentGeneric;
        sentThisPass = sentGeneric = false;
        // How many requests the sending step of this pass made (for the Sync details screen).
        const sending = rec.list()[0]?.stages.find((s) => s.stage === 'send');
        if (sending && !stopped) emit({ lastSend: { requests: sending.requests, at: deps.now() } });
        if (!stopped && generic) {
          try {
            deps.onSent?.();
          } catch {
            /* telling the account is a courtesy: it never breaks a pass */
          }
        }
      }
    }
  }

  async function passInner(): Promise<void> {
    if (stopped || !started || sticky) return;
    // The log of this pass starts here: why it started (a pass the dentist asked for is always "Sync now"), and whether it is a quiet look.
    const why: PassWhy = restoreForced ? 'sync_now' : (nextWhy ?? 'other');
    const startNotes = firstPassBegun ? undefined : { signedInAt: startMark('signedIn'), engineAt: startMark('engineStarted'), hiddenBeforeMs: hiddenSoFar() };
    firstPassBegun = true;
    earlySendDue = !!deps.restore && why === 'start';
    const passId = rec.begin({ why, manual: restoreForced, quiet: quietNext && !restoreForced, timerLateMs: nextLate, ...(startNotes ? { startNotes } : {}) });
    nextLate = 0;
    void probeStorage(passId);
    nextWhy = null;
    if (!deps.isOnline()) {
      emit({ phase: 'paused_offline', progress: null, restore: null, lastError: 'offline' });
      rec.finish('offline', 'offline_device');
      return;
    }
    const manual = restoreForced;
    restoreForced = false;
    // A "Faster" check stays quiet (see `work`), unless the dentist asked for a pass meanwhile.
    const quiet = quietNext && !manual;
    quietNext = false;
    lookInBlockedState = quiet && st.phase === 'paused_pictures';
    if (!quiet) emit({ phase: 'backing_up', lastError: null, nextRetryAt: null });
    try {
      let outcome: { failed: number; blocked: number } | undefined;
      let thisPass: AbortSignal | undefined;
      const askedForLock = deps.perf ? deps.perf() : clockMs();
      const body = async (signal?: AbortSignal): Promise<boolean> => {
        thisPass = signal;
        passSignal = signal;
        rec.lockWait((deps.perf ? deps.perf() : clockMs()) - askedForLock);
        // Waiting for the lock can take a while (another tab's pass): the engine may have been stopped meanwhile.
        check();
        for (let attempt = 0; ; attempt++) {
          // The CaseCapture folder is looked at when this pass is the first of the session, one the dentist asked for, one that tidies, one after a problem, or when the last
          // look is over 3 minutes old (one request); in between, the answer "it is there" is trusted. Writing into a folder that was binned meanwhile is still noticed by the
          // provider (a 404, or a file reported as in the bin), and an engine that was told so asks again at once (`RootGone`).
          const now = deps.now();
          if (attempt > 0 || askAgain || manual || why === 'sync_now' || rootAliveAt === null || now - rootAliveAt >= ALIVE_MS || tidyDue(now) || (await provider.rootMadeQuietly?.())) {
            rootChecked = false;
            provider.resetChecks?.();
            askAgain = false;
          }
          try {
            // First what is new in Drive, then what is new here. (The sign-in is made sure of first, then the CaseCapture folder is looked at.)
            if (deps.checkToken) await rec.timed('token', () => deps.checkToken!());
            check();
            const asking = !rootChecked;
            try {
              await rec.timed('folder', () => ensureRootOnce());
              // (The time of the last REAL answer: a pass that trusted the earlier one does not renew it.)
              if (asking) rootAliveAt = deps.now();
            } catch (folderError) {
              // The folder check never blocks the early send: on the first pass of a session a rate limit, a time-out or a Google hiccup in this one check is noted in the log, and the pass
              // carries on to the look at Drive (which lists with the folder ids this device remembers), where the waiting text goes up first. The next pass asks about the folder again.
              if (!(why === 'start' && earlySendDue && (folderError instanceof RateLimited || folderError instanceof TimedOut || (folderError instanceof ServerError && folderError.status >= 500)))) throw folderError;
              askAgain = true;
            }
            check();
            // What is new in Drive (the library with the dentist's own specialties first) comes in BEFORE the tidy-up names anything.
            if (manual || restoreDue()) {
              clearTargets(); // (a full look covers what was named)
              await restoreStep(manual);
            } else if (hasTargets()) {
              await targetedStep();
            }
            check();
            await tidyStep();
            check();
            outcome = await work(quiet);
            return true;
          } catch (e) {
            // One renewal of the sign-in, then once more; a second refusal means the dentist must connect again.
            if (e instanceof AuthExpired && attempt === 0) {
              await deps.refreshAuth();
              continue;
            }
            // The root went missing while working: ask again; the answer is "created" and everything starts over.
            if (e instanceof RootGone && attempt < 2) continue;
            throw e;
          } finally {
            // (Whatever ended this attempt badly makes the next pass ask Drive again about every folder.)
            if (!outcome) askAgain = true;
          }
        }
      };
      let started: Promise<boolean> | undefined;
      let locked: boolean | undefined;
      try {
        // A pass the dentist asked for waits for the lock (a short while) instead of being dropped when another tab is busy.
        locked = await (deps.withLock ?? ((fn) => fn()))((signal) => (started = body(signal)), { wait: manual });
        // A pass that was told to stop (page frozen / hidden, lock taken over) has left the lock already; it gets a moment to notice and end, so that it
        // is not still working when the next pass starts.
        if (!locked && thisPass?.aborted && started) await Promise.race([started.then(() => undefined, () => undefined), new Promise((resolve) => setTimeout(resolve, ABANDONED_PASS_GRACE_MS))]);
      } finally {
        if (passSignal === thisPass) passSignal = undefined;
      }
      check();
      if (!locked) {
        if (thisPass?.aborted) {
          // The page was frozen / hidden for good, or another tab took the lock over: this pass stopped on purpose and left the lock. Nothing is wrong.
          emit({ phase: 'idle', progress: null, restore: null });
          rec.finish('cancelled', 'lock_released');
          return;
        }
        // Another tab is backing up right now (and did not let go in time, for a pass the dentist asked for): said plainly, so the panel never claims "All synced".
        // A pass the dentist asked for is a problem to tell ("close the other tabs"); an automatic one just stepped aside.
        emit({ phase: manual ? 'error' : 'idle', progress: null, restore: null, lastError: 'busy_elsewhere', nextRetryAt: null });
        rec.finish('busy', 'busy_elsewhere');
        // The other tab's pass is usually short: an automatic pass tries again in a moment (a few times at most), with the same quiet look it was going to make.
        if (!manual && busyRetries < BUSY_RETRIES) {
          busyRetries++;
          quietNext = quiet;
          schedule(BUSY_RETRY_MS, 'retry');
        }
        return;
      }
      busyRetries = 0;
      if (outcome && outcome.failed > 0) {
        rec.finish('some_failed', 'some_cases_failed');
        fail(new ServerError('Some cases were refused.', 400));
        emit({ lastError: 'some_cases_failed' });
        await refreshPending();
        return;
      }
      if (outcome && outcome.blocked > 0) {
        // Not a problem with the internet or Google, so no backoff and no failure count: a plain waiting state with its own words. It tries again at the
        // normal rhythm, and at once when the device opens its pictures again (see `watchHealth` in `start`).
        emit({ phase: 'paused_pictures', progress: null, restore: null, lastError: 'pictures', nextRetryAt: deps.now() + PICTURES_RETRY_MS });
        rec.finish('pictures', 'pictures_unreadable');
        schedule(PICTURES_RETRY_MS, 'retry');
        await refreshPending();
        return;
      }
      picturesRetried = false;
      failures = 0;
      const at = deps.now();
      await db.kv.put({ key: KV.lastBackupAt, value: at });
      // Housekeeping: the Drive notes of pictures that were deleted for good (tiny rows, never urgent).
      await prunePhotoSync(db).catch(() => undefined);
      emit({ phase: 'idle', progress: null, restore: null, lastBackupAt: at, lastError: null, nextRetryAt: null });
      rec.finish('ok');
      await refreshPending();
    } catch (e) {
      const o = outcomeOf(e);
      rec.finish(o.outcome, o.errorKind);
      fail(e);
      await refreshPending();
    }
  }

  function runPass(why?: PassWhy): Promise<void> {
    return traceOp('drive.pass', async () => {
      if (running) {
        rerun = true;
        await running;
        return;
      }
      if (why) nextWhy = why;
      // Every change made from here on is for the NEXT pass.
      firstUnsentAt = null;
      running = pass().finally(() => {
        running = null;
        if (stopped) return;
        // An edit was made while we were busy: the next pass follows right away (after a problem, the old pause: the back-off must not be hurried).
        const edited = changedWhileRunning;
        changedWhileRunning = false;
        if (edited && !sticky) {
          // (After a problem the retry the pass armed is the rhythm: it is only brought forward when nothing is armed.)
          if (failures > 0) {
            if (timer === null) schedule(AFTER_ACTIVITY_MS);
          } else armEdit(SEND_AFTER_PASS_MS);
          rerun = false;
          return;
        }
        // A look or a pass was asked for while we were busy (a notice from another device, a case opened): it follows right when this one ends.
        if (rerun) {
          rerun = false;
          schedule(failures > 0 ? AFTER_ACTIVITY_MS : SEND_AFTER_PASS_MS);
        }
      });
      await running;
    });
  }

  /**
   * A pass for an edit: it starts `ms` from now, unless the editor is in the middle of saving, in which case it looks again a moment later. It never waits past
   * `SEND_MAX_WAIT_MS` after the first change nobody has sent yet.
   */
  function armEdit(ms: number) {
    if (stopped) return;
    if (timer !== null) clearTimer(timer);
    const armedPerf = perfNow();
    const armedWall = Date.now();
    timer = setTimer(() => {
      timer = null;
      const now = deps.now();
      const deadline = (firstUnsentAt ?? now) + SEND_MAX_WAIT_MS;
      if (deps.editorBusy?.() && now < deadline) {
        armEdit(Math.min(EDITOR_BUSY_RECHECK_MS, deadline - now));
        return;
      }
      nextLate = lateOf(armedPerf, armedWall, ms);
      void runPass('change');
    }, ms);
  }

  function schedule(ms: number, why: PassWhy = 'change') {
    if (stopped) return;
    if (timer !== null) clearTimer(timer);
    const armedPerf = perfNow();
    const armedWall = Date.now();
    timer = setTimer(() => {
      timer = null;
      nextLate = lateOf(armedPerf, armedWall, ms);
      void runPass(why);
    }, ms);
  }

  /* ------------------------------ "Faster": look at Drive about every minute ------------------------------ */

  function fastTick() {
    const f = deps.fast;
    // Never on top of a running pass, a backoff after a problem, a dead sign-in, or when the moment is not right.
    // (A case that cannot be SENT because a picture is unreadable does not hold back RECEIVING: see `lookNow`.)
    if (!f || stopped || !started || sticky || running || failures > 0) return;
    if (!f.enabled() || !deps.isOnline() || !f.allowed()) return;
    quietNext = true;
    restoreRequested = true;
    void runPass('fast').finally(() => {
      quietNext = false;
    });
  }
  /** The app came back to the front (tab shown again, page restored from the back-forward cache): look at Drive, quietly, unless it was just looked at. */
  function lookOnForeground(): boolean {
    if (stopped || !started || sticky || running || failures > 0) return false;
    if (!deps.isOnline()) return false;
    if (lastRestoreCheck !== null && deps.now() - lastRestoreCheck < FOREGROUND_LOOK_MIN_MS) return false;
    quietNext = true;
    restoreRequested = true;
    void runPass('foreground').finally(() => {
      quietNext = false;
    });
    return true;
  }
  function lookNow(opts: { ifOlderThanMs?: number; why?: PassWhy; targets?: LookTargets } = {}): boolean {
    if (stopped || !started || sticky || failures > 0) return false;
    if (!deps.isOnline()) return false;
    if (opts.ifOlderThanMs !== undefined && lastRestoreCheck !== null && deps.now() - lastRestoreCheck < opts.ifOlderThanMs) return false;
    const t = opts.targets;
    if (t && t.cases.length > 0 && deps.restore && provider.getCaseKnown) {
      // The notice named cases: only those are fetched (unless that turns out not to be enough, or too many pile up: then it is the full look).
      for (const c of t.cases) targetCases.set(c.code, Math.max(targetCases.get(c.code) ?? 0, c.at));
      targetLibrary ||= t.library;
      if (targetCases.size > MAX_TARGETED_CASES) {
        clearTargets();
        restoreRequested = true;
      }
    } else {
      restoreRequested = true;
    }
    return startQuietPass(opts.why ?? 'beat');
  }
  /** Starts the quiet pass that takes what was asked for (or promises it right after the pass that is running). */
  function startQuietPass(why: PassWhy): boolean {
    quietNext = true;
    if (running) {
      // Not lost: `runPass` marks a rerun, which starts a pass soon after this one; that pass takes the quiet look.
      void runPass();
      return true;
    }
    void runPass(why).finally(() => {
      quietNext = false;
    });
    return true;
  }
  function applyHeld(caseId: string): boolean {
    if (stopped || !started || sticky || failures > 0 || !deps.isOnline() || !deps.restore) return false;
    if (!heldFileOf(db, caseId, deps.now())) return false;
    heldToApply.add(caseId);
    return startQuietPass('held');
  }
  function armFast() {
    if (!deps.fast || stopped) return;
    fastTimer = setTimer(() => {
      fastTimer = null;
      try {
        fastTick();
      } finally {
        armFast();
      }
    }, deps.fast.everyMs ?? FAST_EVERY_MS);
  }

  /* ------------------------------ triggers ------------------------------ */

  function onChange() {
    if (stopped) return;
    void refreshPendingSoon();
    if (sticky) return;
    // After a problem the back-off rhythm is left as it was (the old pause); otherwise a quiet moment of `SEND_QUIET_MS` sends it, at the latest
    // `SEND_MAX_WAIT_MS` after the first unsent change.
    if (failures > 0) {
      schedule(AFTER_ACTIVITY_MS);
      return;
    }
    const now = deps.now();
    firstUnsentAt ??= now;
    // A pass is running: it may have read the data before this change. The next one starts right after it (see `runPass`).
    if (running) {
      changedWhileRunning = true;
      return;
    }
    armEdit(Math.max(0, Math.min(SEND_QUIET_MS, firstUnsentAt + SEND_MAX_WAIT_MS - now)));
  }
  // Counting what is waiting is cheap, but not worth doing for every keystroke's save.
  let countTimer: unknown = null;
  function refreshPendingSoon() {
    if (countTimer !== null) return;
    countTimer = setTimer(() => {
      countTimer = null;
      void refreshPending();
    }, 1_000);
  }

  // Dexie's hook() has overloads per event; this is the one small shape used here.
  type HookTable = { hook: (event: string, fn?: (...a: never[]) => void) => { unsubscribe: (fn: (...a: never[]) => void) => void } };
  function hookTable(table: HookTable, kinds: ('creating' | 'updating' | 'deleting')[]) {
    for (const kind of kinds) {
      const fn =
        kind === 'updating'
          ? (mods: Record<string, unknown>) => {
              // Our own bookkeeping writes (stamps, ids) are not changes to the data.
              if (!isDriveOnly(mods)) onChange();
            }
          : () => onChange();
      table.hook(kind, fn);
      unsubs.push(() => table.hook(kind).unsubscribe(fn));
    }
  }

  return {
    start() {
      if (started) return;
      started = true;
      stopped = false;
      markStart('engineStarted');
      void db.kv.get(KV.lastBackupAt).then((r) => {
        if (!stopped && typeof r?.value === 'number') emit({ lastBackupAt: r.value });
      });
      // A tidy-up that finished a moment ago on this device is not looked at again at once (the 30-minute tidy-up rhythm carries on across a reload).
      void db.kv.get(KV.tidy).then((r) => {
        const v = r?.value as { finished?: boolean; at?: number } | undefined;
        if (!stopped && v?.finished === true && typeof v.at === 'number' && lastTidyAt === null) lastTidyAt = Math.min(v.at, deps.now());
      });
      void db.kv.get(KV.lastRestoreAt).then((r) => {
        if (!stopped && typeof r?.value === 'number') emit({ lastRestoreAt: r.value });
      });
      hookTable(db.cases, ['creating', 'updating']);
      hookTable(db.photos, ['creating', 'updating', 'deleting']);
      hookTable(db.tombstones, ['creating']);
      // A change to the dentist's own specialty templates is a change to the library file (its hash includes them): back it up soon.
      hookTable(db.templates, ['creating', 'updating', 'deleting']);
      interval = setInterval(() => {
        if (sticky || !deps.isOnline()) return;
        const k = deps.keepFresh;
        if (k && !running && failures === 0 && (lastRestoreCheck === null || deps.now() - lastRestoreCheck >= k.everyMs) && k.visible()) {
          // The same quiet look as a "Faster" tick: shows nothing unless it finds something to bring in or send.
          quietNext = true;
          restoreRequested = true;
          void runPass('timer').finally(() => {
            quietNext = false;
          });
          return;
        }
        void runPass('timer');
      }, EVERY_MS);
      if (deps.listen !== false && typeof window !== 'undefined') {
        const onOnline = () => {
          if (!sticky) void runPass('online');
        };
        const onVisibility = () => {
          if (document.visibilityState === 'hidden' && !sticky) void runPass('hidden');
          else if (document.visibilityState === 'visible') lookOnForeground();
        };
        // A page brought back from the back-forward cache (a phone browser, a tab restored) fires no visibilitychange.
        const onPageShow = (e: PageTransitionEvent) => {
          if (e.persisted) lookOnForeground();
        };
        window.addEventListener('online', onOnline);
        window.addEventListener('pageshow', onPageShow);
        document.addEventListener('visibilitychange', onVisibility);
        unsubs.push(
          () => window.removeEventListener('online', onOnline),
          () => window.removeEventListener('pageshow', onPageShow),
          () => document.removeEventListener('visibilitychange', onVisibility),
        );
      }
      // A case held back for its pictures goes up at once when the device opens them again: when it was stuck and is not any more, and ONCE after a check
      // that found it fine (a hiccup). Held again after that, it waits for the normal rhythm, so nothing here can loop.
      let wasStuck = deviceKnownStuck();
      let lastCheckAt = 0;
      unsubs.push(
        watchHealth((h) => {
          const recovered = wasStuck && h.state === 'ok';
          const checked = h.lastCheckAt !== lastCheckAt;
          wasStuck = h.state === 'stuck';
          lastCheckAt = h.lastCheckAt;
          if (stopped || st.phase !== 'paused_pictures' || h.state === 'stuck') return;
          if (!recovered && !(checked && h.state === 'ok' && !picturesRetried)) return;
          picturesRetried = true;
          schedule(AFTER_ACTIVITY_MS);
        }),
      );
      void refreshPending();
      schedule(START_DELAY_MS + Math.max(0, deps.startStagger?.() ?? 0), 'start');
      armFast();
    },

    stop() {
      stopped = true;
      started = false;
      if (timer !== null) clearTimer(timer);
      if (countTimer !== null) clearTimer(countTimer);
      if (fastTimer !== null) clearTimer(fastTimer);
      fastTimer = null;
      if (interval !== null) clearInterval(interval as ReturnType<typeof setInterval>);
      timer = countTimer = interval = null;
      for (const off of unsubs.splice(0)) {
        try {
          off();
        } catch {
          /* the database is already closed */
        }
      }
    },

    runNow() {
      sticky = null;
      failures = 0;
      return runPass('sync_now');
    },

    async restoreNow() {
      sticky = null;
      failures = 0;
      restoreForced = true;
      // A pass that is already running does not take the request: ask again (a pass that cannot run, e.g. offline, ends it).
      for (let i = 0; i < 3 && restoreForced && !stopped; i++) await runPass();
      restoreForced = false;
    },

    checkRestore() {
      restoreRequested = true;
      return runPass('restore');
    },

    declineOffer() {
      declined = true;
      emit({ restoreOffer: null });
    },

    heldCases: () => [...held],
    lookOnForeground,
    lookNow,
    applyHeld,
    applyMirror,
    noteRequest: (n) => rec.note(n),
    noteRetry: (n) => rec.retry(n),
    reports: () => rec.list(),
    schedule,
    runPass,
    status: () => st,
    refreshPending,
  };
}
