import type { CaseCaptureDB } from '@/storage/db';
import { readLibraryData } from '@/storage/backup';
import { photoStamp } from '@/storage/merge';
import type { PhotoRecord } from '@/domain/types';
import { KV, resetDriveBookkeeping } from './bookkeeping';
import { AuthExpired, Cancelled, Offline, QuotaExceeded, RateLimited, ServerError, type BackupProvider } from './provider';
import { caseBackupFile, libraryBackupFile, photoSignature, sha256Hex } from './serialize';

/**
 * Automatic backup to the provider (Google Drive). No queue: what is waiting is worked out from the data itself.
 *  - a case is waiting while `updatedAt > (driveSyncedAt ?? 0)`;
 *  - a photo while `(updatedAt ?? createdAt) > (driveSyncedAt ?? 0)` or it has no `driveFileId` (a photo whose full image is
 *    not on this device yet, `pending`, is never uploaded: only the real image is);
 *  - a deletion note while it is newer than `drive.lastTombstoneAt`;
 *  - the library file while its hash differs from the one last uploaded.
 * Per case the order is: pictures (thumbnail, then full image) first, the case file LAST, then the stamp. The stamp is
 * written only if the case did not change meanwhile, so an edit during an upload simply stays waiting. A crash anywhere
 * leaves the case waiting, and the next pass repeats only what is missing (uploads are idempotent: no duplicates).
 */

export type EnginePhase = 'idle' | 'backing_up' | 'paused_offline' | 'error_auth' | 'error_full' | 'error';

export interface EngineStatus {
  phase: EnginePhase;
  /** Cases waiting (plus deletion notes and the library file when they are waiting too). */
  pending: number;
  /** While backing up cases: how many of how many. */
  progress: { done: number; total: number } | null;
  lastBackupAt: number | null;
  /** A short code (never patient data) of the last problem: 'offline', 'rate_limited', 'server', 'some_cases_failed'… */
  lastError: string | null;
  nextRetryAt: number | null;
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
  /** Runs `fn` while holding a lock shared by every tab of this dentist; resolves undefined when another tab holds it. */
  withLock?: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
  /** Listen to the browser (online, tab hidden). Off in tests that drive passes by hand. */
  listen?: boolean;
}

export interface DriveEngine {
  start(): void;
  stop(): void;
  /** "Back up now": clears a paused or error state and runs one pass. Resolves when it ends. */
  runNow(): Promise<void>;
  /** Run a pass (once) after `ms`. */
  schedule(ms: number): void;
  status(): EngineStatus;
  /** Re-count what is waiting (cheap), e.g. while offline. */
  refreshPending(): Promise<void>;
  /** Run a pass now if nothing is running; resolves when the running or new pass ends. */
  runPass(): Promise<void>;
}

export const AFTER_ACTIVITY_MS = 5_000;
export const EVERY_MS = 5 * 60 * 1000;
const START_DELAY_MS = 1_500;
const BACKOFF_BASE_MS = 5_000;
const BACKOFF_MAX_MS = 15 * 60 * 1000;

const isDriveOnly = (mods: Record<string, unknown>) => Object.keys(mods).length > 0 && Object.keys(mods).every((k) => k.startsWith('drive'));

