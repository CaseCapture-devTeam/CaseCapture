import { useEditor } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { trackFeature } from '@/features/sync/caseEvents';
import { db, type CaseCaptureDB } from '@/storage/db';
import { driveAuth } from './auth';
import { KV, createKvIdCache, prepareAccount } from './bookkeeping';
import { driveAvailableNow } from './available';
import { createDriveEngine, type DriveEngine, type EngineStatus } from './engine';
import { GoogleDriveProvider } from './google';
import { DRIVE_IDLE, useDrive } from './store';

/**
 * Starts and stops the Drive backup together with the signed-in dentist (one engine per dentist, like the usage sync): called
 * from `loadUserState` / `resetUserState`. It watches the licence, the owner's switches and the connection, and keeps the
 * engine running only while Drive backup is available AND connected.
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
  set({ status: s.phase, lastBackupAt: s.lastBackupAt, pendingCount: s.pending, progress: s.progress, lastError: s.lastError });
}

function stopEngine(r: Running) {
  r.engine?.stop();
  r.abort?.abort();
  r.engine = null;
  r.abort = null;
}

function startEngine(r: Running) {
  if (r.engine) return;
  const abort = new AbortController();
  const provider = new GoogleDriveProvider({ getToken: () => driveAuth.getAccessToken(), cache: createKvIdCache(r.database), signal: abort.signal });
  const locks = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { locks?: LockManager }).locks;
  r.abort = abort;
  r.engine = createDriveEngine({
    db: r.database,
    provider,
    refreshAuth: () => driveAuth.getAccessToken({ force: true }),
    now: () => Date.now(),
    isOnline: () => navigator.onLine !== false && useSession.getState().online,
    onStatus: fromEngine,
    // One pass at a time across all open tabs of this dentist.
    withLock: locks
      ? (fn) => locks.request(`cc-drive-${r.userId}`, { ifAvailable: true }, async (lock) => (lock ? await fn() : undefined)) as Promise<Awaited<ReturnType<typeof fn>> | undefined>
      : undefined,
  });
  set({ status: 'idle' });
  r.engine.start();
}

/** Look at the licence, the owner's switches and the saved connection, and bring the engine and the screens in line. */
export async function reconcileDrive(): Promise<void> {
  const r = current;
  if (!r) return;
  const seq = ++r.seq;
  const stale = () => current !== r || r.seq !== seq;

  if (!driveAvailableNow()) {
    stopEngine(r);
    set({ ...DRIVE_IDLE, ready: true });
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
    stopEngine(r);
    set({ ...DRIVE_IDLE, status: 'disconnected', ready: true });
  } else if (rec.revoked) {
    stopEngine(r);
    set({ ...DRIVE_IDLE, status: 'error_auth', ready: true, email: rec.email });
  } else {
    startEngine(r);
    set({ ready: true, email: rec.email });
  }
}

export function startDrive(userId: string): void {
  if (current?.userId === userId) return;
  stopDrive();
  const r: Running = { userId, database: db, engine: null, abort: null, stopWatching: () => undefined, seq: 0 };
  current = r;
  set({ ...DRIVE_IDLE });

  const unsubs = [
    useSession.subscribe((s, prev) => {
      if (s.licence !== prev.licence) void reconcileDrive();
      if (s.online && !prev.online) void r.engine?.runPass();
    }),
    useAppConfig.subscribe((s, prev) => {
      if (s.config?.driveClientId !== prev.config?.driveClientId || s.config?.globalFeatures !== prev.config?.globalFeatures) void reconcileDrive();
    }),
  ];
  r.stopWatching = () => unsubs.forEach((u) => u());
  void reconcileDrive();
}

export function stopDrive(): void {
  const r = current;
  if (!r) return;
  current = null;
  r.stopWatching();
  stopEngine(r);
  set({ ...DRIVE_IDLE });
}

/* ------------------------------ actions of the store ------------------------------ */

export async function connectDrive(returnTo?: string): Promise<void> {
  const clientId = useAppConfig.getState().config?.driveClientId;
  if (!clientId) throw new Error('Google Drive is not set up on this server.');
  // The page is about to be replaced by Google's: save whatever is open in the editor first.
  await useEditor.getState().flush();
  await driveAuth.startConnect(clientId, returnTo);
}

/** The return page calls this once the connection was saved. */
export async function afterDriveConnected(email: string | null): Promise<void> {
  // The return page can finish before the app has started the backup for this dentist: use the open database either way.
  const database = current?.database ?? db;
  await prepareAccount(database, email, Date.now());
  if ((await database.kv.get(KV.tracked)) === undefined) {
    await database.kv.put({ key: KV.tracked, value: Date.now() });
    void trackFeature('drive_backup');
  }
  await reconcileDrive();
  // A reconnect after an error: clear the sticky state and look at what is waiting right away.
  void current?.engine?.runNow();
}

export async function disconnectDrive(): Promise<void> {
  const r = current;
  if (r) stopEngine(r);
  await driveAuth.disconnect();
  await reconcileDrive();
}

export async function backupNowDrive(): Promise<void> {
  await current?.engine?.runNow();
}
