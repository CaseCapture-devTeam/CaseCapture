import i18n from '@/i18n';
import { useEditor, useSettings } from '@/app/stores';
import { reloadLibraryStores } from '@/app/libraryReload';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { setServerRequestObserver } from '@/features/auth/api';
import { trackFeature } from '@/features/sync/caseEvents';
import { db, type CaseCaptureDB } from '@/storage/db';
import { confirmDialog, toast } from '@/ui/overlays';
import { driveAuth, type ConnectIntent } from './auth';
import { clearDriveHint, reportDriveHint, reportDriveHintOnce } from './account';
import { recordMirror } from './offer';
import { resetBeat, setDriveLook, tellDriveChanged } from './beat';
import { setMirrorApplier } from '@/features/live/mirror';
import { notesActive, setNotesSegmentPort } from '@/features/syncnotes/appRuntime';
import { isRightMoment, readMoment, watchActivity } from './moment';
import { KV, createKvIdCache, prepareAccount } from './bookkeeping';
import { driveAvailableNow } from './available';
import { createDriveEngine, type DriveEngine, type EngineStatus, type RestoreSummary } from './engine';
import { dropHeldFile } from './restore';
import { setExportSource } from './exports';
import { downloadPendingInBackground, nextBackgroundRetryMs, setFullPhotoSource } from './fullPhotos';
import { GoogleDriveProvider } from './google';
import { markStart } from './diag/startup';
import { publishStagger } from './stagger';
import { recordRequest } from '@/features/issues/tally';
import { reportSyncPass } from '@/features/issues/reporting';
import { createPassLock, type LockState, type PassLock } from './passLock';
import { browserFastCheck, isSyncMode, type DriveSyncMode } from './fastCheck';


/**
 * Starts and stops the Drive backup together with the signed-in dentist (one engine per dentist, like the usage sync): called
 * from `loadUserState` / `resetUserState`. It watches the licence, the owner's switches and the connection, and keeps the
 * engine running only while Drive backup is available AND connected.
 *
 * The same engine also restores: what is new in Drive comes in before each upload (see `restore.ts`). This file is where the
 * restore meets the screens: the question for an empty device, the "N cases arrived" message, the editor that must not be
 * replaced while it is open, and the slow download of full-size pictures.
 */

interface Running {
  userId: string;
  database: CaseCaptureDB;
  engine: DriveEngine | null;
  abort: AbortController | null;
  /** The lock that lets one tab at a time run a pass (see `passLock.ts`), and the stop for its state listener. */
  lock: PassLock | null;
  stopLockWatch: () => void;
  stopWatching: () => void;
  /** Bumped by every reconcile so an older, slower one cannot overwrite a newer answer. */
  seq: number;
}

let current: Running | null = null;

/** The device's small storage (for the lock's heartbeat), or null where a browser has none or refuses it (private windows). */
function deviceStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Who holds the lock that lets one tab at a time sync, asked of the browser (for the Sync details screen). 'free' when Drive is not running here. */
const set = (partial: any) => { (globalThis as any).__driveStore?.setState(partial); };

export async function probeDriveLock(): Promise<LockState> {
  return (await current?.lock?.probe()) ?? 'free';
}


/** A visible tab looks at Drive again at its 5-minute tick when the last look is older than this (so the panel's 10-minute rule is kept without a nagging "Last checked"). */
export const KEEP_FRESH_MS = 4 * 60 * 1000;

/** Opening a case looks at Drive again unless that was done less than this long ago. */
export const OPEN_LOOK_MIN_MS = 20_000;

function fromEngine(s: EngineStatus) {
  set({
    status: s.phase,
    lastBackupAt: s.lastBackupAt,
    pendingCount: s.pending,
    pendingTextCount: s.pendingText,
    progress: s.progress,
    lastError: s.lastError,
    restore: s.restore,
    tidy: s.tidy,
    lastRestoreAt: s.lastRestoreAt,
    lastLookAt: s.lastLookAt,
    restoreOffer: s.restoreOffer,
    restoreHeld: s.restoreHeld,
    restoreHeldIds: s.restoreHeldIds,
    restoreHeldConflict: s.restoreHeldConflict,
    restoreHeldQuiet: s.restoreHeldQuiet,
    restoreUnreadable: s.restoreUnreadable,
    lastArrival: s.lastArrival,
    lastSend: s.lastSend,
  });
}

