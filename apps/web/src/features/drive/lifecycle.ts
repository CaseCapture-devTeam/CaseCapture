import i18n from '@/i18n';
import { useEditor, useSettings } from '@/app/stores';
import { reloadLibraryStores } from '@/app/libraryReload';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { trackFeature } from '@/features/sync/caseEvents';
import { db, type CaseCaptureDB } from '@/storage/db';
import { confirmDialog, toast } from '@/ui/overlays';
import { driveAuth, type ConnectIntent } from './auth';
import { clearDriveHint, reportDriveHint, reportDriveHintOnce } from './account';
import { recordMirror } from './offer';
import { KV, createKvIdCache, prepareAccount } from './bookkeeping';
import { driveAvailableNow } from './available';
import { createDriveEngine, type DriveEngine, type EngineStatus, type RestoreSummary } from './engine';
import { setExportSource } from './exports';
import { downloadPendingInBackground, setFullPhotoSource } from './fullPhotos';
import { GoogleDriveProvider } from './google';
import { browserFastCheck, isSyncMode, type DriveSyncMode } from './fastCheck';
import { DRIVE_IDLE, useDrive, type DriveSyncProblem, type DriveSyncResult } from './store';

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
  stopWatching: () => void;
  /** Bumped by every reconcile so an older, slower one cannot overwrite a newer answer. */
  seq: number;
}

let current: Running | null = null;

const set = useDrive.setState;

