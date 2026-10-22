import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ live: vi.fn(), forceUpdate: vi.fn(), verify: vi.fn(), isLinkPage: (p: string) => /^\/(?:j|s|p|e|dr)(?:\/|$)/.test(p), framed: false, frame: vi.fn() }));
vi.mock('./frameFresh', () => ({ reloadStaleFrame: h.frame }));
vi.mock('./liveBuild', () => ({ fetchLiveBuild: h.live, OPEN_CHECK_MS: 1500 }));
vi.mock('./appUpdate', () => ({
  forceUpdate: h.forceUpdate,
  verifyAfterUpdate: h.verify,
  RELOAD_WATCHDOG_MS: 30_000,
  isLinkPage: h.isLinkPage,
  isFramed: () => h.framed,
  cannotSelfReload: () => h.framed || h.isLinkPage(window.location.pathname),
}));

import { beginOpenFetch, openUpdateCheck, resetOpenFetch } from './openUpdate';

function setBuildId(id: string | null) {
  document.querySelector('meta[name="cc-build"]')?.remove();
  if (id === null) return;
  const meta = document.createElement('meta');
  meta.name = 'cc-build';
  meta.content = id;
  document.head.appendChild(meta);
}
let online = true;

beforeEach(() => {
  online = true;
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  h.live.mockReset().mockResolvedValue('b2');
  h.forceUpdate.mockReset().mockResolvedValue('failed');
  h.verify.mockReset().mockResolvedValue('none');
  h.framed = false;
  h.frame.mockReset().mockResolvedValue(false);
  resetOpenFetch();
  setBuildId('b1');
  window.history.pushState({}, '', '/cases');
});
afterEach(() => {
  setBuildId(null);
  Reflect.deleteProperty(navigator, 'onLine');
});