/** The result of the last restore the dentist asked for (read by `restoreNowDrive`). */
let manualSummary: RestoreSummary | null = null;
const lastManualSummary = (): RestoreSummary | null => manualSummary;
let askingToRestore = false;
/** A "Sync now" is running: it says "N cases arrived" itself, so the toast of the restore step stays away. */
let syncingByHand = false;
let backgroundStarted = false;
/**
 * The dentist just connected from "Your cases are in your Google Drive": bring the cases in WITHOUT asking "We found N cases... Restore them?" (they just
 * asked for exactly that). The return page can finish before the engine exists, so the wish waits here until an engine starts (see `startEngine`).
 */
let pendingConfirmedRestore = false;
/**
 * The same wish as the screens see it (`restoreWanted` in the store): true from "back from Google, bring my cases" until that restore has ended.
 * Kept here too, because the store is reset when the backup for a dentist starts, and the return page can finish before that.
 */
let restoreWantedNow = false;
function setRestoreWanted(on: boolean) {
  restoreWantedNow = on;
  set({ restoreWanted: on });
}

/** The restore the dentist asked for: run it, and clear the "about to bring your cases" note when it has ended, however it ended. */
function runConfirmedRestore(engine: DriveEngine): void {
  void engine
    .restoreNow()
    .catch(() => undefined)
    .finally(() => {
      if (current?.engine === engine) setRestoreWanted(false);
    });
}

/** An empty device and Drive has cases: ask once, in plain words. "Not now" is remembered until the app is closed. */
async function askToRestore(count: number): Promise<void> {
  if (askingToRestore) return;
  askingToRestore = true;
  try {
    const yes = await confirmDialog({
      title: i18n.t('drive.restore.foundTitle', { count }),
      body: i18n.t('drive.restore.foundBody'),
      confirmLabel: i18n.t('drive.restore.restoreThem'),
      cancelLabel: i18n.t('drive.restore.notNow'),
    });
    if (yes) await restoreNowDrive();
    else current?.engine?.declineOffer();
  } finally {
    askingToRestore = false;
  }
}

/* ------------------------------ an open case catches up ------------------------------ */

/** Cases the dentist said "Update now" for, while that update runs: the open case may be replaced whatever the moment. */
const forced = new Set<string>();
/** Open cases replaced since the last "N cases arrived" notice: they have their own notice ("Updated from your other device"), so they are not counted twice. */
let replacedOpenSinceDone = 0;

const editorSaving = (): boolean => {
  const save = useEditor.getState().save;
  return save === 'saving' || save === 'error';
};

/** Is it a good moment to swap the open editor for a newer copy (see `moment.ts`)? */
const momentIsRight = (): boolean => isRightMoment(readMoment(editorSaving()));

/**
 * May the open case `caseId` be replaced now? Yes after "Update now"; otherwise only a case with no changes of its own waiting here (`'newer'`) and
 * only at a good moment. A case changed on both devices (`'conflict'`) is never replaced by itself while it is open.
 */
function mayReplaceOpen(caseId: string, kind: 'newer' | 'conflict'): boolean {
  if (forced.has(caseId)) return true;
  return kind === 'newer' && useEditor.getState().c?.id === caseId && momentIsRight();
}

/** The newer copy was just written for the open case: load it into the editor and say so. */
function onOpenReplaced(caseId: string, opts?: { quiet?: boolean }): void {
  // (A copy that came through the instant mirror is loaded without a notice each time: the screen changing is the notice.)
  if (!opts?.quiet) replacedOpenSinceDone++;
  void useEditor
    .getState()
    .reloadFromDb(caseId)
    .then((loaded) => {
      if (loaded && !opts?.quiet) toast(i18n.t('drive.restore.updatedFromOther'), { tone: 'ok' });
    })
    .catch((e: unknown) => console.warn('The open case could not be reloaded', e));
}

/**
 * The open case was removed here by another device (deleted for good, or moved to the trash): the editor lets go of it WITHOUT saving, so nothing of the
 * copy in memory is written back, and the dentist is told once.
 */
