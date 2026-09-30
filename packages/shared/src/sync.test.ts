import { describe, expect, it, vi } from 'vitest';
import { backoffDelay, createSyncEngine, type SyncStore, type SyncSendResult } from './sync.js';

interface Item {
  id: string;
}

function fakeStore(initial: string[]) {
  let items: Item[] = initial.map((id) => ({ id }));
  const attempts: { ids: string[]; error: string }[] = [];
  const store: SyncStore<Item> = {
    peek: async (limit) => items.slice(0, limit),
    remove: async (ids) => {
      items = items.filter((i) => !ids.includes(i.id));
    },
    markAttempt: async (ids, error) => {
      attempts.push({ ids, error });
    },
    count: async () => items.length,
  };
  return { store, attempts, ids: () => items.map((i) => i.id) };
}

function timers() {
  const pending: { fn: () => void; ms: number; id: number; cleared: boolean }[] = [];
  let n = 0;
  return {
    setTimer: (fn: () => void, ms: number) => {
      const t = { fn, ms, id: ++n, cleared: false };
      pending.push(t);
      return t.id;
    },
    clearTimer: (h: unknown) => {
      const t = pending.find((p) => p.id === h);
      if (t) t.cleared = true;
    },
    active: () => pending.filter((p) => !p.cleared),
  };
}

describe('backoffDelay', () => {
  it('doubles from 1s and caps at 5 minutes (no jitter at random=1)', () => {
    const d = [1, 2, 3, 4, 5, 9, 10, 20].map((f) => backoffDelay(f, () => 1));
    expect(d).toEqual([1000, 2000, 4000, 8000, 16000, 256000, 300000, 300000]);
  });
  it('jitters between half and full delay', () => {
    expect(backoffDelay(3, () => 0)).toBe(2000);
    expect(backoffDelay(3, () => 1)).toBe(4000);
  });
});

describe('createSyncEngine', () => {
  it('sends the outbox in batches of at most 50 and removes accepted ids', async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `e${i}`);
    const { store, ids: left } = fakeStore(ids);
    const sizes: number[] = [];
    const engine = createSyncEngine<Item>({
      store,
      send: async (batch) => {
        sizes.push(batch.length);
        return { accepted: batch.map((b) => b.id), licence: 'L' };
      },
    });
    const res = await engine.flush();
    expect(sizes).toEqual([50, 50, 50, 50, 50]);
    expect(left()).toEqual([]);
    expect(res.removed).toBe(250);
    expect(res.licence).toBe('L');
    expect((await engine.status()).lastSyncAt).not.toBeNull();
  });

  it('removes only ids the server accepted (or rejected as poison)', async () => {
    const { store, ids } = fakeStore(['a', 'b', 'c', 'd']);
    const results: SyncSendResult[] = [];
    const engine = createSyncEngine<Item>({
      store,
      send: async () => ({ accepted: ['a', 'zzz-unknown'], rejected: ['c'] }),
      onResult: (r) => void results.push(r),
    });
    await engine.flush();
    expect(ids()).toEqual(['b', 'd']);
    expect(results[0]?.accepted).toEqual(['a']);
  });

  it('does not spin when the server acknowledges nothing', async () => {
    const { store, ids, attempts } = fakeStore(['a']);
    const send = vi.fn(async () => ({ accepted: [] as string[] }));
    const engine = createSyncEngine<Item>({ store, send });
    await engine.flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(ids()).toEqual(['a']);
    expect(attempts).toHaveLength(1);
  });

  it('keeps events on failure, marks the attempt and backs off with growing delays', async () => {
    const { store, ids, attempts } = fakeStore(['a', 'b']);
    const t = timers();
    const engine = createSyncEngine<Item>({
      store,
      send: async () => {
        throw new Error('offline');
      },
      now: () => 1_000,
      random: () => 1,
      setTimer: t.setTimer,
      clearTimer: t.clearTimer,
    });

    await engine.flush();
    expect(ids()).toEqual(['a', 'b']);
    expect(attempts[0]).toEqual({ ids: ['a', 'b'], error: 'offline' });
    const st = await engine.status();
    expect(st.lastError).toBe('offline');
    expect(st.pending).toBe(2);
    expect(st.nextRetryAt).toBe(2_000);

    expect(t.active().at(-1)!.ms).toBe(1000);
    await engine.flush();
    expect(t.active().at(-1)!.ms).toBe(2000);
    await engine.flush();
    expect(t.active().at(-1)!.ms).toBe(4000);
    // Only one retry timer is ever live.
    expect(t.active()).toHaveLength(1);
  });

  it('resets backoff and clears the error after a success', async () => {
    const { store } = fakeStore(['a']);
    const t = timers();
    let fail = true;
    const engine = createSyncEngine<Item>({
      store,
      send: async (b) => {
        if (fail) throw new Error('x');
        return { accepted: b.map((i) => i.id) };
      },
      random: () => 1,
      setTimer: t.setTimer,
      clearTimer: t.clearTimer,
    });
    await engine.flush();
    await engine.flush();
    expect(t.active().at(-1)!.ms).toBe(2000);
    fail = false;
    await engine.flush();
    const st = await engine.status();
    expect(st.lastError).toBeNull();
    expect(st.nextRetryAt).toBeNull();
    expect(st.pending).toBe(0);
  });

  it('is single-flight: concurrent flush() calls share one run', async () => {
    const { store } = fakeStore(['a', 'b']);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const send = vi.fn(async (b: Item[]) => {
      await gate;
      return { accepted: b.map((i) => i.id) };
    });
    const engine = createSyncEngine<Item>({ store, send });
    const p1 = engine.flush();
    const p2 = engine.flush();
    expect(p2).toBe(p1);
    release();
    await Promise.all([p1, p2]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('schedule() debounces: only the last timer stays active and it flushes', async () => {
    const { store, ids } = fakeStore(['a']);
    const t = timers();
    const engine = createSyncEngine<Item>({
      store,
      send: async (b) => ({ accepted: b.map((i) => i.id) }),
      setTimer: t.setTimer,
      clearTimer: t.clearTimer,
    });
    engine.schedule(2000);
    engine.schedule(2000);
    engine.schedule(2000);
    expect(t.active()).toHaveLength(1);
    t.active()[0]!.fn();
    await engine.flush();
    expect(ids()).toEqual([]);
  });

  it('never rejects when the store itself fails', async () => {
    const store: SyncStore<Item> = {
      peek: async () => {
        throw new Error('idb down');
      },
      remove: async () => undefined,
      markAttempt: async () => undefined,
      count: async () => 0,
    };
    const engine = createSyncEngine<Item>({ store, send: async () => ({ accepted: [] }) });
    await expect(engine.flush()).resolves.toBeDefined();
    expect((await engine.status()).lastError).toBe('idb down');
  });
});
