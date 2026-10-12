/**
 * The lock that lets only ONE tab of this dentist run a sync pass at a time, and that can never be held for ever.
 *
 * A Web Lock is held for as long as the work inside it runs. If that work hangs (a request that never comes back) or the tab is frozen by the
 * browser in the middle of it, every other tab is shut out for good: that is how a tablet could say "All synced" while it was 20 minutes behind.
 * So the holder proves it is alive:
 *  - while a pass runs it writes the time into `localStorage` (`cc.drive.lock.<userId>`) every 5 seconds (a heartbeat);
 *  - a tab that finds the lock taken AND the heartbeat older than 45 seconds takes the lock over with `{ steal: true }` (the holder's pass is dead or
 *    frozen; the holder is told: its own signal is cancelled, so it stops at its next step);
 *  - a heartbeat that is missing is NOT a reason to steal (it may be a tab of an older app version that does not write one);
 *  - when the page is frozen or hidden for good (`freeze`, `pagehide`) the running pass is cancelled and the lock is released at once;
 *  - a pass the dentist asked for ("Sync now") waits for the lock at most 20 seconds, then gives up and says another tab is busy.
 * Without the Web Locks API the work simply runs (as before).
 */

export type LockState = 'free' | 'this_tab' | 'other_tab';

export const HEARTBEAT_EVERY_MS = 5_000;
export const HEARTBEAT_STALE_MS = 45_000;
export const WAIT_FOR_LOCK_MS = 20_000;

export const heartbeatKey = (userId: string): string => `cc.drive.lock.${userId}`;
export const lockName = (userId: string): string => `cc-drive-${userId}`;

export interface PassLockDeps {
  userId: string;
  locks: LockManager | undefined;
  /** Where the heartbeat is written (`localStorage`); null when this browser has none (then a lock is never taken over). */
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  now?: () => number;
  /** This tab's own name, written beside the heartbeat so a tab can tell its own old note from another tab's. */
  tabId?: string;
  /** Test hooks (milliseconds). */
  heartbeatEveryMs?: number;
  staleAfterMs?: number;
  waitMs?: number;
  /** Where `freeze` and `pagehide` are heard. Default: the real document and window. */
  target?: { addEventListener: (type: string, fn: () => void) => void; removeEventListener: (type: string, fn: () => void) => void } | null;
}

export interface PassLock {
  /**
   * Runs `fn` while holding the lock. `fn` gets a signal that is cancelled when the page is frozen / hidden for good, or when another tab took the lock over.
   * Resolves `undefined` WITHOUT running (or without finishing) when the lock was not available: an automatic pass does not wait; with `wait: true` it waits
   * at most 20 seconds. A throw inside `fn` is thrown on.
   */
  run<T>(fn: (signal: AbortSignal) => Promise<T>, opts?: { wait?: boolean }): Promise<T | undefined>;
  /** What this tab knows right now (cheap). */
  state(): LockState;
  /** Asks the browser who holds the lock (for the details screen). */
  probe(): Promise<LockState>;
  /** Be told when `state()` changes. */
  onState(fn: (s: LockState) => void): () => void;
}

const NOT_AVAILABLE = Symbol('lock not available');
const RELEASED = Symbol('released');
type Out<T> = T | typeof NOT_AVAILABLE;

/** Where `freeze` (the document) and `pagehide` (the window) are heard in a real browser. */
function pageTarget(): PassLockDeps['target'] {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  const on = (type: string) => (type === 'freeze' ? document : window);
  return { addEventListener: (type, fn) => on(type).addEventListener(type, fn), removeEventListener: (type, fn) => on(type).removeEventListener(type, fn) };
}

