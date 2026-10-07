import { db, kvGet, kvSet } from '@/storage/db';
import { MY_TOOTH_OPTIONS_KEY, hasMyToothOptions, parseMyToothOptions } from '@/features/specialties/widgets/toothOptionsConfig';
import { mergeLibraryData, type LibraryData } from '@/storage/backup';
import { postAccount } from '@/app/crossTab';
import { reloadLibraryStores } from '@/app/libraryReload';
import { isApiError } from '@/features/auth/api';
import { useDrive } from '@/features/drive/store';
import { onPrefsAnswer } from '@/features/prefs/sync';
import { libraryApi } from './api';
import { setLibraryChangeHandler, type LibraryChangeKind } from './changes';
import { buildLibraryPayload, hashLibrary, isEmptyLibrary, type LibraryRows } from './payload';

/**
 * Keeps the dentist's library (their own templates, their own tooth-chart options, the chips the app learned they use, the photo-sorting corrections) the same on every device,
 * through ONE file kept by our server (see `payload.ts` for exactly what may be in it: never a patient's word, name or picture, and never a word
 * the dentist typed themselves). The tooth-chart options are one small section that is kept or replaced as a whole: the copy with the newer time wins
 * on every device (a device that has one when the file has none or an older one pushes it). One engine per signed-in dentist, started and stopped together with the pulse.
 *
 * Reading: at start, and whenever the account says the file changed (the preferences answer or the pulse shows a different fingerprint), the
 * file is read (the server answers "nothing new" if this device already merged it) and merged into the on-device database with the SAME rules
 * the Google Drive library uses (`mergeLibraryData`, one function for both): a template with the newer change time wins, a learned value that is
 * missing here is added (one that exists here is left as it is), a pair keeps the higher count, a correction is added when it is new.
 *
 * Writing: a saved or deleted template is sent about 5 seconds later, learning (a chip used, a correction) about a minute later, and a change that
 * is still waiting when the tab is hidden is sent at once. The file is built again from the database each time and compared with the one last sent
 * or merged: an unchanged file is NEVER sent (every save wakes every other device). The save carries the fingerprint it was merged into
 * (`If-Match`): when another device saved in between the server says 412, the new file is read, merged and the save is tried once more.
 *
 * It never runs while a Google Drive restore is bringing in cases (it waits until that ends), and waits for the internet when offline.
 */

export const STATE_KEY = 'mirror.library';
/** After a template is saved or deleted. */
export const TEMPLATE_PUSH_MS = 5_000;
/** After learning (a chip used, a photo corrected). Not extended by further changes: a busy dentist still gets a save every minute. */
export const LEARNING_PUSH_MS = 60_000;
/** After a failed attempt (server asleep, too many requests) while a change is waiting. */
export const RETRY_MS = 60_000;

/** This device's notes (device-only: `mirror.*` keys never travel in a backup). */
export interface LibraryState {
  /** The fingerprint (ETag) of the server file this device last merged or wrote; null = never. */
  sha: string | null;
  /** The fingerprint of OUR OWN canonical form of the file the server is known to hold (what we last sent, or what we saw when we read it). */
  sentHash: string | null;
}
const emptyState = (): LibraryState => ({ sha: null, sentHash: null });

type Mode = 'start' | 'pull' | 'push';

interface Running {
  gen: number;
  userId: string;
  chain: Promise<unknown>;
  /** A change is waiting to be sent. */
  wish: boolean;
  /** The file was read (or found missing) at least once in this session: a save without ever reading it could overwrite a file we have not seen. */
  pulledOnce: boolean;
  pullQueued: boolean;
  templateTimer: ReturnType<typeof setTimeout> | null;
  learningTimer: ReturnType<typeof setTimeout> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  /** What this tab believes the server holds (to tell, from a preferences answer, whether the file changed). */
  sha: string | null;
  cleanup: () => void;
}

let gen = 0;
let running: Running | null = null;

const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;
/** Offline, or a Google Drive restore is bringing in cases: do nothing now, the wish stays. */
const blocked = () => !isOnline() || useDrive.getState().status === 'restoring';

async function readState(): Promise<LibraryState> {
  const raw = await kvGet<Partial<LibraryState> | null>(STATE_KEY, null).catch(() => null);
  return { sha: typeof raw?.sha === 'string' ? raw.sha : null, sentHash: typeof raw?.sentHash === 'string' ? raw.sentHash : null };
}

async function writeState(r: Running, state: LibraryState): Promise<void> {
  r.sha = state.sha;
  await kvSet(STATE_KEY, state).catch(() => undefined);
}

