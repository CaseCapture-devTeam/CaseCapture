import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ applyNowIfSafe: vi.fn(() => false), noteChunkTrouble: vi.fn() }));
vi.mock('./appUpdate', () => ({ applyNowIfSafe: h.applyNowIfSafe, noteChunkTrouble: h.noteChunkTrouble }));

import { IMPORT_RETRY_MS, RECOVER_EVERY_MS, importWithRetry, isChunkLoadError, recoverFromChunkTrouble, startChunkRecovery } from './chunkRecovery';

beforeEach(() => {
  vi.useFakeTimers();
  h.applyNowIfSafe.mockReset().mockReturnValue(false);
  h.noteChunkTrouble.mockReset();
});
afterEach(() => vi.useRealTimers());

const chunkError = () => new TypeError('Failed to fetch dynamically imported module: https://app.example/assets/Editor-abc.js');

describe('isChunkLoadError', () => {
  it.each([
    'Failed to fetch dynamically imported module: https://x/assets/a.js',
    'error loading dynamically imported module: https://x/assets/a.js',
    'Importing a module script failed.',
    'Unable to preload CSS for /assets/a.css',
    'Failed to load module script: Expected a JavaScript module script but the server responded with a MIME type of "text/html".',
  ])('recognises: %s', (message) => {
    expect(isChunkLoadError(new TypeError(message))).toBe(true);
  });

  it('does not take other errors for it', () => {
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError({})).toBe(false);
  });
});

describe('importWithRetry', () => {
  it('a part that loads is returned at once, no retry, no trouble', async () => {
    const load = vi.fn().mockResolvedValue({ default: 1 });
    await expect(importWithRetry(load)).resolves.toEqual({ default: 1 });
    expect(load).toHaveBeenCalledTimes(1);
    expect(h.noteChunkTrouble).not.toHaveBeenCalled();
  });

  it('one quiet retry after a blink of the network: it works the second time, the page is not told it is old', async () => {
    const load = vi.fn().mockRejectedValueOnce(chunkError()).mockResolvedValueOnce({ default: 2 });
    const run = importWithRetry(load);
    await vi.advanceTimersByTimeAsync(IMPORT_RETRY_MS - 1);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2);
    await expect(run).resolves.toEqual({ default: 2 });
    expect(load).toHaveBeenCalledTimes(2);
    expect(h.noteChunkTrouble).not.toHaveBeenCalled();
  });

  it('fails twice: the page is told it is old, and the error goes on (once, never a third try)', async () => {
    const load = vi.fn().mockRejectedValue(chunkError());
    const run = importWithRetry(load);
    const settled = run.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(IMPORT_RETRY_MS + 10);
    expect(isChunkLoadError(await settled)).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
    expect(h.noteChunkTrouble).toHaveBeenCalledTimes(1);
  });

  it('an error that is not a missing part is passed on at once, untouched', async () => {
    const load = vi.fn().mockRejectedValue(new Error('the screen has a bug'));
    await expect(importWithRetry(load)).rejects.toThrow('the screen has a bug');
    expect(load).toHaveBeenCalledTimes(1);
    expect(h.noteChunkTrouble).not.toHaveBeenCalled();
  });
});

describe('vite:preloadError', () => {
  it('tells the updater the page is old, and does not swallow the error (no preventDefault)', () => {
    const stop = startChunkRecovery();
    const event = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(event);
    expect(h.noteChunkTrouble).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(false);
    stop();
    window.dispatchEvent(new Event('vite:preloadError'));
    expect(h.noteChunkTrouble).toHaveBeenCalledTimes(1);
  });
});

describe('recoverFromChunkTrouble', () => {
  it('looks for a safe moment now and every second, and stops as soon as the update is under way', async () => {
    h.applyNowIfSafe.mockReturnValueOnce(false).mockReturnValueOnce(false).mockReturnValue(true);
    recoverFromChunkTrouble();
    expect(h.noteChunkTrouble).toHaveBeenCalledTimes(1);
    expect(h.applyNowIfSafe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RECOVER_EVERY_MS);
    expect(h.applyNowIfSafe).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(RECOVER_EVERY_MS);
    expect(h.applyNowIfSafe).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(RECOVER_EVERY_MS * 5);
    expect(h.applyNowIfSafe).toHaveBeenCalledTimes(3);
  });

  it('the returned function stops the looking (the screen went away)', async () => {
    const stop = recoverFromChunkTrouble();
    stop();
    h.applyNowIfSafe.mockClear();
    await vi.advanceTimersByTimeAsync(RECOVER_EVERY_MS * 3);
    expect(h.applyNowIfSafe).not.toHaveBeenCalled();
  });
});