export function onOpenGone(caseId: string, why: 'deleted' | 'trashed'): void {
  if (!useEditor.getState().letGo(caseId, why)) return;
  // It has its own notice, so the "N cases arrived" notice does not count it as well.
  if (why === 'trashed') replacedOpenSinceDone++;
  toast(i18n.t(why === 'deleted' ? 'drive.restore.removedElsewhere' : 'drive.restore.trashedElsewhere'), { tone: 'ok' });
}

/**
 * "Update now" on the open case a newer copy is waiting for: what is typed is saved first, then the other device's copy comes in and is loaded.
 * If this device also changed the case, the existing conflict path keeps this device's copy as a saved version. Resolves with whether it came in.
 */
export async function updateOpenCaseNow(caseId: string): Promise<boolean> {
  const engine = current?.engine;
  if (!engine) return false;
  forced.add(caseId);
  try {
    await useEditor.getState().flush();
    // A pass that is already running may be past its look: ask again (a few times at most, like "Sync now").
    for (let i = 0; i < 3 && engine.heldCases().includes(caseId) && current?.engine === engine; i++) await engine.checkRestore();
  } finally {
    forced.delete(caseId);
  }
  const done = !engine.heldCases().includes(caseId);
  if (!done) toast(i18n.t('drive.restore.updateFailed'), { tone: 'error' });
  return done;
}

/** A newer copy that waits for a good moment is tried again about every second (the check is local); the look at Drive itself is rarer and backs off. */
const HELD_TICK_MS = 1_000;
const HELD_RETRY_MS = 8_000;
const HELD_RETRY_MAX_MS = 120_000;

/**
 * While a newer copy waits for the OPEN case (safe case only: a case changed on both devices waits for the dentist's "Update now"), watch for the moment to
 * turn right and then look at Drive once; that look brings it in. Runs only while there is such a case, and stops with the editor or the engine.
 */
function watchHeldOpenCase(r: Running): () => void {
  let tick: ReturnType<typeof setInterval> | null = null;
  let lastTry = 0;
  let tries = 0;
  const waitingCase = (): boolean => {
    const id = useEditor.getState().c?.id;
    const d = (globalThis as any).__driveStore?.getState();
    return !!id && !!d && d.restoreHeldIds.includes(id) && !d.restoreHeldConflict.includes(id);
  };
  const stopTick = () => {
    if (tick !== null) clearInterval(tick);
    tick = null;
    tries = 0;
  };
  const onTick = () => {
    if (current !== r || !r.engine || !waitingCase()) return stopTick();
    if (!momentIsRight()) return;
    const wait = Math.min(HELD_RETRY_MAX_MS, HELD_RETRY_MS * 2 ** Math.min(tries, 4));
    if (Date.now() - lastTry < wait) return;
    lastTry = Date.now();
    tries++;
    // The copy that was downloaded while the moment was wrong is written from memory; only when none is kept is Drive looked at again.
    const id = useEditor.getState().c?.id;
    if (id && r.engine.applyHeld(id)) return;
    r.engine.lookNow({ why: 'held' });
  };
  const sync = () => {
    if (waitingCase()) tick ??= setInterval(onTick, HELD_TICK_MS);
    else if (tick !== null) stopTick();
  };
  const offs = [((globalThis as any).__driveStore?.subscribe?.(sync)) ?? (() => {}), useEditor.subscribe(sync)];
  sync();
  return () => {
    offs.forEach((off) => off());
    stopTick();
  };
}

/** The slow download of full-size pictures, and its next try when the other device had not sent a big file yet (it sends the thumbnails and the case file first). */
let backgroundRetry: ReturnType<typeof setTimeout> | null = null;
function startBackgroundDownload(): void {
  void downloadPendingInBackground({ skip: (id) => useEditor.getState().c?.id === id }).then(() => {
    if (backgroundRetry !== null) clearTimeout(backgroundRetry);
    backgroundRetry = null;
    const wait = nextBackgroundRetryMs();
    if (wait === null || !current) return;
    backgroundRetry = setTimeout(() => {
      backgroundRetry = null;
      if (current) startBackgroundDownload();
    }, wait + 250);
  });
}

