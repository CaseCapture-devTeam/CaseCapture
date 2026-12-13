import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropOfflineCopy } from './offlineCopy';

/** The hard recovery's first step: every service worker unregistered and every Cache Storage cache deleted. Nothing else of the dentist is touched. */
afterEach(() => {
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(globalThis, 'caches');
  vi.useRealTimers();
});

function setup(opts: { hang?: boolean } = {}) {
  const regs = [{ unregister: vi.fn(async () => true) }, { unregister: vi.fn(async () => Promise.reject(new Error('gone'))) }];
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistrations: vi.fn(async () => regs) } });
  const names = ['workbox-precache-v2-https://app.test/', 'heavy-engines', 'pdf-arabic'];
  const store = {
    keys: vi.fn(async () => (opts.hang ? new Promise<string[]>(() => undefined) : names)),
    delete: vi.fn(async () => true),
  };
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: store });
  return { regs, store, names };
}

describe('dropOfflineCopy', () => {
  it('unregisters every service worker and deletes every saved file cache (a failing one does not stop the others)', async () => {
    const { regs, store, names } = setup();
    localStorage.setItem('cc.theme', 'dark');
    await dropOfflineCopy();
    for (const r of regs) expect(r.unregister).toHaveBeenCalled();
    expect(store.delete.mock.calls.map((c) => (c as unknown[])[0])).toEqual(names);
    // the dentist's own things stay
    expect(localStorage.getItem('cc.theme')).toBe('dark');
    localStorage.clear();
  });

  it('never waits longer than its limit, and never throws', async () => {
    vi.useFakeTimers();
    setup({ hang: true });
    let done = false;
    void dropOfflineCopy(5000).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(4999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(done).toBe(true);
  });

  it('where there are no service workers or no Cache Storage, it simply returns', async () => {
    await expect(dropOfflineCopy()).resolves.toBeUndefined();
  });
});
