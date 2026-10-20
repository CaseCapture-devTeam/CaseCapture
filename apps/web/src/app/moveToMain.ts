import { LINK_PAGE_RE, MAIN_ORIGIN } from './testHosts';

/**
 * THE MOVE. A device that opens the app on a test address (see `testHosts.ts`) moves, by itself, to the main address. A browser keeps its data
 * PER ADDRESS (cases, the Google sign-in, notifications), so a dentist who used the test address has a copy of the work only there. Before
 * leaving, this file looks at that copy (read only), sends what is not backed up yet when it can, and otherwise lets the dentist save a backup
 * file first. Nothing on the device is ever deleted. Everything here is plain logic with its parts handed in (`MoveDeps`), so it is tested without
 * a browser; the real parts are in `moveEnv.ts`, the screen is `moveView.ts`.
 */

/** What one on-device database still holds that has not left the device. */
export interface UnsentCounts {
  /** The database's name (`casecapture_<account id>`, or the old shared `casecapture`). */
  name: string;
  /** Cases (and their pictures) newer than their last backup to Google Drive: the dirty mark. */
  cases: number;
  /** Team entries sealed and waiting for the network. */
  team: number;
  /** Change notes written here that the saved case does not hold yet. */
  notes: number;
  /** Anonymous usage numbers waiting to be sent (never patient data). */
  usage: number;
  /** Problem reports waiting to be sent (scrubbed words, never patient data). */
  issues: number;
  /** The database could not be read: treated as "may hold unsent work". */
  unreadable?: boolean;
}

export interface LocalScan {
  databases: UnsentCounts[];
}

/** Work that exists only on this device and matters to the dentist. */
export const criticalOf = (c: UnsentCounts): number => c.cases + c.team + c.notes + (c.unreadable ? 1 : 0);
/** Small anonymous leftovers (numbers, scrubbed reports): sent when possible, never a reason to stop the dentist. */
export const minorOf = (c: UnsentCounts): number => c.usage + c.issues;

export const hasLocal = (s: LocalScan): boolean => s.databases.length > 0;
export const hasCritical = (s: LocalScan): boolean => s.databases.some((d) => criticalOf(d) > 0);
export const hasMinor = (s: LocalScan): boolean => s.databases.some((d) => minorOf(d) > 0);
export const criticalNames = (s: LocalScan): string[] => s.databases.filter((d) => criticalOf(d) > 0).map((d) => d.name);

/** Where this page is on the main address: the path, the query and the part after `#` (the key of a link) are kept. */
export function moveTarget(loc: Pick<Location, 'pathname' | 'search' | 'hash'>, main: string = MAIN_ORIGIN): string {
  return `${main}${loc.pathname}${loc.search}${loc.hash}`;
}

/* ------------------------------ looking at the device (read only) ------------------------------ */

/** The dentists' databases: `casecapture_<id>` and the old shared `casecapture`; not the device's sign-in list (`casecapture_meta`) and not the signed-out placeholder. */
export const isDentistDb = (name: string): boolean => name === 'casecapture' || (name.startsWith('casecapture_') && name !== 'casecapture_meta' && name !== 'casecapture_pending');

/** Opens a database that already exists, at the version it has (so nothing is upgraded); null when there is none (and none is left behind) or it cannot be opened. */
function openExisting(idb: IDBFactory, name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = idb.open(name);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      // It did not exist: do not create it.
      try {
        req.transaction?.abort();
      } catch {
        /* already gone */
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}

const request = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const has = (database: IDBDatabase, store: string): boolean => database.objectStoreNames.contains(store);

async function countStore(database: IDBDatabase, store: string): Promise<number> {
  if (!has(database, store)) return 0;
  return request(database.transaction(store, 'readonly').objectStore(store).count());
}

/** Counts the rows a test says yes to (a cursor; the stores that use it are small). */
async function countWhere(database: IDBDatabase, store: string, yes: (row: Record<string, unknown>) => boolean): Promise<number> {
  if (!has(database, store)) return 0;
  return new Promise((resolve, reject) => {
    let n = 0;
    const cursor = database.transaction(store, 'readonly').objectStore(store).openCursor();
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c) return resolve(n);
      const row = c.value as Record<string, unknown> | null;
      if (row && typeof row === 'object' && yes(row)) n += 1;
      c.continue();
    };
    cursor.onerror = () => reject(cursor.error);
  });
}