async function readRows(): Promise<LibraryRows> {
  const [templates, learned, pairs, corrections, tooth] = await Promise.all([db.templates.toArray(), db.learned.toArray(), db.pairs.toArray(), db.corrections.toArray(), kvGet<unknown>(MY_TOOTH_OPTIONS_KEY, null)]);
  const toothOptions = parseMyToothOptions(tooth);
  return { templates, learned, pairs, corrections, toothOptions: hasMyToothOptions(toothOptions) ? toothOptions : null };
}

type PullResult = { kind: 'blocked' } | { kind: 'unchanged' } | { kind: 'none' } | { kind: 'merged'; changed: boolean; serverHash: string | null };

/** Read the file and merge it into the database (no saving). */
async function pullMerge(r: Running): Promise<PullResult> {
  if (blocked()) return { kind: 'blocked' };
  const state = await readState();
  const res = await libraryApi.get(state.sha);
  if (running !== r) return { kind: 'blocked' };
  r.pulledOnce = true;
  if (res.kind === 'unchanged') return { kind: 'unchanged' };
  if (res.kind === 'none') {
    // The account has no file (never saved, or removed): whatever we remembered about it is void; our rows seed it.
    if (state.sha !== null || state.sentHash !== null) await writeState(r, emptyState());
    return { kind: 'none' };
  }
  // The same filter as for sending: a value the dentist typed (from an old or foreign file) is not taken in either.
  const filtered = buildLibraryPayload(res.library as unknown as LibraryRows);
  let changed = false;
  if (filtered) {
    const data: LibraryData = {
      templates: filtered.templates as unknown as LibraryData['templates'],
      learned: filtered.learned,
      pairs: filtered.pairs,
      corrections: filtered.corrections as unknown as LibraryData['corrections'],
      // the dentist's tooth-chart options: the newer copy wins as a whole (the same rule as a restore from a backup)
      kv: filtered.toothOptions ? [{ key: MY_TOOTH_OPTIONS_KEY, value: filtered.toothOptions }] : [],
    };
    const written = await db.transaction('rw', [db.learned, db.pairs, db.corrections, db.kv, db.templates], () => mergeLibraryData(data, db));
    changed = written > 0;
  }
  if (running !== r) return { kind: 'blocked' };
  await writeState(r, { ...(await readState()), sha: res.sha256 });
  if (changed) {
    reloadLibraryStores({ settings: false });
    postAccount('library');
  }
  return { kind: 'merged', changed, serverHash: filtered ? await hashLibrary(filtered) : null };
}

/** Build the file from the database and send it, unless it is the one the server already holds. */
async function pushStep(r: Running, serverHash: string | null, retried = false): Promise<void> {
  if (blocked()) return;
  const payload = buildLibraryPayload(await readRows());
  if (!payload) {
    r.wish = false;
    return;
  }
  const hash = await hashLibrary(payload);
  const state = await readState();
  if (serverHash !== null && hash === serverHash) {
    // We just read exactly this: nothing to say.
    if (state.sentHash !== hash) await writeState(r, { ...state, sentHash: hash });
    r.wish = false;
    return;
  }
  if (hash === state.sentHash || (state.sha === null && isEmptyLibrary(payload))) {
    r.wish = false;
    return;
  }
  try {
    const fp = await libraryApi.put(payload, state.sha);
    if (running !== r) return;
    await writeState(r, { sha: fp.sha256, sentHash: hash });
    r.wish = false;
  } catch (e) {
    if (!(isApiError(e) && e.status === 412) || retried) throw e;
    // Another device saved in between: read its file, merge, build again, try once more.
    const pulled = await pullMerge(r);
    if (running !== r || pulled.kind === 'blocked') return;
    await pushStep(r, pulled.kind === 'merged' ? pulled.serverHash : null, true);
  }
}

async function runStep(r: Running, mode: Mode): Promise<void> {
  if (blocked()) return;
  let pulled: PullResult = { kind: 'unchanged' };
  if (mode !== 'push' || !r.pulledOnce) {
    pulled = await pullMerge(r);
    if (running !== r || pulled.kind === 'blocked') return;
  }
  // After a read: save when something was merged (the file may lack rows we have) or the server has no file; at start always look
  // (a change from the last session may never have been sent); otherwise only for a waiting change.
  const evaluate = mode === 'start' || r.wish || pulled.kind === 'merged' || pulled.kind === 'none';
  if (evaluate) await pushStep(r, pulled.kind === 'merged' ? pulled.serverHash : null);
}

