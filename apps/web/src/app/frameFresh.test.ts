import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ live: vi.fn(), framed: true, reload: vi.fn(), drop: vi.fn(async () => undefined) }));
vi.mock('./liveBuild', () => ({ fetchLiveBuild: h.live, OPEN_CHECK_MS: 1500 }));
vi.mock('./offlineCopy', () => ({ dropOfflineCopy: h.drop }));
vi.mock('./appUpdate', () => ({ isFramed: () => h.framed, pageActions: { reload: h.reload } }));

import { FRAME_RELOAD_KEY, reloadStaleFrame } from './frameFresh';

function setBuildId(id: string | null) {
  document.querySelector('meta[name="cc-build"]')?.remove();
  if (id === null) return;
  const meta = document.createElement('meta');
  meta.name = 'cc-build';
  meta.content = id;
  document.head.appendChild(meta);
}

beforeEach(() => {
  h.framed = true;
  h.live.mockReset().mockResolvedValue('b2');
  h.reload.mockReset();
  h.drop.mockClear();
  window.sessionStorage.clear();
  setBuildId('b1');
  window.history.replaceState(null, '', '/e/LINKIDLINKIDLINK?c=CASEIDCASEIDCASE#KEYKEYKEYKEY');
});
afterEach(() => {
  setBuildId(null);
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('a frame that is behind reloads once', () => {
  it('behind: the offline copy is dropped, the reload happens, and the address (the # part with the key) is untouched', async () => {
    await expect(reloadStaleFrame()).resolves.toBe(true);
    expect(h.drop).toHaveBeenCalledTimes(1);
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.drop.mock.invocationCallOrder[0]).toBeLessThan(h.reload.mock.invocationCallOrder[0]!);
    expect(window.location.hash).toBe('#KEYKEYKEYKEY');
    expect(window.location.search).toBe('?c=CASEIDCASEIDCASE');
    expect(window.sessionStorage.getItem(FRAME_RELOAD_KEY)).toBe('b2');
  });

  it('only once for the same build: the page that comes back still old does not reload again (never a loop)', async () => {
    await reloadStaleFrame();
    await expect(reloadStaleFrame()).resolves.toBe(false);
    await expect(reloadStaleFrame()).resolves.toBe(false);
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('a build published later gets its own single reload', async () => {
    await reloadStaleFrame();
    h.live.mockResolvedValue('b3');
    await expect(reloadStaleFrame()).resolves.toBe(true);
    expect(h.reload).toHaveBeenCalledTimes(2);
  });

  it('the same build is live: nothing happens', async () => {
    h.live.mockResolvedValue('b1');
    await expect(reloadStaleFrame()).resolves.toBe(false);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('the check failed (no answer): nothing happens and the page draws as it is', async () => {
    h.live.mockResolvedValue(null);
    await expect(reloadStaleFrame()).resolves.toBe(false);
    h.live.mockRejectedValue(new Error('down'));
    await expect(reloadStaleFrame()).resolves.toBe(false);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('not in a frame, a development build, or offline: never asked, never reloaded', async () => {
    h.framed = false;
    await expect(reloadStaleFrame()).resolves.toBe(false);
    h.framed = true;
    setBuildId(null);
    await expect(reloadStaleFrame()).resolves.toBe(false);
    setBuildId('b1');
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    try {
      await expect(reloadStaleFrame()).resolves.toBe(false);
    } finally {
      Reflect.deleteProperty(navigator, 'onLine');
    }
    expect(h.live).not.toHaveBeenCalled();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('a browser that refuses storage inside the frame cannot promise "once": no reload at all', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    await expect(reloadStaleFrame()).resolves.toBe(false);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('a reload that throws is swallowed (the page just draws)', async () => {
    h.reload.mockImplementation(() => {
      throw new Error('no');
    });
    await expect(reloadStaleFrame()).resolves.toBe(false);
  });
});