/** Cases waiting for backup. The dirty mark's index answers at once; a database made before it existed is counted case by case with the same rule (see storage/dirty.ts). */
async function countDirtyCases(database: IDBDatabase): Promise<number> {
  if (!has(database, 'cases')) return 0;
  const store = database.transaction('cases', 'readonly').objectStore('cases');
  if (store.indexNames.contains('dirty')) return request(store.index('dirty').count(IDBKeyRange.only(1)));
  return countWhere(database, 'cases', (c) => {
    const sample = !!c.sample && typeof c.sample === 'object' && !Array.isArray(c.sample);
    return !sample && Number(c.updatedAt ?? 0) > Number(c.driveSyncedAt ?? 0);
  });
}

async function issuesQueued(database: IDBDatabase): Promise<number> {
  if (!has(database, 'kv')) return 0;
  const row = (await request(database.transaction('kv', 'readonly').objectStore('kv').get('issues.queue'))) as { value?: unknown } | undefined;
  return Array.isArray(row?.value) ? row.value.length : 0;
}

async function countsOf(idb: IDBFactory, name: string): Promise<UnsentCounts | null> {
  const database = await openExisting(idb, name);
  if (!database) return null;
  try {
    const [cases, team, notes, usage, issues] = await Promise.all([
      countDirtyCases(database),
      countStore(database, 'teamOutbox'),
      countWhere(database, 'noteLog', (n) => n.folded === 0),
      countStore(database, 'outbox'),
      issuesQueued(database),
    ]);
    return { name, cases, team, notes, usage, issues };
  } catch {
    return { name, cases: 0, team: 0, notes: 0, usage: 0, issues: 0, unreadable: true };
  } finally {
    database.close();
  }
}

/** Looks at every dentist's database of this device, read only. Never throws. */
export async function scanLocal(idb: IDBFactory | undefined): Promise<LocalScan> {
  if (!idb) return { databases: [] };
  const names = await (async (): Promise<string[]> => {
    try {
      // (a browser that cannot list its databases is asked for the old shared one only)
      return typeof idb.databases === 'function' ? (await idb.databases()).map((d) => d.name ?? '').filter(isDentistDb) : ['casecapture'];
    } catch {
      return ['casecapture'];
    }
  })();
  const found: UnsentCounts[] = [];
  for (const name of names) {
    const counts = await countsOf(idb, name);
    if (counts) found.push(counts);
  }
  return { databases: found };
}

/* ------------------------------ leaving this address ------------------------------ */

export interface LeaveEnv {
  /** This address's service workers. */
  registrations: () => Promise<ServiceWorkerRegistration[]>;
  /** Tell the account to forget this notification address (best effort). */
  forget: (endpoint: string) => Promise<unknown>;
  /** Longest wait for the account, in ms. */
  forgetLimitMs?: number;
}

export const withLimit = <T>(p: Promise<T>, ms: number): Promise<T | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  return Promise.race([p, wait]).finally(() => clearTimeout(timer));
};

/**
 * Stops notifications on this address (the browser's subscription and the account's record of it) and removes this address's service workers, so
 * nothing here can wake up later and open this address. Best effort: a failure here never stops the move. The device's data is not touched.
 */
export async function leaveThisAddress(env: LeaveEnv): Promise<void> {
  const regs = await env.registrations().catch((): ServiceWorkerRegistration[] => []);
  for (const reg of regs) {
    try {
      const sub = await reg.pushManager?.getSubscription();
      if (sub) {
        await withLimit(Promise.resolve(env.forget(sub.endpoint)).catch(() => undefined), env.forgetLimitMs ?? 6000);
        await sub.unsubscribe().catch(() => false);
      }
    } catch {
      /* no push on this address */
    }
  }
  await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
}

