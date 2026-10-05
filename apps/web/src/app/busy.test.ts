import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUSY_MAX_MS, beginBusy, busyReasons, isBusy, resetBusy } from './busy';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  resetBusy();
});
afterEach(() => {
  resetBusy();
  vi.useRealTimers();
});

describe('busy registry', () => {
  it('is idle at first', () => {
    expect(isBusy()).toBe(false);
    expect(busyReasons()).toEqual([]);
  });

  it('is busy from begin until the returned function is called', () => {
    const end = beginBusy('export');
    expect(isBusy()).toBe(true);
    expect(busyReasons()).toEqual(['export']);
    end();
    expect(isBusy()).toBe(false);
  });

  it('counts several jobs: busy until the last one ends', () => {
    const a = beginBusy('export');
    const b = beginBusy('photos');
    a();
    expect(isBusy()).toBe(true);
    expect(busyReasons()).toEqual(['photos']);
    b();
    expect(isBusy()).toBe(false);
  });

  it('ending twice does not end another job of the same kind', () => {
    const a = beginBusy('export');
    const b = beginBusy('export');
    a();
    a();
    expect(isBusy()).toBe(true);
    b();
    expect(isBusy()).toBe(false);
  });

  it('a job that never reports back stops counting after a while', () => {
    beginBusy('stuck');
    vi.advanceTimersByTime(BUSY_MAX_MS - 1);
    expect(isBusy()).toBe(true);
    vi.advanceTimersByTime(2);
    expect(isBusy()).toBe(false);
  });
});
