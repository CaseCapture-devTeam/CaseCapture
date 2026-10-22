import { describe, expect, it, vi } from 'vitest';
import { DB_RETRY_MS, lookWithStorage, openAccountDb, type ReadyDeps } from './dbReady';

/** The storage of the account is opened before the key is looked for, and a search that found nothing is made once more (dbReady.ts). */

const found = { caseKey: 'KEY', teamCaseId: 'C' };
const none = { caseKey: null, teamCaseId: 'C' };

function deps(over: Partial<ReadyDeps> = {}) {
  const calls: string[] = [];
  const d: ReadyDeps = {
    open: vi.fn(async (id: string) => void calls.push(`open:${id}`)),
    wait: vi.fn(async (ms: number) => void calls.push(`wait:${ms}`)),
    ...over,
  };
  return { d, calls };
}

describe('openAccountDb', () => {
  it("opens the account's storage; false for no account yet or a storage that will not open (never throws)", async () => {
    const a = deps();
    expect(await openAccountDb('u1', a.d)).toBe(true);
    expect(a.calls).toEqual(['open:u1']);
    expect(await openAccountDb(null, a.d)).toBe(false);
    const b = deps({ open: vi.fn(async () => Promise.reject(new Error('blocked'))) });
    expect(await openAccountDb('u1', b.d)).toBe(false);
  });
});

describe('lookWithStorage', () => {
  it('opens the storage FIRST, then looks; a key found the first time is returned with no pause', async () => {
    const a = deps();
    const look = vi.fn(async () => {
      a.calls.push('look');
      return found;
    });
    expect(await lookWithStorage({ userId: () => 'u1', look, deps: a.d })).toBe(found);
    expect(a.calls).toEqual(['open:u1', 'look']);
  });

  it('a slow storage: the look waits for it', async () => {
    const order: string[] = [];
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const a = deps({
      open: vi.fn(async () => {
        await slow;
        order.push('opened');
      }),
    });
    const look = vi.fn(async () => {
      order.push('look');
      return found;
    });
    const p = lookWithStorage({ userId: () => 'u1', look, deps: a.d });
    await Promise.resolve();
    expect(look).not.toHaveBeenCalled();
    release();
    await p;
    expect(order).toEqual(['opened', 'look']);
  });

  it('nothing found the first time: ONE more look after the pause, and its answer is the answer', async () => {
    const a = deps();
    const look = vi.fn().mockResolvedValueOnce(none).mockResolvedValueOnce(found);
    expect(await lookWithStorage({ userId: () => 'u1', look, deps: a.d })).toBe(found);
    expect(look).toHaveBeenCalledTimes(2);
    expect(a.calls).toEqual(['open:u1', `wait:${DB_RETRY_MS}`]);
  });

  it('never more than two looks: a device that really has no key gets "no key" after the second', async () => {
    const a = deps();
    const look = vi.fn(async () => none);
    expect(await lookWithStorage({ userId: () => 'u1', look, deps: a.d })).toBe(none);
    expect(look).toHaveBeenCalledTimes(2);
  });

  it('no account known yet (no session): it still looks, twice, and the storage is opened before the second look once the account is known', async () => {
    let user: string | null = null;
    const a = deps({
      wait: vi.fn(async () => {
        user = 'u1';
      }),
    });
    const look = vi.fn(async () => none);
    await lookWithStorage({ userId: () => user, look, deps: a.d });
    expect(a.d.open).toHaveBeenCalledTimes(1);
    expect(a.d.open).toHaveBeenCalledWith('u1');
    expect(look).toHaveBeenCalledTimes(2);
  });

  it('a storage that failed to open the first time is tried again before the second look', async () => {
    const open = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce(undefined);
    const a = deps({ open });
    const look = vi.fn().mockResolvedValueOnce(none).mockResolvedValueOnce(found);
    expect(await lookWithStorage({ userId: () => 'u1', look, deps: a.d })).toBe(found);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("what the API throws (a stranger's 404, offline) goes straight up, with no second look", async () => {
    const a = deps();
    const look = vi.fn(async () => Promise.reject(Object.assign(new Error('x'), { status: 404 })));
    await expect(lookWithStorage({ userId: () => 'u1', look, deps: a.d })).rejects.toMatchObject({ status: 404 });
    expect(look).toHaveBeenCalledTimes(1);
  });
});