/* ------------------------------ the whole move ------------------------------ */

export type MoveStep = { step: 'account' | 'team' | 'extras' | 'drive'; done?: number; total?: number };

export type MoveScreen = { kind: 'checking' } | ({ kind: 'sending' } & Partial<MoveStep>) | { kind: 'moving' };

export interface AskOptions {
  /** A backup file was saved in this visit. */
  savedBackup: boolean;
  /** The last try to make a backup file failed. */
  backupFailed: boolean;
  /** "Try again" makes sense (the device is online). */
  canRetry: boolean;
}
export type MoveChoice = 'backup' | 'retry' | 'move';

export interface MoveView {
  show(screen: MoveScreen): void;
  /** "Some work is only on this device": waits for the dentist's choice. */
  ask(options: AskOptions): Promise<MoveChoice>;
}

export interface MoveDeps {
  loc: Pick<Location, 'pathname' | 'search' | 'hash'>;
  online: () => boolean;
  scan: () => Promise<LocalScan>;
  /** Sends what is waiting (the same passes the app runs). Resolves true when it believes it all went; the device is looked at again afterwards either way. */
  send: (o: { limitMs: number; minorOnly: boolean; onStep: (s: MoveStep) => void }) => Promise<boolean>;
  /** Makes and saves a backup file of each named database. Resolves true when every file was saved. */
  backup: (names: string[]) => Promise<boolean>;
  leave: () => Promise<void>;
  go: (url: string) => void;
  view: MoveView;
  /** The longest the send may take for work that matters (default 60 s). */
  sendLimitMs?: number;
  /** The longest for small anonymous leftovers (default 10 s). */
  minorLimitMs?: number;
}

export const SEND_LIMIT_MS = 60_000;
export const MINOR_LIMIT_MS = 10_000;

/** Runs the move to its end: the page is replaced at the last step. */
export async function runMove(d: MoveDeps): Promise<void> {
  const url = moveTarget(d.loc);
  // A link page keeps its key after the #, and nothing is stored on the device for it: nothing to protect, nothing to wait for.
  if (LINK_PAGE_RE.test(d.loc.pathname)) {
    d.go(url);
    return;
  }
  let scan = await d.scan().catch((): LocalScan => ({ databases: [{ name: 'casecapture', cases: 0, team: 0, notes: 0, usage: 0, issues: 0, unreadable: true }] }));
  if (!hasLocal(scan)) {
    await d.leave().catch(() => undefined);
    d.go(url);
    return;
  }

  const sendOnce = async (): Promise<void> => {
    const minorOnly = !hasCritical(scan);
    d.view.show({ kind: 'sending' });
    await d
      .send({ limitMs: minorOnly ? (d.minorLimitMs ?? MINOR_LIMIT_MS) : (d.sendLimitMs ?? SEND_LIMIT_MS), minorOnly, onStep: (s) => d.view.show({ kind: 'sending', ...s }) })
      .catch(() => false);
    scan = await d.scan().catch(() => scan);
  };

  if ((hasCritical(scan) || hasMinor(scan)) && d.online()) await sendOnce();

  let savedBackup = false;
  let backupFailed = false;
  while (hasCritical(scan)) {
    const choice = await d.view.ask({ savedBackup, backupFailed, canRetry: d.online() });
    if (choice === 'move') break;
    if (choice === 'backup') {
      d.view.show({ kind: 'checking' });
      const ok = await d.backup(criticalNames(scan)).catch(() => false);
      savedBackup = savedBackup || ok;
      backupFailed = !ok;
    } else {
      await sendOnce();
    }
  }
  d.view.show({ kind: 'moving' });
  await d.leave().catch(() => undefined);
  d.go(url);
}
