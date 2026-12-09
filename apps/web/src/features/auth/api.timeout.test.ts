import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, isApiError, publicCall } from './api';

/** Every call to our own server has a time limit: a server that never answers is "could not reach it", marked as a time-out, and never hangs the sync. */
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const hanging = () =>
  vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }),
  );

describe('our own server not answering', () => {
  it('a plain call is given up on after 30 seconds as an offline-like ApiError with reason "timeout"', async () => {
    const f = hanging();
    vi.stubGlobal('fetch', f);
    const caught = publicCall('GET', '/app-config').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(29_000);
    let settled = false;
    void caught.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1_500);
    const e = await caught;
    expect(isApiError(e)).toBe(true);
    expect(e).toBeInstanceOf(ApiError);
    // Same code as "no internet", so every screen that handles that handles this too.
    expect(e).toMatchObject({ status: 0, code: 'offline', reason: 'timeout' });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('a call that fails because there is no internet is not marked as a time-out', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    const e = await publicCall('GET', '/app-config').catch((x: unknown) => x);
    expect(e).toMatchObject({ status: 0, code: 'offline', reason: null });
  });

  it('a call that is answered in time is not touched', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    expect(await publicCall('GET', '/x')).toEqual({ ok: true });
  });
});