describe('the update at open (before anything is drawn)', () => {
  it('a newer build is live: the update is forced right away, for that build, with the 1.5 s question', async () => {
    await openUpdateCheck();
    expect(h.live).toHaveBeenCalledWith(1500);
    expect(h.forceUpdate).toHaveBeenCalledWith('open', 'b2');
  });

  it('the update could not be done: it returns, so the saved version opens', async () => {
    h.forceUpdate.mockResolvedValue('failed');
    await expect(openUpdateCheck()).resolves.toBeUndefined();
  });

  it('the same build is live: nothing happens', async () => {
    h.live.mockResolvedValue('b1');
    await openUpdateCheck();
    expect(h.forceUpdate).not.toHaveBeenCalled();
  });

  it('no answer (offline, slow, the file is missing): nothing happens and the saved version opens', async () => {
    h.live.mockResolvedValue(null);
    await openUpdateCheck();
    expect(h.forceUpdate).not.toHaveBeenCalled();
  });

  it('offline from the start: the question is not even asked', async () => {
    online = false;
    await openUpdateCheck();
    expect(h.live).not.toHaveBeenCalled();
    expect(h.forceUpdate).not.toHaveBeenCalled();
  });

  it.each(['/s/AbCdEfGh', '/p/AbCdEfGhIjKlMnOp', '/j/inv123', '/e/abc', '/dr/maya'])('%s (a link page) is never asked and never reloaded', async (path) => {
    window.history.pushState({}, '', path);
    await openUpdateCheck();
    expect(h.live).not.toHaveBeenCalled();
    expect(h.forceUpdate).not.toHaveBeenCalled();
  });

  it('a page inside a frame (the link for another app in another company system) is never asked and never reloaded, on any address', async () => {
    h.framed = true;
    await openUpdateCheck();
    expect(h.live).not.toHaveBeenCalled();
    expect(h.forceUpdate).not.toHaveBeenCalled();
  });

  it('a frame is asked about being behind (frameFresh) and, when it was sent to reload, nothing else runs and nothing is drawn for a moment', async () => {
    vi.useFakeTimers();
    try {
      h.framed = true;
      h.frame.mockResolvedValue(true);
      let done = false;
      void openUpdateCheck().then(() => (done = true));
      await vi.advanceTimersByTimeAsync(1000);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(4000);
      expect(done).toBe(true);
      expect(h.frame).toHaveBeenCalledTimes(1);
      expect(h.verify).not.toHaveBeenCalled();
      expect(h.forceUpdate).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a frame that is not behind opens at once, as before; a page that is not a frame never asks frameFresh', async () => {
    h.framed = true;
    await openUpdateCheck();
    expect(h.frame).toHaveBeenCalledTimes(1);
    expect(h.forceUpdate).not.toHaveBeenCalled();
    h.framed = false;
    h.frame.mockClear();
    await openUpdateCheck();
    expect(h.frame).not.toHaveBeenCalled();
  });

  it('a development build (no build id) is never asked', async () => {
    setBuildId(null);
    await openUpdateCheck();
    expect(h.live).not.toHaveBeenCalled();
    expect(h.forceUpdate).not.toHaveBeenCalled();
  });

  it('the question goes out once, as early as it is started, and the check uses that same answer', async () => {
    const early = beginOpenFetch();
    expect(beginOpenFetch()).toBe(early);
    await openUpdateCheck();
    expect(h.live).toHaveBeenCalledTimes(1);
  });

  it('whatever goes wrong, it never throws', async () => {
    h.forceUpdate.mockRejectedValue(new Error('boom'));
    await expect(openUpdateCheck()).resolves.toBeUndefined();
    h.verify.mockRejectedValue(new Error('boom'));
    await expect(openUpdateCheck()).resolves.toBeUndefined();
  });
});

describe('a page that comes back from an update reload checks itself first', () => {
  /** The "Updating…" ring that index.html puts back on such a page. */
  function ringOn() {
    const box = document.createElement('div');
    box.id = 'cc-boot';
    box.setAttribute('data-kind', 'u');
    document.body.append(box);
    const loader = { set: vi.fn(), done: vi.fn(), fail: vi.fn(() => box.remove()) };
    (window as unknown as { __ccLoader: typeof loader }).__ccLoader = loader;
    return loader;
  }
  afterEach(() => {
    document.getElementById('cc-boot')?.remove();
    Reflect.deleteProperty(window, '__ccLoader');
    vi.useRealTimers();
  });

  it('the check runs with the answer of the question at open, before anything else', async () => {
    await openUpdateCheck();
    expect(h.verify).toHaveBeenCalledTimes(1);
    const liveOf = h.verify.mock.calls[0]![0] as () => Promise<string | null>;
    await expect(liveOf()).resolves.toBe('b2');
    expect(h.live).toHaveBeenCalledTimes(1);
    expect(h.verify.mock.invocationCallOrder[0]).toBeLessThan(h.forceUpdate.mock.invocationCallOrder[0]!);
  });

  it('it is the new build: the ring goes and the app opens', async () => {
    h.verify.mockResolvedValue('ok');
    h.live.mockResolvedValue('b1');
    const loader = ringOn();
    await openUpdateCheck();
    expect(loader.fail).toHaveBeenCalled();
    expect(h.forceUpdate).not.toHaveBeenCalled();
  });

  it('still old, the hard recovery is replacing the page: nothing else is tried', async () => {
    vi.useFakeTimers();
    h.verify.mockResolvedValue('recovering');
    ringOn();
    const done = openUpdateCheck();
    await vi.advanceTimersByTimeAsync(10);
    expect(h.forceUpdate).not.toHaveBeenCalled();
    // (a page that is still here 30 s later opens as it is)
    await vi.advanceTimersByTimeAsync(30_000);
    await done;
  });

  it('it could not be done now (offline, or still old after the recovery): "Could not update now. We will try again.", then the app opens', async () => {
    vi.useFakeTimers();
    h.verify.mockResolvedValue('later');
    const loader = ringOn();
    await openUpdateCheck();
    expect(h.forceUpdate).not.toHaveBeenCalled();
    expect(loader.set).toHaveBeenCalledWith(0, 'later');
    expect(loader.fail).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    expect(loader.fail).toHaveBeenCalled();
  });
});
