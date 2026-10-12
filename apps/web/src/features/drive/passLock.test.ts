// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createPassLock, heartbeatKey, lockName, type PassLock } from './passLock';

/**
 * A small imitation of the browser's lock manager: one lock per name, `ifAvailable`, `steal` (the old holder's REQUEST is rejected with an AbortError
 * while its work carries on un-awaited, as in a browser) and `signal` for a request that is still waiting.
 */
class FakeLocks {
  private holder: { name: string; rejectRequest: (e: unknown) => void; done: () => void } | null = null;
  private queue: { name: string; grant: () => void }[] = [];
  held(name: string) {
    return this.holder?.name === name;
  }
  async query() {
    return { held: this.holder ? [{ name: this.holder.name }] : [], pending: [] };
  }
  request(name: string, a: unknown, b?: unknown): Promise<unknown> {
    const opts = (typeof a === 'function' ? {} : a) as { ifAvailable?: boolean; steal?: boolean; signal?: AbortSignal };
    const cb = (typeof a === 'function' ? a : b) as (lock: { name: string } | null) => Promise<unknown>;
    return new Promise((resolve, reject) => {
      const run = () => {
        let settled = false;
        const me = {
          name,
          rejectRequest: (e: unknown) => {
            if (!settled) {
              settled = true;
              reject(e);
            }
          },
          done: () => undefined,
        };
        this.holder = me;
        const release = () => {
          if (this.holder === me) this.holder = null;
          const next = this.queue.findIndex((q) => q.name === name);
          if (next >= 0) this.queue.splice(next, 1)[0]!.grant();
        };
        cb({ name }).then(
          (v) => {
            release();
            if (!settled) {
              settled = true;
              resolve(v);
            }
          },
          (e) => {
            release();
            if (!settled) {
              settled = true;
              reject(e);
            }
          },
        );
      };
      if (!this.holder || this.holder.name !== name) return run();
      if (opts.ifAvailable) return void cb(null).then(resolve, reject);
      if (opts.steal) {
        const old = this.holder;
        this.holder = null;
        old.rejectRequest(new DOMException('Lock broken by another request with the steal option.', 'AbortError'));
        return run();
      }
      const entry = { name, grant: run };
      this.queue.push(entry);
      opts.signal?.addEventListener('abort', () => {
        const at = this.queue.indexOf(entry);
        if (at >= 0) {
          this.queue.splice(at, 1);
          reject(new DOMException('The request was aborted.', 'AbortError'));
        }
      });
    });
  }
  /** A holder that never lets go (a hung pass, or a frozen tab): it holds the lock for good. */
  holdForever(name: string) {
    void this.request(name, () => new Promise(() => undefined)).catch(() => undefined);
  }
}

class FakeStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}
class FakePage {
  fns = new Map<string, Set<() => void>>();
  addEventListener(t: string, f: () => void) {
    (this.fns.get(t) ?? this.fns.set(t, new Set()).get(t)!).add(f);
  }
  removeEventListener(t: string, f: () => void) {
    this.fns.get(t)?.delete(f);
  }
  fire(t: string) {
    for (const f of [...(this.fns.get(t) ?? [])]) f();
  }
  count(t: string) {
    return this.fns.get(t)?.size ?? 0;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const never = () => new Promise<never>(() => undefined);

// Fast clocks: beat every 10 ms, a holder is dead after 60 ms without one, a manual pass waits 150 ms.
function tab(locks: FakeLocks, storage: FakeStorage, id: string, page = new FakePage()): { lock: PassLock; page: FakePage } {
  const lock = createPassLock({ userId: 'u1', locks: locks as unknown as LockManager, storage, tabId: id, heartbeatEveryMs: 10, staleAfterMs: 60, waitMs: 150, target: page });
  return { lock, page };
}

describe('the pass lock', () => {
  it('runs the work, writes a heartbeat while it runs, and clears it and releases the lock afterwards', async () => {
    const locks = new FakeLocks();
    const storage = new FakeStorage();
    const { lock } = tab(locks, storage, 'a');
    const seen: string[] = [];
    const out = await lock.run(async () => {
      seen.push(lock.state());
      expect(storage.getItem(heartbeatKey('u1'))).toMatch(/^\d+:a$/);
      const first = storage.getItem(heartbeatKey('u1'));
      await sleep(35);
      // The heartbeat is renewed while the work goes on.
      expect(storage.getItem(heartbeatKey('u1'))).not.toBe(first);
      return 42;
    });
    expect(out).toBe(42);
    expect(seen).toEqual(['this_tab']);
    expect(lock.state()).toBe('free');
    expect(storage.getItem(heartbeatKey('u1'))).toBeNull();
    expect(locks.held(lockName('u1'))).toBe(false);
  });

  it('a throw inside the work is thrown on, and the lock is still released', async () => {
    const locks = new FakeLocks();
    const { lock } = tab(locks, new FakeStorage(), 'a');
    await expect(lock.run(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(locks.held(lockName('u1'))).toBe(false);
    expect(lock.state()).toBe('free');
  });

  it('a healthy holder keeps the lock: an automatic pass in another tab steps aside, however long the work lasts', async () => {
    const locks = new FakeLocks();
    const storage = new FakeStorage();
    const a = tab(locks, storage, 'a');
    const b = tab(locks, storage, 'b');
    let finish: () => void = () => undefined;
    const holding = a.lock.run(() => new Promise<string>((resolve) => (finish = () => resolve('a done'))));
    await sleep(5);
    let ranB = false;
    // Several tries, spread over more than the 60 ms a holder may be silent: the holder's heartbeat is fresh each time.
    for (let i = 0; i < 4; i++) {
      expect(await b.lock.run(async () => ((ranB = true), 'b'))).toBeUndefined();
      await sleep(30);
    }
    expect(ranB).toBe(false);
    expect(b.lock.state()).toBe('other_tab');
    expect(await b.lock.probe()).toBe('other_tab');
    finish();
    expect(await holding).toBe('a done');
    expect(await b.lock.probe()).toBe('free');
    // Once it is free, the other tab can run.
    expect(await b.lock.run(async () => 'b')).toBe('b');
  });

  it('a holder that never finishes and stopped writing its heartbeat is taken over: its own call ends quietly and its pass is told to stop', async () => {
    const locks = new FakeLocks();
    const storage = new FakeStorage();
    // A holder whose timers are frozen: it writes ONE heartbeat and then no more (heartbeat interval far longer than the test).
    const frozenLock = createPassLock({ userId: 'u1', locks: locks as unknown as LockManager, storage, tabId: 'frozen', heartbeatEveryMs: 100_000, staleAfterMs: 60, waitMs: 150, target: new FakePage() });
    const b = tab(locks, storage, 'b');
    let signal: AbortSignal | undefined;
    const frozen = frozenLock.run(async (s) => {
      signal = s;
      return never();
    });
    await sleep(90);
    expect(signal!.aborted).toBe(false);
    // 90 ms without a heartbeat is more than the 60 ms allowed: b takes the lock.
    expect(await b.lock.run(async () => 'b')).toBe('b');
    // The frozen tab's own call ends without running to the end, and its pass has been told to stop.
    expect(await frozen).toBeUndefined();
    expect(signal!.aborted).toBe(true);
    expect(frozenLock.state()).toBe('free');
    // It did not remove the note of the tab that took over (b has finished and cleared its own).
    expect(storage.getItem(heartbeatKey('u1'))).toBeNull();
  });

  it('a missing heartbeat is never a reason to take the lock over (a tab of an older app version writes none)', async () => {
    const locks = new FakeLocks();
    const storage = new FakeStorage();
    const b = tab(locks, storage, 'b');
    locks.holdForever(lockName('u1'));
    await sleep(100);
    expect(await b.lock.run(async () => 'b')).toBeUndefined();
    expect(b.lock.state()).toBe('other_tab');
  });

  it('without a place for the heartbeat (no localStorage) a lock is never taken over', async () => {
    const locks = new FakeLocks();
    const lock = createPassLock({ userId: 'u1', locks: locks as unknown as LockManager, storage: null, heartbeatEveryMs: 10, staleAfterMs: 60, waitMs: 150, target: new FakePage() });
    locks.holdForever(lockName('u1'));
    await sleep(100);
    expect(await lock.run(async () => 'x')).toBeUndefined();
  });

  it('the page being frozen or hidden for good cancels the running pass and releases the lock at once', async () => {
    for (const event of ['freeze', 'pagehide']) {
      const locks = new FakeLocks();
      const storage = new FakeStorage();
      const a = tab(locks, storage, 'a');
      const b = tab(locks, storage, 'b');
      let signal: AbortSignal | undefined;
      const run = a.lock.run(async (s) => {
        signal = s;
        return never();
      });
      await sleep(5);
      expect(locks.held(lockName('u1'))).toBe(true);
      expect(a.page.count(event)).toBe(1);
      a.page.fire(event);
      expect(await run).toBeUndefined();
      expect(signal!.aborted).toBe(true);
      expect(locks.held(lockName('u1'))).toBe(false);
      expect(storage.getItem(heartbeatKey('u1'))).toBeNull();
      // The listeners are gone, and another tab can run straight away.
      expect(a.page.count(event)).toBe(0);
      expect(await b.lock.run(async () => 'b')).toBe('b');
    }
  });

  it('"Sync now" waits for a healthy holder, and gives up after the wait limit (150 ms here, 20 s for real)', async () => {
    const locks = new FakeLocks();
    const storage = new FakeStorage();
    const a = tab(locks, storage, 'a');
    const b = tab(locks, storage, 'b');
    let finish: () => void = () => undefined;
    void a.lock.run(() => new Promise<void>((resolve) => (finish = resolve)));
    await sleep(5);
    const started = Date.now();
    let ran = false;
    const out = await b.lock.run(async () => ((ran = true), 'b'), { wait: true });
    expect(out).toBeUndefined();
    expect(ran).toBe(false);
    expect(Date.now() - started).toBeGreaterThanOrEqual(140);
    expect(b.lock.state()).toBe('other_tab');
    finish();
  });

  it('"Sync now" runs as soon as the holder finishes (it does not give up early)', async () => {
    const locks = new FakeLocks();
    const storage = new FakeStorage();
    const a = tab(locks, storage, 'a');
    const b = tab(locks, storage, 'b');
    const holding = a.lock.run(async () => {
      await sleep(50);
      return 'a';
    });
    await sleep(5);
    expect(await b.lock.run(async () => 'b', { wait: true })).toBe('b');
    expect(await holding).toBe('a');
  });

  it('"Sync now" does not wait the full 20 seconds for a holder that is dead: it takes the lock as soon as the heartbeat is stale', async () => {
    const locks = new FakeLocks();
    const storage = new FakeStorage();
    const b = createPassLock({ userId: 'u1', locks: locks as unknown as LockManager, storage, tabId: 'b', heartbeatEveryMs: 10, staleAfterMs: 60, waitMs: 5_000, target: new FakePage() });
    locks.holdForever(lockName('u1'));
    storage.setItem(heartbeatKey('u1'), `${Date.now() - 1_000}:zombie`);
    const started = Date.now();
    expect(await b.run(async () => 'b', { wait: true })).toBe('b');
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('without the Web Locks API the work simply runs', async () => {
    const lock = createPassLock({ userId: 'u1', locks: undefined, storage: null });
    expect(await lock.run(async (signal) => (signal.aborted ? 'aborted' : 'ran'))).toBe('ran');
    expect(await lock.probe()).toBe('free');
  });

  it('tells the listeners when the state changes', async () => {
    const locks = new FakeLocks();
    const { lock } = tab(locks, new FakeStorage(), 'a');
    const seen: string[] = [];
    const off = lock.onState((s) => void seen.push(s));
    await lock.run(async () => 1);
    off();
    await lock.run(async () => 2);
    expect(seen).toEqual(['this_tab', 'free']);
  });
});