function fromEngine(s: EngineStatus) {
  set({
    status: s.phase,
    lastBackupAt: s.lastBackupAt,
    pendingCount: s.pending,
    progress: s.progress,
    lastError: s.lastError,
    restore: s.restore,
    tidy: s.tidy,
    lastRestoreAt: s.lastRestoreAt,
    restoreOffer: s.restoreOffer,
    restoreHeld: s.restoreHeld,
    restoreUnreadable: s.restoreUnreadable,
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

function onRestoreDone(s: RestoreSummary) {
  if (s.manual) manualSummary = s;
  if (s.libraryChanged) reloadLibraryStores();
  if (s.restored > 0 && !syncingByHand) toast(i18n.t('drive.restore.arrived', { count: s.restored }), { tone: 'ok' });
  if (s.offered !== null) void askToRestore(s.offered);
  // Full-size pictures are fetched slowly in the background, for a few recent cases (bounded; the editor fetches what it opens).
  if (s.offered === null && (s.restored > 0 || !backgroundStarted)) {
    backgroundStarted = true;
    void downloadPendingInBackground({ skip: (id) => useEditor.getState().c?.id === id });
  }
}

/** The dentist's choice for "Keep my devices in step" (anything unknown counts as Standard). */
function currentSyncMode(): DriveSyncMode {
  const m = useSettings.getState().driveSyncMode;
  return isSyncMode(m) ? m : 'standard';
}

function stopEngine(r: Running) {
  setFullPhotoSource(null);
  setExportSource(null);
  r.engine?.stop();
  r.abort?.abort();
  r.engine = null;
  r.abort = null;
}

function startEngine(r: Running) {
  if (r.engine) return;
  const abort = new AbortController();
  const provider = new GoogleDriveProvider({
    getToken: () => driveAuth.getAccessToken(),
    cache: createKvIdCache(r.database),
    signal: abort.signal,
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
  // Where the full-size pictures of restored cases come from, for as long as Drive is connected.
  setFullPhotoSource({ provider, db: r.database, isOnline, refreshAuth });
  // The same connection saves exported files to Drive when the dentist chooses (see exports.ts).
  setExportSource({ provider, db: r.database, isOnline, refreshAuth });
  r.engine = createDriveEngine({
    db: r.database,
    provider,
    refreshAuth,
    now: () => Date.now(),
    isOnline,
    onStatus: fromEngine,
    // "Keep my devices in step: Faster" (the dentist's setting): also look at Drive about every minute while it is a good moment.
    fast: browserFastCheck({ mode: currentSyncMode, unsavedTyping: () => useEditor.getState().save === 'saving', isOnline }),
    restore: {
      // A case open in the editor is never replaced under the dentist's hands: it waits until the editor is closed.
      isOpen: (caseId) => useEditor.getState().c?.id === caseId,
      labels: () => ({ fromOtherDevice: i18n.t('drive.restore.versionOther'), replacedHere: i18n.t('drive.restore.versionHere') }),
      onDone: onRestoreDone,
    },
    // One pass at a time across all open tabs of this dentist. An automatic pass steps aside when another tab is busy; a pass the
    // dentist asked for (the button, "Restore them") waits for that tab to finish instead of silently doing nothing.
    withLock: locks
      ? (fn, opts) =>
          locks.request(`cc-drive-${r.userId}`, opts?.wait ? {} : { ifAvailable: true }, async (lock) => (lock ? await fn() : undefined)) as Promise<Awaited<ReturnType<typeof fn>> | undefined>
      : undefined,
  });
  set({ status: 'idle' });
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
    set({ ...DRIVE_IDLE, ready: true, restoreWanted: restoreWantedNow });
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
    set({ ...DRIVE_IDLE, status: 'disconnected', ready: true });
  } else if (rec.revoked) {
    stopEngine(r);
    pendingConfirmedRestore = false;
    restoreWantedNow = false;
    set({ ...DRIVE_IDLE, status: 'error_auth', ready: true, email: rec.email });
  } else {
    startEngine(r);
    set({ ready: true, email: rec.email });
    // A device connected before the account kept a hint: tell the account once (the e-mail must be known; offline tries again at the next start).
    void reportDriveHintOnce(rec.email, r.database);
  }
}

export function startDrive(userId: string): void {
  if (current?.userId === userId) return;
  stopDrive();
  const r: Running = { userId, database: db, engine: null, abort: null, stopWatching: () => undefined, seq: 0 };
  current = r;
  set({ ...DRIVE_IDLE, restoreWanted: restoreWantedNow });

  const unsubs = [
    useSession.subscribe((s, prev) => {
      if (s.licence !== prev.licence) void reconcileDrive();
      if (s.online && !prev.online) void r.engine?.runPass();
    }),
    useAppConfig.subscribe((s, prev) => {
      if (s.config?.driveClientId !== prev.config?.driveClientId || s.config?.globalFeatures !== prev.config?.globalFeatures) void reconcileDrive();
    }),
    // The editor was closed on a case a newer copy was waiting for: bring it in (after the editor's own save has landed).
    useEditor.subscribe((s, prev) => {
      const was = prev.c?.id;
      if (!was || s.c?.id === was || !r.engine?.heldCases().includes(was)) return;
      setTimeout(() => {
        if (current === r && useEditor.getState().c?.id !== was) void r.engine?.checkRestore();
      }, 1_500);
    }),
  ];
  r.stopWatching = () => unsubs.forEach((u) => u());
  void reconcileDrive();
}

export function stopDrive(): void {
  const r = current;
  if (!r) return;
  current = null;
  backgroundStarted = false;
  pendingConfirmedRestore = false;
  restoreWantedNow = false;
  r.stopWatching();
  stopEngine(r);
  set({ ...DRIVE_IDLE });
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
function problemOf(phase: string, code: string | null): DriveSyncProblem | null {
  switch (phase) {
    case 'paused_offline':
      return 'offline';
    case 'paused_pictures':
      return 'pictures';
    case 'error_auth':
      return 'auth';
    case 'error_full':
      return 'full';
    case 'error':
      return code === 'rate_limited' ? 'busy' : code === 'server' ? 'server' : code === 'some_cases_failed' ? 'some' : 'unknown';
    default:
      return null;
  }
}

/**
 * "Sync now": ONE full pass right now, started by the dentist: what is new in Drive comes in (no question asked), then what is new
 * here goes up. It uses the engine's own pass, so it never runs next to another one (the lock), a sign-in problem is retried, and
 * it clears a problem that was waiting for its next try. Resolves with how it ended; the same answer is kept in the store.
 */
export async function syncNowDrive(): Promise<DriveSyncResult | undefined> {
  const engine = current?.engine;
  if (!engine) return undefined;
  syncingByHand = true;
  let result: DriveSyncResult;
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
