import { describe, expect, it, vi } from 'vitest';
import { importIdle, importStarted, runLimited, whenImportIdle } from './importQueue';

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe('runLimited: photos a few at a time', () => {
  it('never has more than the limit in flight, and answers in the order of the items', async () => {
    let inFlight = 0;
    let peak = 0;
    const done: number[] = [];
    const items = Array.from({ length: 9 }, (_, i) => i);
    const out = await runLimited(items, 2, async (i) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      // later items finish sooner: the order of the answers must still be the order of the items
      await new Promise((r) => setTimeout(r, 12 - i));
      done.push(i);
      inFlight--;
      return i * 10;
    });
    expect(peak).toBe(2);
    expect(out.map((o) => (o.ok ? o.value : null))).toEqual(items.map((i) => i * 10));
    expect(done).toHaveLength(9);
  });

  it('one at a time when the limit is 1', async () => {
    let inFlight = 0;
    let peak = 0;
    await runLimited([1, 2, 3, 4], 1, async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await tick();
      inFlight--;
    });
    expect(peak).toBe(1);
  });

  it('a photo that fails does not stall the rest, and its place holds the error', async () => {
    const out = await runLimited(['a', 'b', 'c', 'd'], 2, async (s) => {
      if (s === 'b') throw new Error('bad photo');
      return s.toUpperCase();
    });
    expect(out.map((o) => o.ok)).toEqual([true, false, true, true]);
    expect((out[1] as { ok: false; error: unknown }).error).toBeInstanceOf(Error);
    expect(out[3]).toEqual({ ok: true, value: 'D' });
  });

  it('works with no items and with a limit larger than the list', async () => {
    expect(await runLimited([], 2, async () => 1)).toEqual([]);
    expect(await runLimited([1], 8, async (x) => x)).toEqual([{ ok: true, value: 1 }]);
  });
});

describe('the import flag', () => {
  it('is busy between start and end (also with two imports at once) and calls the waiters when the last one ends', () => {
    expect(importIdle()).toBe(true);
    const endA = importStarted(3);
    const endB = importStarted(2);
    expect(importIdle()).toBe(false);
    const fn = vi.fn();
    whenImportIdle(fn);
    endA();
    endA(); // ending twice changes nothing
    expect(fn).not.toHaveBeenCalled();
    endB();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(importIdle()).toBe(true);
  });

  it('whenImportIdle runs at once when nothing is importing, and a cancelled wait never runs', () => {
    const now = vi.fn();
    whenImportIdle(now);
    expect(now).toHaveBeenCalledTimes(1);
    const end = importStarted();
    const later = vi.fn();
    const cancel = whenImportIdle(later);
    cancel();
    end();
    expect(later).not.toHaveBeenCalled();
  });
});
