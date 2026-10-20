import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOADER_APP_PCT, LOADER_DOWNLOAD_END, UPDATE_LATER_MS, afterPaint, downloadMeter, hideUpdateScreen, isUpdateScreenShowing, loaderDone, loaderFail, loaderSet, showUpdateLater, showUpdateScreen, startCreep } from './bootLoader';
import { readBodyBytes } from './bodyProgress';

type Call = [string, ...unknown[]];
let calls: Call[];
const install = () => {
  (window as unknown as { __ccLoader: unknown }).__ccLoader = {
    set: (...a: unknown[]) => calls.push(['set', ...a]),
    done: () => calls.push(['done']),
    fail: () => calls.push(['fail']),
  };
};
const sets = () => calls.filter((c) => c[0] === 'set').map((c) => c[1] as number);

beforeEach(() => {
  calls = [];
  vi.useFakeTimers();
});
afterEach(() => {
  delete (window as unknown as { __ccLoader?: unknown }).__ccLoader;
  delete (window as unknown as { __ccLoaderStart?: unknown }).__ccLoaderStart;
  vi.useRealTimers();
});

describe('the bridge to the loading screen', () => {
  it('is a quiet no-op where the loading screen is not there', () => {
    expect(() => {
      loaderSet(50, 'download');
      loaderDone();
      loaderFail();
      downloadMeter().stop();
    }).not.toThrow();
  });

  it('passes set, done and fail on, and a loading screen that throws never breaks the page', () => {
    install();
    loaderSet(45, 'app');
    loaderDone();
    loaderFail();
    expect(calls).toEqual([['set', 45, 'app'], ['done'], ['fail']]);
    (window as unknown as { __ccLoader: unknown }).__ccLoader = {
      set: () => {
        throw new Error('x');
      },
      done: () => {
        throw new Error('x');
      },
      fail: () => {
        throw new Error('x');
      },
    };
    expect(() => {
      loaderSet(1);
      loaderDone();
      loaderFail();
    }).not.toThrow();
  });

  it('afterPaint runs once, after two frames or after a timer when the tab does not draw, and can be cancelled', () => {
    const fn = vi.fn();
    afterPaint(fn);
    vi.advanceTimersByTime(300);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(1);
    const later = vi.fn();
    afterPaint(later)();
    vi.advanceTimersByTime(1000);
    expect(later).not.toHaveBeenCalled();
  });

  it('a creep rises toward its end but never reaches it, and tells the screen it is only a creep', () => {
    install();
    const stop = startCreep(45, 85, 'download', 5000);
    expect(calls[0]).toEqual(['set', expect.any(Number), 'download', true]);
    vi.advanceTimersByTime(60_000);
    stop();
    const last = sets().at(-1)!;
    expect(last).toBeGreaterThan(80);
    expect(last).toBeLessThan(85);
    const n = calls.length;
    vi.advanceTimersByTime(5000);
    expect(calls.length).toBe(n);
  });
});

describe('the ring while the locked page downloads', () => {
  it('starts at 45 "download" and follows the fraction that arrived (45 at none, 85 at all of it)', () => {
    install();
    const m = downloadMeter();
    expect(calls[0]).toEqual(['set', LOADER_APP_PCT, 'download']);
    m.onProgress(0);
    m.onProgress(0.5);
    m.onProgress(1);
    m.stop();
    expect(sets().slice(1)).toEqual([45, 65, LOADER_DOWNLOAD_END]);
    // a known size means no creep, ever
    vi.advanceTimersByTime(30_000);
    expect(sets()).toHaveLength(4);
  });

  it('keeps moving by itself when the size is not known, and stops when told to', () => {
    install();
    const m = downloadMeter();
    m.onProgress(null);
    vi.advanceTimersByTime(600);
    expect(sets()).toEqual([45]);
    vi.advanceTimersByTime(5000);
    expect(sets().at(-1)!).toBeGreaterThan(55);
    m.stop();
    const n = calls.length;
    vi.advanceTimersByTime(5000);
    expect(calls.length).toBe(n);
  });

  it('a stop before the creep starts cancels it', () => {
    install();
    const m = downloadMeter();
    m.stop();
    vi.advanceTimersByTime(10_000);
    expect(sets()).toEqual([45]);
  });
});

describe('reading a body and counting the bytes', () => {
  const bytes = new Uint8Array(1000).map((_, i) => i % 251);
  function chunked(parts: Uint8Array[], headers: Record<string, string>): Response {
    let i = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (i < parts.length) c.enqueue(parts[i++]);
        else c.close();
      },
    });
    return new Response(body, { headers });
  }

  beforeEach(() => vi.useRealTimers());

  it('reports the fraction against Content-Length and returns the same bytes', async () => {
    const seen: (number | null)[] = [];
    const res = chunked([bytes.slice(0, 250), bytes.slice(250, 500), bytes.slice(500)], { 'content-length': '1000' });
    const out = await readBodyBytes(res, (f) => seen.push(f));
    expect(out).toEqual(bytes);
    expect(seen).toEqual([0, 0.25, 0.5, 1]);
  });

  it('says "unknown" (null) when there is no size or the answer is compressed', async () => {
    const a: (number | null)[] = [];
    await readBodyBytes(chunked([bytes.slice(0, 500), bytes.slice(500)], {}), (f) => a.push(f));
    expect(a.every((f) => f === null)).toBe(true);
    const b: (number | null)[] = [];
    const out = await readBodyBytes(chunked([bytes], { 'content-length': '300', 'content-encoding': 'gzip' }), (f) => b.push(f));
    expect(out).toEqual(bytes);
    expect(b.every((f) => f === null)).toBe(true);
  });

  it('without a listener (or a reader) it simply reads the whole answer', async () => {
    expect(await readBodyBytes(new Response(bytes as BodyInit))).toEqual(bytes);
    const noStream = { arrayBuffer: async () => bytes.buffer, body: null, headers: new Headers() } as unknown as Response;
    expect(await readBodyBytes(noStream, () => undefined)).toEqual(bytes);
  });
});