function scheduleRetry(r: Running) {
  if (r.retryTimer) return;
  r.retryTimer = setTimeout(() => {
    r.retryTimer = null;
    void enqueue(r, 'start');
  }, RETRY_MS);
}

/** Run the steps one after another. Never rejects. */
function enqueue(r: Running, mode: Mode): Promise<void> {
  if (mode === 'pull') {
    if (r.pullQueued) return r.chain as Promise<void>;
    r.pullQueued = true;
  }
  const next = r.chain.then(async () => {
    if (mode === 'pull') r.pullQueued = false;
    if (running !== r) return;
    try {
      await runStep(r, mode);
    } catch (e) {
      // Offline, server asleep, too many requests: the wish stays and a later chance tries again.
      if (!isApiError(e) || e.code !== 'offline') console.warn('Could not sync the library', e instanceof Error ? e.message : e);
      if (r.wish || mode === 'start') scheduleRetry(r);
    }
  });
  r.chain = next;
  return next;
}

function noteChange(r: Running, kind: LibraryChangeKind) {
  r.wish = true;
  const fire = () => {
    void enqueue(r, 'push');
  };
  if (kind === 'template' || kind === 'toothOptions') {
    if (r.templateTimer) clearTimeout(r.templateTimer);
    r.templateTimer = setTimeout(() => {
      r.templateTimer = null;
      fire();
    }, TEMPLATE_PUSH_MS);
  } else if (!r.learningTimer) {
    r.learningTimer = setTimeout(() => {
      r.learningTimer = null;
      fire();
    }, LEARNING_PUSH_MS);
  }
}

function clearTimers(r: Running) {
  for (const t of [r.templateTimer, r.learningTimer, r.retryTimer]) if (t) clearTimeout(t);
  r.templateTimer = r.learningTimer = r.retryTimer = null;
}

/** Start for the signed-in dentist. Reads the file now (a "nothing new" answer is a tiny request). Returns the stop function. */
export function startLibrarySync(userId: string): () => void {
  stopLibrarySync();
  const r: Running = { gen: ++gen, userId, chain: Promise.resolve(), wish: false, pulledOnce: false, pullQueued: false, templateTimer: null, learningTimer: null, retryTimer: null, sha: null, cleanup: () => undefined };
  running = r;
  setLibraryChangeHandler((kind) => {
    if (running === r) noteChange(r, kind);
  });

  const onHidden = () => {
    if (document.visibilityState !== 'hidden' || !r.wish) return;
    clearTimers(r);
    void enqueue(r, 'push');
  };
  const onOnline = () => void enqueue(r, !r.pulledOnce ? 'start' : r.wish ? 'push' : 'pull');
  document.addEventListener('visibilitychange', onHidden);
  window.addEventListener('online', onOnline);
  // The preferences answer carries the fingerprint of the library file: a different one means another device saved.
  const offAnswer = onPrefsAnswer((a) => {
    if (running === r && a.library && a.library.sha256 !== r.sha) void enqueue(r, 'pull');
  });
  // A Google Drive restore ended: it may have brought in templates and words that the account's file does not hold yet.
  let wasRestoring = useDrive.getState().status === 'restoring';
  const offDrive = useDrive.subscribe((s) => {
    const restoring = s.status === 'restoring';
    if (wasRestoring && !restoring) void enqueue(r, 'start');
    wasRestoring = restoring;
  });
  r.cleanup = () => {
    clearTimers(r);
    document.removeEventListener('visibilitychange', onHidden);
    window.removeEventListener('online', onOnline);
    offAnswer();
    offDrive();
    setLibraryChangeHandler(null);
  };

  void readState().then((s) => {
    if (running === r) r.sha = s.sha;
  });
  void enqueue(r, 'start');
  return () => {
    if (running === r) stopLibrarySync();
  };
}

export function stopLibrarySync(): void {
  gen++;
  const r = running;
  running = null;
  r?.cleanup();
}

/** Read the file now (the pulse or the preferences saw the library fingerprint change). Resolves when done; does nothing when not running. Never rejects. */
export function pullLibraryNow(): Promise<void> {
  return running ? enqueue(running, 'pull') : Promise.resolve();
}

/** Send a waiting change now (tests, and a screen that must not leave one behind). Never rejects. */
export function pushLibraryNow(): Promise<void> {
  return running ? enqueue(running, 'push') : Promise.resolve();
}

/** For tests: is the engine running, and for whom. */
export function libraryRunningFor(): string | null {
  return running?.userId ?? null;
}
