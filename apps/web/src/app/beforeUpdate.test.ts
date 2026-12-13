import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BEFORE_UPDATE_CAP_MS, beforeUpdateNames, onBeforeUpdate, resetBeforeUpdate, runBeforeUpdate } from './beforeUpdate';

beforeEach(() => {
  vi.useFakeTimers();
  resetBeforeUpdate();
});
afterEach(() => vi.useRealTimers());

describe('putting things away before an update', () => {
  it('runs every registered function at once and waits for all of them', async () => {
    const order: string[] = [];
    onBeforeUpdate('a', async () => {
      await new Promise((r) => setTimeout(r, 500));
      order.push('a');
    });
    onBeforeUpdate('b', () => void order.push('b'));
    const done = vi.fn();
    void runBeforeUpdate().then(done);
    await vi.advanceTimersByTimeAsync(100);
    expect(order).toEqual(['b']);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(order).toEqual(['b', 'a']);
    expect(done).toHaveBeenCalled();
  });

  it('never waits longer than the cap (3 seconds by default)', async () => {
    onBeforeUpdate('stuck', () => new Promise<void>(() => undefined));
    const done = vi.fn();
    void runBeforeUpdate().then(done);
    await vi.advanceTimersByTimeAsync(BEFORE_UPDATE_CAP_MS - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalled();
    expect(BEFORE_UPDATE_CAP_MS).toBe(3000);
  });

  it('a function that throws or rejects stops nothing', async () => {
    const ok = vi.fn();
    onBeforeUpdate('throws', () => {
      throw new Error('x');
    });
    onBeforeUpdate('rejects', () => Promise.reject(new Error('y')));
    onBeforeUpdate('ok', ok);
    await expect(runBeforeUpdate()).resolves.toBeUndefined();
    expect(ok).toHaveBeenCalled();
  });

  it('with nothing registered it returns at once; a name registered twice keeps the newest; the returned function removes it', async () => {
    await expect(runBeforeUpdate()).resolves.toBeUndefined();
    const first = vi.fn();
    const second = vi.fn();
    onBeforeUpdate('same', first);
    const off = onBeforeUpdate('same', second);
    await runBeforeUpdate();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(beforeUpdateNames()).toEqual(['same']);
    off();
    expect(beforeUpdateNames()).toEqual([]);
  });
});
