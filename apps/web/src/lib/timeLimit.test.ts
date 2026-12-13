import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FILE_BASE_MS, SMALL_CALL_MS, SyncTimeoutError, creditPause, fetchLimited, fileLimitMs, resetPauseCredit } from './timeLimit';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A request that never comes back, but stops when it is cancelled (like a real fetch). */
const hanging = (): typeof fetch => (_input, init) =>
  new Promise((_resolve, reject) => {
    const stop = () => reject(new DOMException('Aborted', 'AbortError'));
    if (init?.signal?.aborted) stop();
    else init?.signal?.addEventListener('abort', stop);
  });
/** A request that never comes back and ignores being cancelled. */
const deaf = (): typeof fetch => () => new Promise(() => undefined);

describe('the time limits', () => {
  it('a small call has 30 seconds; a file has 120 seconds plus 10 seconds for every started megabyte', () => {
    expect(SMALL_CALL_MS).toBe(30_000);
    expect(fileLimitMs()).toBe(FILE_BASE_MS);
    expect(fileLimitMs(0)).toBe(120_000);
    expect(fileLimitMs(1)).toBe(130_000);
    expect(fileLimitMs(5 * 1024 * 1024)).toBe(170_000);
    expect(fileLimitMs(5 * 1024 * 1024 + 1)).toBe(180_000);
  });
});

describe('fetchLimited', () => {
  it('cancels a request that never answers and throws SyncTimeoutError at the limit, not before', async () => {
    const seen: AbortSignal[] = [];
    const f: typeof fetch = (input, init) => {
      seen.push(init!.signal!);
      return hanging()(input, init);
    };
    const p = fetchLimited(f, '/x', {}, 30_000);
    const caught = p.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(seen[0]!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    const e = await caught;
    expect(e).toBeInstanceOf(SyncTimeoutError);
    expect((e as SyncTimeoutError).reason).toBe('timeout');
    expect(seen[0]!.aborted).toBe(true);
  });

  it('stops waiting even when the request ignores being cancelled', async () => {
    const caught = fetchLimited(deaf(), '/x', {}, 1_000).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(1_001);
    expect(await caught).toBeInstanceOf(SyncTimeoutError);
  });

  it('an answer in time is returned as it is, and the limit does not fire later', async () => {
    const res = new Response('{"ok":true}', { status: 200 });
    const out = await fetchLimited(async () => res, '/x', {}, 1_000);
    expect(out).toBe(res);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await out.json()).toEqual({ ok: true });
  });

  it('a body that never finishes is cut off at the limit as well', async () => {
    let cancelled = false;
    const stream = new ReadableStream({ cancel: () => void (cancelled = true) });
    const out = await fetchLimited(async (_i, init) => {
      init?.signal?.addEventListener('abort', () => void (cancelled = true));
      return new Response(stream, { status: 200 });
    }, '/x', {}, 1_000);
    await vi.advanceTimersByTimeAsync(1_001);
    expect(cancelled).toBe(true);
    expect(out.status).toBe(200);
  });

  it('the caller\'s own cancel still works and is not mistaken for a time-out', async () => {
    const own = new AbortController();
    const caught = fetchLimited(hanging(), '/x', { signal: own.signal }, 30_000).catch((e: unknown) => e);
    own.abort();
    const e = await caught;
    expect(e).not.toBeInstanceOf(SyncTimeoutError);
    expect((e as Error).name).toBe('AbortError');
    // (already cancelled before the call, too)
    const again = await fetchLimited(hanging(), '/x', { signal: own.signal }, 30_000).catch((x: unknown) => x);
    expect(again).not.toBeInstanceOf(SyncTimeoutError);
  });

  it('a second signal (the running pass) cancels it too', async () => {
    const pass = new AbortController();
    const caught = fetchLimited(hanging(), '/x', {}, 30_000, pass.signal).catch((e: unknown) => e);
    pass.abort();
    expect(((await caught) as Error).name).toBe('AbortError');
  });
});

describe('time the device paused the page does not count against a request', () => {
  it('a request that waited through a pause gets that time back; the limit still ends it afterwards', async () => {
    resetPauseCredit();
    const p = fetchLimited(hanging(), '/x', {}, 30_000);
    const caught = p.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(20_000);
    // (the heartbeat noticed the device had not run the page for 15 s)
    creditPause(15_000);
    await vi.advanceTimersByTimeAsync(10_001); // 30 s after the start: would have expired without the credit
    let settled = false;
    void caught.then(() => void (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await caught).toBeInstanceOf(SyncTimeoutError);
    resetPauseCredit();
  });

  it('a pause from before the request started is not credited to it', async () => {
    resetPauseCredit();
    creditPause(20_000);
    await vi.advanceTimersByTimeAsync(5);
    const p = fetchLimited(hanging(), '/x', {}, 30_000);
    const caught = p.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(30_001);
    expect(await caught).toBeInstanceOf(SyncTimeoutError);
    resetPauseCredit();
  });
});