/** Run `fn` over `items`, at most `limit` at a time; the first failure stops starting new ones and is rethrown. */
async function mapLimit<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failed: { error: unknown } | null = null;
  const worker = async () => {
    while (!failed && next < items.length) {
      const item = items[next++]!;
      try {
        await fn(item);
      } catch (error) {
        failed ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failed) throw (failed as { error: unknown }).error;
}

/** A refused request that retrying cannot fix (the provider said no to this very case). */
const isPermanent = (e: unknown): boolean => e instanceof ServerError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;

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
  let sticky: 'error_auth' | 'error_full' | null = null;
  let failures = 0;
  let rootChecked = false;
  let timer: unknown = null;
  let interval: unknown = null;
  const unsubs: (() => void)[] = [];

  let st: EngineStatus = { phase: 'idle', pending: 0, progress: null, lastBackupAt: null, lastError: null, nextRetryAt: null };
  const emit = (patch: Partial<EngineStatus>) => {
    st = { ...st, ...patch };
    deps.onStatus(st);
  };
  const check = () => {
    if (stopped) throw new Cancelled('Stopped.');
  };

  /* ------------------------------ what is waiting ------------------------------ */

  async function waiting() {
    const cases = await db.cases.toArray();
    const ids = new Set(cases.filter((c) => c.updatedAt > (c.driveSyncedAt ?? 0)).map((c) => c.id));
    const known = new Set(cases.map((c) => c.id));
    // A photo can be waiting while its case is not (e.g. restored from a file): that case is worked on too.
    await db.photos.each((p) => {
      if (p.pending || !known.has(p.caseId)) return;
      if (photoStamp(p) > (p.driveSyncedAt ?? 0) || !p.driveFileId) ids.add(p.caseId);
    });
    const lastTomb = ((await db.kv.get(KV.lastTombstoneAt))?.value as number | undefined) ?? 0;
    const tombstones = await db.tombstones.where('at').above(lastTomb).sortBy('at');
    const library = await libraryState();
    return { caseIds: [...ids], tombstones, library };
  }

  async function libraryState() {
    const data = await readLibraryData();
    const hash = await sha256Hex(JSON.stringify(data));
    const uploaded = (await db.kv.get(KV.libraryHash))?.value as string | undefined;
    return { data, hash, changed: hash !== uploaded };
  }

  async function countPending(): Promise<number> {
    const w = await waiting();
    return w.caseIds.length + w.tombstones.length + (w.library.changed ? 1 : 0);
  }

  async function refreshPending() {
    if (stopped) return;
    try {
      const pending = await countPending();
      if (!stopped) emit({ pending });
    } catch {
      /* the database may be closing */
    }
  }

  /* ------------------------------ the work ------------------------------ */

  async function pushTombstones(rows: Awaited<ReturnType<typeof waiting>>['tombstones']) {
    for (const t of rows) {
      check();
      if (t.kind === 'case') await provider.markDeleted(t.caseId, t.at);
      else await provider.deletePhoto(t.caseId, t.refId);
    }
    if (rows.length) await db.kv.put({ key: KV.lastTombstoneAt, value: Math.max(...rows.map((r) => r.at)) });
  }

  async function backUpCase(caseId: string): Promise<void> {
    const row = await db.cases.get(caseId);
    if (!row) return;
    const readAt = row.updatedAt;
    const photos = await db.photos.where('caseId').equals(caseId).toArray();
    const stamps = new Map(photos.map((p) => [p.id, photoStamp(p)]));

    // 1. Pictures first. Never the full image of a photo that is only a placeholder (`pending`).
    await mapLimit(
      photos.filter((p) => !p.pending),
      concurrency,
      async (p) => {
        check();
        const sig = photoSignature(p);
        if (p.driveFileId && p.driveSig === sig) return;
        await provider.putPhoto(caseId, p.id, 'thumb', p.thumb, p.thumb.type || 'image/jpeg');
        check();
        const res = await provider.putPhoto(caseId, p.id, 'full', p.blob, p.mime, { fileId: p.driveFileId });
        await db.photos
          .where('id')
          .equals(p.id)
          .modify((r: PhotoRecord) => {
            r.driveFileId = res.fileId;
            // Only claim the pictures are in Drive if they are still the ones that were sent.
            if (photoSignature(r) === sig) r.driveSig = sig;
          });
      },
    );

    // 2. The case file LAST: once it is there, a restore finds a complete case.
    check();
    const json = JSON.stringify(caseBackupFile(row, photos, deps.now()));
    const { folderId } = await provider.putCase(caseId, json, { updatedAt: readAt }, { folderId: row.driveFolderId });

    // 3. Stamp it, but only what did not change while we worked.
    await db.transaction('rw', db.cases, db.photos, async () => {
      await db.cases
        .where('id')
        .equals(caseId)
        .modify((c) => {
          c.driveFolderId = folderId;
          if (c.updatedAt === readAt) c.driveSyncedAt = readAt;
        });
      for (const [id, stamp] of stamps) {
        await db.photos
          .where('id')
          .equals(id)
          .modify((p: PhotoRecord) => {
            if (photoStamp(p) === stamp) p.driveSyncedAt = stamp;
          });
      }
    });
  }

  async function work(): Promise<{ failed: number }> {
    if (!rootChecked) {
      const { created } = await provider.ensureRoot();
      if (created) {
        // The backup folder is new (first time, or the dentist deleted it): nothing counts as backed up any more.
        await resetDriveBookkeeping(db, deps.now());
      }
      rootChecked = true;
    }
    check();
    const w = await waiting();
    const total = w.caseIds.length;
    let done = 0;
    let failed = 0;
    emit({ pending: total + w.tombstones.length + (w.library.changed ? 1 : 0), progress: total > 0 ? { done, total } : null });

    await pushTombstones(w.tombstones);
    for (const caseId of w.caseIds) {
      check();
      try {
        await backUpCase(caseId);
      } catch (e) {
        // One case the provider refuses for good must not hold up the others (it is retried on later passes).
        if (!isPermanent(e)) throw e;
        failed++;
      }
      done++;
      emit({ progress: { done, total }, pending: Math.max(0, total - done) + (w.library.changed ? 1 : 0) });
    }

    check();
    const lib = await libraryState();
    if (lib.changed) {
      await provider.putLibrary(JSON.stringify(libraryBackupFile(lib.data, deps.now())));
      await db.kv.put({ key: KV.libraryHash, value: lib.hash });
    }
    return { failed };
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
      emit({ phase: 'error_auth', progress: null, lastError: 'auth', nextRetryAt: null });
      return;
    }
    if (e instanceof QuotaExceeded) {
      sticky = 'error_full';
      emit({ phase: 'error_full', progress: null, lastError: 'full', nextRetryAt: null });
      return;
    }
    const delay = backoffDelay(e);
    failures++;
    const offline = e instanceof Offline;
    emit({
      phase: offline ? 'paused_offline' : 'error',
      progress: null,
      lastError: offline ? 'offline' : e instanceof RateLimited ? 'rate_limited' : e instanceof ServerError ? 'server' : 'unknown',
      nextRetryAt: deps.now() + delay,
    });
    schedule(delay);
  }

  async function pass(): Promise<void> {
    if (stopped || !started || sticky) return;
    if (!deps.isOnline()) {
      emit({ phase: 'paused_offline', progress: null, lastError: 'offline' });
      return;
    }
    emit({ phase: 'backing_up', lastError: null, nextRetryAt: null });
    try {
      let outcome: { failed: number } | undefined;
      const locked = await (deps.withLock ?? ((fn) => fn()))(async () => {
        for (let attempt = 0; ; attempt++) {
          try {
            outcome = await work();
            return true;
          } catch (e) {
            // One renewal of the sign-in, then once more; a second refusal means the dentist must connect again.
            if (e instanceof AuthExpired && attempt === 0) {
              await deps.refreshAuth();
              continue;
            }
            throw e;
          }
        }
      });
      check();
      if (!locked) {
        // Another tab is backing up right now.
        emit({ phase: 'idle', progress: null });
        return;
      }
      if (outcome && outcome.failed > 0) {
        fail(new ServerError('Some cases were refused.', 400));
        emit({ lastError: 'some_cases_failed' });
        await refreshPending();
        return;
      }
      failures = 0;
      const at = deps.now();
      await db.kv.put({ key: KV.lastBackupAt, value: at });
      emit({ phase: 'idle', progress: null, lastBackupAt: at, lastError: null, nextRetryAt: null });
      await refreshPending();
    } catch (e) {
      fail(e);
      await refreshPending();
    }
  }

  function runPass(): Promise<void> {
    if (running) {
      rerun = true;
      return running;
    }
    running = pass().finally(() => {
      running = null;
      // Something changed while we were busy: look again soon.
      if (rerun && !stopped) {
        rerun = false;
        schedule(AFTER_ACTIVITY_MS);
      }
    });
    return running;
  }

  function schedule(ms: number) {
    if (stopped) return;
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      void runPass();
    }, ms);
  }

  /* ------------------------------ triggers ------------------------------ */

  function onChange() {
    if (stopped) return;
    void refreshPendingSoon();
    if (!sticky) schedule(AFTER_ACTIVITY_MS);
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
      void db.kv.get(KV.lastBackupAt).then((r) => {
        if (!stopped && typeof r?.value === 'number') emit({ lastBackupAt: r.value });
      });
      hookTable(db.cases, ['creating', 'updating']);
      hookTable(db.photos, ['creating', 'updating', 'deleting']);
      hookTable(db.tombstones, ['creating']);
      interval = setInterval(() => {
        if (!sticky && deps.isOnline()) void runPass();
      }, EVERY_MS);
      if (deps.listen !== false && typeof window !== 'undefined') {
        const onOnline = () => {
          if (!sticky) void runPass();
        };
        const onVisibility = () => {
          if (document.visibilityState === 'hidden' && !sticky) void runPass();
        };
        window.addEventListener('online', onOnline);
        document.addEventListener('visibilitychange', onVisibility);
        unsubs.push(() => window.removeEventListener('online', onOnline), () => document.removeEventListener('visibilitychange', onVisibility));
      }
      void refreshPending();
      schedule(START_DELAY_MS);
    },

    stop() {
      stopped = true;
      started = false;
      if (timer !== null) clearTimer(timer);
      if (countTimer !== null) clearTimer(countTimer);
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
      return runPass();
    },

    schedule,
    runPass,
    status: () => st,
    refreshPending,
  };
}