function onRestoreDone(s: RestoreSummary) {
  if (s.manual) manualSummary = s;
  if (s.libraryChanged) reloadLibraryStores();
  // (A copy that held only the app's own bookkeeping - a page brought up to date on the other device - is not news.)
  const arrived = Math.max(0, s.restored - (s.quiet ?? 0) - replacedOpenSinceDone);
  replacedOpenSinceDone = 0;
  if (arrived > 0 && !syncingByHand) toast(i18n.t('drive.restore.arrived', { count: arrived }), { tone: 'ok' });
  if (s.offered !== null) void askToRestore(s.offered);
  // Full-size pictures are fetched slowly in the background, for a few recent cases (bounded; the editor fetches what it opens).
  if (s.offered === null && (s.restored > 0 || !backgroundStarted)) {
    backgroundStarted = true;
    startBackgroundDownload();
  }
}

/** The dentist's choice for "Keep my devices in step" (anything unknown counts as Standard). */
function currentSyncMode(): DriveSyncMode {
  const m = useSettings.getState().driveSyncMode;
  return isSyncMode(m) ? m : 'standard';
}

function stopEngine(r: Running) {
  setServerRequestObserver(null);
  setFullPhotoSource(null);
  setExportSource(null);
  setDriveLook(null);
  setMirrorApplier(null);
  setNotesSegmentPort(null);
  r.engine?.stop();
  r.abort?.abort();
  r.stopLockWatch();
  r.stopLockWatch = () => undefined;
  r.engine = null;
  r.abort = null;
  r.lock = null;
}