describe('the offline worker waits for the link page', () => {
  const fresh = async () => {
    vi.resetModules();
    return import('./bootLoader');
  };
  afterEach(() => window.history.pushState({}, '', '/'));

  it('knows the link addresses', async () => {
    const { isLinkPath } = await fresh();
    for (const p of ['/s/AbCd', '/p/AbCd', '/j/AbCd', '/e/AbCd']) expect(isLinkPath(p)).toBe(true);
    for (const p of ['/', '/s', '/s/', '/settings/sync', '/portfolio', '/dr/x', '/cases/s/x']) expect(isLinkPath(p)).toBe(false);
  });

  it('runs at once on any other page, and where the loading screen is not up', async () => {
    const m = await fresh();
    const fn = vi.fn();
    m.afterLinkPageShown(fn);
    expect(fn).toHaveBeenCalledTimes(1);
    window.history.pushState({}, '', '/s/AbCdEfGh');
    m.afterLinkPageShown(fn); // a link address but no loading screen (an in-app navigation)
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('on a link page waits for the page to be drawn (done) and a short pause, and also for a page that showed its own message (fail)', async () => {
    window.history.pushState({}, '', '/s/AbCdEfGh');
    install();
    const m = await fresh();
    const fn = vi.fn();
    m.afterLinkPageShown(fn);
    vi.advanceTimersByTime(10_000);
    expect(fn).not.toHaveBeenCalled();
    m.loaderDone();
    vi.advanceTimersByTime(1400);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(fn).toHaveBeenCalledTimes(1);

    const failed = vi.fn();
    const m2 = await fresh();
    m2.afterLinkPageShown(failed);
    m2.loaderFail();
    vi.advanceTimersByTime(1600);
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it('does not wait for ever for a page that never finishes, and can be cancelled', async () => {
    window.history.pushState({}, '', '/p/AbCdEfGh');
    install();
    const m = await fresh();
    const late = vi.fn();
    m.afterLinkPageShown(late);
    vi.advanceTimersByTime(29_000);
    expect(late).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2000);
    expect(late).toHaveBeenCalledTimes(1);

    const cancelled = vi.fn();
    const cancel = m.afterLinkPageShown(cancelled);
    cancel();
    m.loaderDone();
    vi.advanceTimersByTime(60_000);
    expect(cancelled).not.toHaveBeenCalled();
  });
});

describe('the update screen ("Updating to the latest version…")', () => {
  it('is a quiet no-op where the loading screen script is not there (tests, development)', () => {
    expect(showUpdateScreen()).toBe(false);
    expect(() => hideUpdateScreen()).not.toThrow();
  });

  it('asks the page for the update kind, then keeps the ring creeping with the "update" step until it is hidden', () => {
    const start = vi.fn(() => {
      install();
      return true;
    });
    (window as unknown as { __ccLoaderStart: unknown }).__ccLoaderStart = start;
    expect(showUpdateScreen()).toBe(true);
    expect(start).toHaveBeenCalledWith('u');
    expect(calls.some((c) => c[0] === 'set' && c[2] === 'update' && c[3] === true)).toBe(true);
    vi.advanceTimersByTime(3000);
    expect(Math.max(...sets())).toBeGreaterThan(20);
    expect(Math.max(...sets())).toBeLessThan(92);
    hideUpdateScreen();
    expect(calls.at(-1)).toEqual(['fail']);
    const n = calls.length;
    vi.advanceTimersByTime(3000);
    expect(calls.length).toBe(n);
  });

  it('a screen that throws never breaks the page', () => {
    (window as unknown as { __ccLoaderStart: unknown }).__ccLoaderStart = () => {
      throw new Error('x');
    };
    expect(showUpdateScreen()).toBe(false);
  });
});

describe('the update could not be done now ("Could not update now. We will try again.")', () => {
  function screen(kind = 'u') {
    const box = document.createElement('div');
    box.id = 'cc-boot';
    box.setAttribute('data-kind', kind);
    document.body.append(box);
    install();
    return box;
  }
  afterEach(() => document.getElementById('cc-boot')?.remove());

  it('knows when the update screen is on (not a link page screen, not one that is fading out)', () => {
    expect(isUpdateScreenShowing()).toBe(false);
    const box = screen('p');
    expect(isUpdateScreenShowing()).toBe(false);
    box.setAttribute('data-kind', 'u');
    expect(isUpdateScreenShowing()).toBe(true);
    box.classList.add('ccb-out');
    expect(isUpdateScreenShowing()).toBe(false);
  });

  it('says so, then the screen goes away and the app carries on', () => {
    screen();
    showUpdateLater();
    expect(calls).toContainEqual(['set', 0, 'later']);
    expect(calls.some((c) => c[0] === 'fail')).toBe(false);
    vi.advanceTimersByTime(UPDATE_LATER_MS);
    expect(calls.at(-1)).toEqual(['fail']);
  });

  it('with no update screen on, it only makes sure nothing is left in the way', () => {
    install();
    showUpdateLater();
    expect(calls).toEqual([['fail']]);
  });
});
