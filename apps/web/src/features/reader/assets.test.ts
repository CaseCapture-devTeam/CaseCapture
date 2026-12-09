import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OCR_BASE, OCR_CORE_PLAIN, OCR_CORE_SIMD, OCR_WORKER_FILE, ocrLangFile, prepareReaderOffline, resetPrepareForTests } from './assets';

const ok = (n = 3) => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(n) }) as unknown as Response;
const idleNow = async () => undefined;

beforeEach(() => resetPrepareForTests());
afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(navigator, 'connection', { value: undefined, configurable: true });
});

describe('prepareReaderOffline', () => {
  it('fetches the worker, the core for this device and English from our own /ocr/ folder, one after the other', async () => {
    const fetchFn = vi.fn(async () => ok());
    const done = await prepareReaderOffline({ fetchFn: fetchFn as never, whenIdle: idleNow });
    expect(done).toHaveLength(3);
    expect(done[0]).toBe(OCR_WORKER_FILE);
    expect([OCR_CORE_SIMD, OCR_CORE_PLAIN]).toContain(done[1]);
    expect(done[2]).toBe(ocrLangFile('eng'));
    for (const call of fetchFn.mock.calls) expect((call as unknown[])[0] as string).toMatch(new RegExp('^' + OCR_BASE));
    expect(JSON.stringify(fetchFn.mock.calls)).not.toContain('http');
  });

  it('runs once per session', async () => {
    const fetchFn = vi.fn(async () => ok());
    await prepareReaderOffline({ fetchFn: fetchFn as never, whenIdle: idleNow });
    const again = await prepareReaderOffline({ fetchFn: fetchFn as never, whenIdle: idleNow });
    expect(again).toEqual([]);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('does nothing when the browser asked to save data', async () => {
    Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true });
    const fetchFn = vi.fn(async () => ok());
    expect(await prepareReaderOffline({ fetchFn: fetchFn as never, whenIdle: idleNow })).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('does nothing while offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fetchFn = vi.fn(async () => ok());
    expect(await prepareReaderOffline({ fetchFn: fetchFn as never, whenIdle: idleNow })).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('stops at the first failed download and never throws', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(ok()).mockResolvedValueOnce({ ok: false } as Response);
    expect(await prepareReaderOffline({ fetchFn: fetchFn as never, whenIdle: idleNow })).toEqual([OCR_WORKER_FILE]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    resetPrepareForTests();
    const boom = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(prepareReaderOffline({ fetchFn: boom as never, whenIdle: idleNow })).resolves.toEqual([]);
  });

  it('can fetch more languages', async () => {
    const fetchFn = vi.fn(async () => ok());
    const done = await prepareReaderOffline({ fetchFn: fetchFn as never, whenIdle: idleNow, langs: ['eng', 'ara'] });
    expect(done).toContain(ocrLangFile('ara'));
  });
});