function startEngine(r: Running) {
  if (r.engine) return;
  const abort = new AbortController();
  // The signal of the pass that holds the lock right now: asked at every request, so a pass can be cancelled on its own (page frozen, lock taken over).
  let passSignal: AbortSignal | undefined;
  // The sign-in renewal goes through our own server: its requests (the session renewal, the Google access pass) are told to the log of the pass by `setServerRequestObserver` below,
  // each with its own kind and time, so the log says which of them was slow instead of one lump for the whole step.
  const getToken = (): Promise<string> => driveAuth.getAccessToken();
  const provider = new GoogleDriveProvider({
    getToken,
    onRequest: (n) => {
      r.engine?.noteRequest(n);
      recordRequest(n);
    },
    onRetry: (n) => r.engine?.noteRetry(n),
    cache: createKvIdCache(r.database),
    signal: abort.signal,
    passSignal: () => passSignal,
    // The few names the app writes into the dentist's Drive itself, in the app's language at that moment.
    labels: () => ({
      mergingSuffix: i18n.t('drive.names.merging'),
      duplicateSuffix: i18n.t('drive.names.duplicate'),
      oldExports: i18n.t('drive.names.oldExports'),
      olderCopy: i18n.t('drive.names.olderCopy'),
      other: i18n.t('drive.names.other'),
    }),
  });
  const locks = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { locks?: LockManager }).locks;
  const isOnline = () => navigator.onLine !== false && useSession.getState().online;
  const refreshAuth = () => driveAuth.getAccessToken({ force: true });
  r.abort = abort;
  const lock = createPassLock({ userId: r.userId, locks, storage: deviceStorage() });
  r.lock = lock;
  r.stopLockWatch = lock.onState((state) => set({ lock: state }));
  // Where the full-size pictures of restored cases come from, for as long as Drive is connected.
  setFullPhotoSource({ provider, db: r.database, isOnline, refreshAuth });
  // The same connection saves exported files to Drive when the dentist chooses (see exports.ts).
  setExportSource({ provider, db: r.database, isOnline, refreshAuth });
  setServerRequestObserver((n) => r.engine?.noteRequest(n));
  r.engine = createDriveEngine({
    db: r.database,
    provider,
    refreshAuth,
    now: () => Date.now(),
    isOnline,
    onStatus: fromEngine,
    // The log of the last 20 passes, and the first step of a pass (the sign-in, timed on its own).
    onReport: (passes) => {
      if (current === r) set({ passes });
    },
    // A slow or failed pass becomes a problem report (when the dentist's switch allows it; see features/issues).
    onPassEnded: (pass) => reportSyncPass(pass),
    // The first pass after an update waits a random 0 to 20 s (see stagger.ts).
    startStagger: () => publishStagger(),
    checkToken: getToken,
    // The panel never says "All synced" when the last look at Drive is over 10 minutes old: a tab that is being looked at keeps it fresher than that.
    keepFresh: { everyMs: KEEP_FRESH_MS, visible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden' },
    // "Keep my devices in step: Faster" (the dentist's setting): also look at Drive about every minute while it is a good moment.
    fast: browserFastCheck({ mode: currentSyncMode, unsavedTyping: () => useEditor.getState().save === 'saving', isOnline }),
    restore: {
      // A case open in the editor is never replaced under the dentist's hands: it waits until the editor is closed.
      isOpen: (caseId) => useEditor.getState().c?.id === caseId,
      // ...unless it is safe: nothing of its own waiting here and a calm moment, or the dentist said "Update now" (see `mayReplaceOpen`).
      mayReplaceOpen,
      // Change notes: a version this device already holds from the notes is not downloaded again.
      skipKnownVersion: notesActive,
      onOpenReplaced,
      // ...but a removal on the other device (deleted for good, or in the trash) is never held back: the editor lets go and the dentist is told.
      onOpenGone,
      labels: () => ({ fromOtherDevice: i18n.t('drive.restore.versionOther'), replacedHere: i18n.t('drive.restore.versionHere') }),
      onDone: onRestoreDone,
    },
    // The other devices are told when this one has put something into Drive: for each case right after its file is there (its anonymous code and the time of the
    // version), for the library file, and in general for what cannot be named (a deletion note). A time and codes only; never a name or a note.
    onSent: () => tellDriveChanged(),
    onSentCase: (n) => tellDriveChanged({ case: n }),
    onSentLibrary: () => tellDriveChanged({ library: true }),
    // A pass for an edit does not start while the editor is in the middle of saving (it looks again a moment later).
    editorBusy: () => useEditor.getState().save === 'saving',
    // One pass at a time across all open tabs of this dentist. An automatic pass steps aside when another tab is busy; a pass the dentist asked
    // for (the button, "Restore them") waits for that tab to finish, for 20 seconds at most. The lock can never be held for ever: the holder writes a
    // heartbeat, and a holder that went quiet is taken over; a frozen or hidden page lets go (see `passLock.ts`).
    withLock: (fn, opts) =>
      lock.run((signal) => {
        passSignal = signal;
        return fn(signal).finally(() => {
          if (passSignal === signal) passSignal = undefined;
        });
      }, opts),
  });
  set({ status: 'idle' });
  const engine = r.engine;
  // The pulse (another device sent something) asks for a quiet look through this.
  setDriveLook((opts) => engine.lookNow(opts));
  // The instant mirror (the live line) hands a case copy to the same restore code through this; the sending side needs it as well (it mirrors only while Drive is the store).
  setMirrorApplier((file, concurrent) => engine.applyMirror(file, concurrent));
  // Change notes keep their catch-up segments in the same Drive (small files in a folder of their own; see features/syncnotes).
  setNotesSegmentPort(
    provider.putNoteSegment
      ? {
          put: (seg, json) => provider.putNoteSegment!(seg, json),
          list: () => provider.listNoteSegments!(),
          get: (fileId) => provider.getNoteSegment!(fileId),
          remove: (ids) => provider.deleteNoteSegments!(ids),
        }
      : null,
  );
  r.engine.start();
  if (pendingConfirmedRestore) {
    pendingConfirmedRestore = false;
    runConfirmedRestore(r.engine);
  }
}

