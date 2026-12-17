import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LazyEngine } from './lazy';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('LazyEngine lets an engine go when nobody uses it', () => {
  it('releases (and closes) the engine after the idle time, and loads it again on the next call', async () => {
    const close = vi.fn();
    let loads = 0;
    const lazy = new LazyEngine(async () => ({ n: ++loads }), 1000, undefined, { idleMs: 60_000, close });
    expect(await lazy.get()).toEqual({ n: 1 });
    expect(lazy.isReady).toBe(true);

    await vi.advanceTimersByTimeAsync(59_000);
    expect(close).not.toHaveBeenCalled();
    // using it again moves the idle time
    expect(await lazy.get()).toEqual({ n: 1 });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(close).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2_000);
    expect(close).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledWith({ n: 1 });
    expect(lazy.isReady).toBe(false);
    expect(await lazy.get()).toEqual({ n: 2 });
  });

  it('without idleMs it keeps the engine (the old behaviour)', async () => {
    const close = vi.fn();
    const lazy = new LazyEngine(async () => ({}), 1000, undefined, { close });
    await lazy.get();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(close).not.toHaveBeenCalled();
    expect(lazy.isReady).toBe(true);
  });

  it('a close that throws does not break the release', async () => {
    const lazy = new LazyEngine(async () => ({}), 1000, undefined, {
      idleMs: 1000,
      close: () => {
        throw new Error('gone');
      },
    });
    await lazy.get();
    await vi.advanceTimersByTimeAsync(1500);
    expect(lazy.isReady).toBe(false);
  });
});

describe('the sorter is made ready only when no import is running', () => {
  it('warmSorterWhenIdle waits for the import to end and then a few seconds', async () => {
    const warmFace = vi.fn();
    const warmEmbed = vi.fn();
    vi.resetModules();
    vi.doMock('./faceDetect', () => ({ faceCheck: () => ({ warm: warmFace }) }));
    vi.doMock('./embedPhoto', () => ({ photoEmbedder: () => ({ warm: warmEmbed }) }));
    Object.defineProperty(navigator, 'deviceMemory', { value: 8, configurable: true });
    const { warmSorterWhenIdle, WARM_DELAY_MS } = await import('./warm');
    const queue = await import('../importQueue');
    const end = queue.importStarted(3);
    warmSorterWhenIdle();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(warmFace).not.toHaveBeenCalled();
    end();
    await vi.advanceTimersByTimeAsync(WARM_DELAY_MS - 1);
    expect(warmFace).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(warmFace).toHaveBeenCalledTimes(1);
    expect(warmEmbed).toHaveBeenCalledTimes(1);

    // a small device: the face finder only, never the fingerprint model
    Object.defineProperty(navigator, 'deviceMemory', { value: 4, configurable: true });
    warmFace.mockClear();
    warmEmbed.mockClear();
    warmSorterWhenIdle();
    await vi.advanceTimersByTimeAsync(WARM_DELAY_MS + 1);
    expect(warmFace).toHaveBeenCalledTimes(1);
    expect(warmEmbed).not.toHaveBeenCalled();
    Reflect.deleteProperty(navigator, 'deviceMemory');
    vi.doUnmock('./faceDetect');
    vi.doUnmock('./embedPhoto');
  });
});

describe('LazyEngine.failed', () => {
  it('is true after a load that failed, false while it works or before any try', async () => {
    let ok = false;
    const lazy = new LazyEngine(async () => {
      if (!ok) throw new Error('blocked');
      return { n: 1 };
    }, 1000);
    expect(lazy.failed).toBe(false);
    expect(await lazy.get()).toBeNull();
    expect(lazy.failed).toBe(true);
    ok = true;
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await lazy.get()).toEqual({ n: 1 });
    expect(lazy.failed).toBe(false);
  });
});
