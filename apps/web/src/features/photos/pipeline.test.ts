import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ onPage: vi.fn(async () => ({ blob: 'page' })) }));
vi.mock('./process', () => ({ processWithRetry: h.onPage }));
vi.mock('./editor/render', () => ({ renderRecipe: vi.fn() }));

class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { preventDefault?: () => void }) => void) | null = null;
  posted: Array<{ id: number }> = [];
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(m: { id: number }) {
    this.posted.push(m);
  }
}

describe('processInBackground', () => {
  beforeEach(() => {
    vi.resetModules();
    FakeWorker.all = [];
    h.onPage.mockClear();
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('OffscreenCanvas', class {});
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8, configurable: true });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('a worker that fails a photo does NOT hand it to the page (the worker already tried again, smaller)', async () => {
    const { processInBackground } = await import('./pipeline');
    const p = processInBackground(new Blob(['x']));
    const w = FakeWorker.all.find((x) => x.posted.length)!;
    w.onmessage!({ data: { id: w.posted[0]!.id, ok: false, error: 'out of memory' } });
    await expect(p).rejects.toThrow('out of memory');
    expect(h.onPage).not.toHaveBeenCalled();
  });

  it('a worker that dies fails what it was making instead of leaving it waiting, and after two deaths the page does the work (one at a time)', async () => {
    const { processInBackground } = await import('./pipeline');
    const a = processInBackground(new Blob(['x']));
    const wa = FakeWorker.all.find((x) => x.posted.length)!;
    wa.onerror!({});
    await expect(a).rejects.toThrow(/worker stopped/);
    const b = processInBackground(new Blob(['y']));
    const wb = FakeWorker.all.find((x) => x.posted.length && x !== wa) ?? wa;
    wb.onerror!({});
    await expect(b).rejects.toThrow(/worker stopped/);
    expect(h.onPage).not.toHaveBeenCalled();
    await expect(processInBackground(new Blob(['z']))).resolves.toEqual({ blob: 'page' });
    expect(h.onPage).toHaveBeenCalledTimes(1);
  });

  it('keeps at most two workers (one on a small device)', async () => {
    const { processInBackground } = await import('./pipeline');
    void processInBackground(new Blob(['x'])).catch(() => undefined);
    expect(FakeWorker.all).toHaveLength(2);

    vi.resetModules();
    FakeWorker.all = [];
    Object.defineProperty(navigator, 'deviceMemory', { value: 4, configurable: true });
    const small = await import('./pipeline');
    void small.processInBackground(new Blob(['x'])).catch(() => undefined);
    expect(FakeWorker.all).toHaveLength(1);
    Reflect.deleteProperty(navigator, 'deviceMemory');
  });
});