export function createPassLock(deps: PassLockDeps): PassLock {
  const now = deps.now ?? (() => Date.now());
  const tabId = deps.tabId ?? Math.random().toString(36).slice(2, 10);
  const every = deps.heartbeatEveryMs ?? HEARTBEAT_EVERY_MS;
  const staleAfter = deps.staleAfterMs ?? HEARTBEAT_STALE_MS;
  const waitMs = deps.waitMs ?? WAIT_FOR_LOCK_MS;
  const name = lockName(deps.userId);
  const key = heartbeatKey(deps.userId);
  const target = deps.target === undefined ? pageTarget() : deps.target;

  let state: LockState = 'free';
  const listeners = new Set<(s: LockState) => void>();
  const setState = (s: LockState) => {
    if (s === state) return;
    state = s;
    for (const fn of [...listeners]) fn(s);
  };
  /** The pass this tab is running right now, so a take-over can stop it. */
  let active: { stop: () => void } | null = null;

  /* ---- the heartbeat ---- */
  const beat = () => {
    try {
      deps.storage?.setItem(key, `${now()}:${tabId}`);
    } catch {
      /* no storage: the lock is simply never taken over */
    }
  };
  const clearBeat = () => {
    try {
      // Only our own note: another tab may have taken over and be writing its own.
      const v = deps.storage?.getItem(key);
      if (v && v.endsWith(`:${tabId}`)) deps.storage?.removeItem(key);
    } catch {
      /* ignore */
    }
  };
  /** The holder has not written for longer than `staleAfter`. A missing or unreadable note is never "stale". */
  const holderIsDead = (): boolean => {
    try {
      const v = deps.storage?.getItem(key);
      if (!v) return false;
      const at = Number(v.split(':')[0]);
      return Number.isFinite(at) && now() - at > staleAfter;
    } catch {
      return false;
    }
  };

  /* ---- holding ---- */
  async function hold<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    const ac = new AbortController();
    let release: () => void = () => undefined;
    const released = new Promise<typeof RELEASED>((resolve) => {
      release = () => resolve(RELEASED);
    });
    const stop = () => {
      ac.abort();
      release();
    };
    const me = { stop };
    active = me;
    setState('this_tab');
    beat();
    const timer = setInterval(beat, every);
    target?.addEventListener('freeze', stop);
    target?.addEventListener('pagehide', stop);
    const work = fn(ac.signal).then(
      (value) => ({ kind: 'done' as const, value }),
      (error: unknown) => ({ kind: 'failed' as const, error }),
    );
    try {
      const first = await Promise.race([work, released]);
      if (first === RELEASED) {
        // Frozen, hidden for good or taken over: the pass was told to stop; whatever it throws on the way out is of no interest.
        void work.catch(() => undefined);
        return undefined;
      }
      if (first.kind === 'failed') throw first.error;
      return first.value;
    } finally {
      clearInterval(timer);
      target?.removeEventListener('freeze', stop);
      target?.removeEventListener('pagehide', stop);
      if (active === me) {
        active = null;
        clearBeat();
        setState('free');
      }
    }
  }

  /** Wraps a request so that being taken over (the browser rejects the request of the old holder with an AbortError) ends this tab's pass quietly. */
  async function guarded<T>(request: () => Promise<Out<T>>): Promise<Out<T> | undefined> {
    const mine = active;
    try {
      return await request();
    } catch (e) {
      if (isAbort(e)) {
        // Our lock was taken over while we were still working (we were frozen or stuck): stop the pass.
        (active ?? mine)?.stop();
        return undefined;
      }
      throw e;
    }
  }

  async function steal<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    const out = await guarded<T | undefined>(() => deps.locks!.request(name, { steal: true }, () => hold(fn)) as Promise<Out<T | undefined>>);
    return out === NOT_AVAILABLE ? undefined : out;
  }

  async function run<T>(fn: (signal: AbortSignal) => Promise<T>, opts: { wait?: boolean } = {}): Promise<T | undefined> {
    const locks = deps.locks;
    if (!locks || typeof locks.request !== 'function') return fn(new AbortController().signal);

    if (!opts.wait) {
      const got = await guarded<T | undefined>(() => locks.request(name, { ifAvailable: true }, async (lock) => (lock ? hold(fn) : NOT_AVAILABLE)) as Promise<Out<T | undefined>>);
      if (got !== NOT_AVAILABLE) return got;
      // Taken. A holder that is alive keeps its lock; one that stopped writing its heartbeat is taken over.
      if (holderIsDead()) return steal(fn);
      setState('other_tab');
      return undefined;
    }

    // A pass the dentist asked for waits its turn, but not for ever: after `waitMs` (or when the holder turns out to be dead) it stops waiting.
    const waitAc = new AbortController();
    let why: 'timeout' | 'dead' | null = null;
    const deadline = setTimeout(() => {
      why = 'timeout';
      waitAc.abort();
    }, waitMs);
    const poll = setInterval(
      () => {
        if (holderIsDead()) {
          why = 'dead';
          waitAc.abort();
        }
      },
      Math.max(10, Math.min(every, 1_000)),
    );
    const done = () => {
      clearTimeout(deadline);
      clearInterval(poll);
    };
    try {
      const got = await locks.request(name, { signal: waitAc.signal }, async () => {
        done();
        return hold(fn);
      });
      return got as T | undefined;
    } catch (e) {
      if (!isAbort(e)) throw e;
      if (why === 'dead') {
        done();
        return steal(fn);
      }
      if (why === 'timeout') {
        setState('other_tab');
        return undefined;
      }
      // Taken over while this tab's own pass was running (the request of the old holder is rejected): the pass was stopped.
      (active)?.stop();
      return undefined;
    } finally {
      done();
    }
  }

  return {
    run,
    state: () => state,
    async probe() {
      if (state === 'this_tab') return 'this_tab';
      try {
        const q = await deps.locks?.query?.();
        const taken = !!q?.held?.some((l) => l.name === name);
        const s: LockState = taken ? 'other_tab' : 'free';
        // (A lock held by this tab is already `this_tab` above.)
        setState(s);
        return s;
      } catch {
        return state;
      }
    },
    onState(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}

const isAbort = (e: unknown): boolean => !!e && typeof e === 'object' && (e as { name?: unknown }).name === 'AbortError';
