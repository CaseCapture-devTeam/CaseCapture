import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOADER_APP_PCT, LOADER_DOWNLOAD_END, afterPaint, downloadMeter, loaderDone, loaderFail, loaderSet, startCreep } from './bootLoader';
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

  it('a creep rises toward its end but never reaches it', () => {
    install();
    const stop = startCreep(45, 85, 'download', 5000);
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