/** Look at the licence, the owner's switches and the saved connection, and bring the engine and the screens in line. */
export async function reconcileDrive(): Promise<void> {
  const r = current;
  if (!r) return;
  const seq = ++r.seq;
  const stale = () => current !== r || r.seq !== seq;

  if (!driveAvailableNow()) {
    stopEngine(r);
    set({ ...(globalThis as any).__driveIdle ?? {}, ready: true, restoreWanted: restoreWantedNow });
    return;
  }
  let rec = null;
  try {
    rec = await driveAuth.readRecord();
  } catch {
    /* the database is closing */
  }
  if (stale()) return;
  if (!rec) {
    // No connection: a restore that was wanted cannot happen any more.
    stopEngine(r);
    pendingConfirmedRestore = false;
    restoreWantedNow = false;
    set({ ...(globalThis as any).__driveIdle ?? {}, status: 'disconnected', ready: true });
  } else if (rec.revoked) {
    stopEngine(r);
    pendingConfirmedRestore = false;
    restoreWantedNow = false;
    set({ ...(globalThis as any).__driveIdle ?? {}, status: 'error_auth', ready: true, email: rec.email });
  } else {
    startEngine(r);
    set({ ready: true, email: rec.email });
    // A device connected before the account kept a hint: tell the account once (the e-mail must be known; offline tries again at the next start).
    void reportDriveHintOnce(rec.email, r.database);
  }
}

export function startDrive(userId: string): void {
  if (current?.userId === userId) return;
  markStart('signedIn');
  stopDrive();
  const r: Running = { userId, database: db, engine: null, abort: null, lock: null, stopLockWatch: () => undefined, stopWatching: () => undefined, seq: 0 };
  current = r;
  set({ ...(globalThis as any).__driveIdle ?? {}, restoreWanted: restoreWantedNow });

  const unsubs = [
    useSession.subscribe((s, prev) => {
      if (s.licence !== prev.licence) void reconcileDrive();
      if (s.online && !prev.online) void r.engine?.runPass('online');
    }),
    useAppConfig.subscribe((s, prev) => {
      if (s.config?.driveClientId !== prev.config?.driveClientId || s.config?.globalFeatures !== prev.config?.globalFeatures) void reconcileDrive();
    }),
    // A case was opened: if Drive was not looked at in the last 20 seconds, look now (quietly), so a case that is behind updates within seconds.
    useEditor.subscribe((s, prev) => {
      const id = s.c?.id;
      if (id && id !== prev.c?.id) r.engine?.lookNow({ ifOlderThanMs: OPEN_LOOK_MIN_MS, why: 'open_case' });
    }),
    // The editor was closed on a case a newer copy was waiting for: bring it in (after the editor's own save has landed).
    useEditor.subscribe((s, prev) => {
      const was = prev.c?.id;
      if (!was || s.c?.id === was || !r.engine?.heldCases().includes(was)) return;
      setTimeout(() => {
        if (current === r && useEditor.getState().c?.id !== was) {
          // (The case is closed: the copy kept in memory for it is let go; the look brings the newest one.)
          dropHeldFile(r.database, was);
          void r.engine?.checkRestore();
        }
      }, 1_500);
    }),
  ];
  // What the dentist is doing (touching, typing, dragging) decides when an open case may be swapped; and a newer copy that waits for a calm moment is watched.
  unsubs.push(watchActivity(), watchHeldOpenCase(r));
  r.stopWatching = () => unsubs.forEach((u) => u());
  void reconcileDrive();
}

export function stopDrive(): void {
  const r = current;
  if (!r) return;
  current = null;
  backgroundStarted = false;
  if (backgroundRetry !== null) clearTimeout(backgroundRetry);
  backgroundRetry = null;
  pendingConfirmedRestore = false;
  restoreWantedNow = false;
  forced.clear();
  replacedOpenSinceDone = 0;
  resetBeat();
  r.stopWatching();
  stopEngine(r);
  set({ ...(globalThis as any).__driveIdle ?? {} });
}

/* ------------------------------ actions of the store ------------------------------ */

export async function connectDrive(returnTo?: string, opts: { intent?: ConnectIntent } = {}): Promise<void> {
  const clientId = useAppConfig.getState().config?.driveClientId;
  if (!clientId) throw new Error('Google Drive is not set up on this server.');
  // The page is about to be replaced by Google's: save whatever is open in the editor first.
  await useEditor.getState().flush();
  await driveAuth.startConnect(clientId, returnTo, opts);
}

/**
 * The return page calls this once the connection was saved. `restore: true` (from "Your cases are in your Google Drive"): the cases come in at once,
 * without the "Restore them?" question. The account is told which Google e-mail the backup uses, for the dentist's other devices.
 */
export async function afterDriveConnected(email: string | null, opts: { restore?: boolean } = {}): Promise<void> {
  // The return page can finish before the app has started the backup for this dentist: use the open database either way.
  const database = current?.database ?? db;
  await prepareAccount(database, email, Date.now());
  if ((await database.kv.get(KV.tracked)) === undefined) {
    await database.kv.put({ key: KV.tracked, value: Date.now() });
    void trackFeature('drive_backup');
  }
  void reportDriveHint(email, database);
  if (opts.restore) {
    pendingConfirmedRestore = true;
    // Home says "Bringing your cases" from here on, even before the engine has reported anything.
    setRestoreWanted(true);
  }
  await reconcileDrive();
  // A reconnect after an error: clear the sticky state and look at what is waiting right away. The first pass of a new
  // connection also looks at what is already in Drive (a new device gets its cases back).
  const engine = current?.engine;
  if (!engine) return; // the engine of a later start takes the wish (see `startEngine`)
  if (pendingConfirmedRestore) {
    pendingConfirmedRestore = false;
    runConfirmedRestore(engine);
  } else if (!opts.restore) void engine.runNow();
  // (`opts.restore` with the wish already taken: the engine that just started did the confirmed restore itself.)
}

/**
 * Stop backing up on this device. The account keeps saying it uses Google Drive (the dentist's other devices stay connected), and this device is
 * marked as asked so it never pops up "Your cases are in your Google Drive" after a manual disconnect. `forgetAccount`: also clear the account's
 * note, so none of the dentist's other devices is asked any more.
 */
export async function disconnectDrive(opts: { forgetAccount?: boolean } = {}): Promise<void> {
  const r = current;
  if (r) stopEngine(r);
  await driveAuth.disconnect();
  await reconcileDrive();
  await recordMirror(false).catch(() => undefined);
  if (opts.forgetAccount) await clearDriveHint();
}

export async function backupNowDrive(): Promise<void> {
  await current?.engine?.runNow();
}

/** How a finished pass looks to the dentist: plain reasons, never codes. */
function problemOf(phase: string, code: string | null): any {
  switch (phase) {
    case 'paused_offline':
      return code === 'our_server' ? 'ourServer' : 'offline';
    case 'paused_pictures':
      return 'pictures';
    case 'error_auth':
      return 'auth';
    case 'error_full':
      return 'full';
    case 'error':
      return code === 'rate_limited' ? 'busy' : code === 'server' ? 'server' : code === 'timeout' ? 'timeout' : code === 'our_server_timeout' ? 'ourServer' : code === 'busy_elsewhere' ? 'tabBusy' : code === 'some_cases_failed' ? 'some' : 'unknown';
    default:
      return null;
  }
}

/**
 * "Sync now": ONE full pass right now, started by the dentist: what is new in Drive comes in (no question asked), then what is new
 * here goes up. It uses the engine's own pass, so it never runs next to another one (the lock), a sign-in problem is retried, and
 * it clears a problem that was waiting for its next try. Resolves with how it ended; the same answer is kept in the store.
 */
export async function syncNowDrive(): Promise<any> {
  const engine = current?.engine;
  if (!engine) return undefined;
  syncingByHand = true;
  let result: any;
  try {
    manualSummary = null;
    await engine.restoreNow();
    const at = Date.now();
    const st = engine.status();
    const problem = problemOf(st.phase, st.lastError);
    const summary = lastManualSummary();
    result = problem ? { kind: 'error', reason: problem, at } : summary && summary.restored > 0 ? { kind: 'arrived', count: summary.restored, at } : { kind: 'up_to_date', at };
  } catch {
    result = { kind: 'error', reason: 'unknown', at: Date.now() };
  } finally {
    syncingByHand = false;
  }
  if (current?.engine === engine) set({ lastSync: result });
  return result;
}

/** "Restore from Google Drive": the same pass as the automatic one, without asking. Resolves with what it did. */
export async function restoreNowDrive(): Promise<RestoreSummary | undefined> {
  const engine = current?.engine;
  if (!engine) return undefined;
  manualSummary = null;
  await engine.restoreNow();
  return manualSummary ?? undefined;
}
