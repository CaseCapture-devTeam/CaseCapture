import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ active: 0, peak: 0, calls: [] as string[] }));
vi.mock('./process', () => ({
  processWithRetry: vi.fn(async (f: { name: string }) => {
    h.active++;
    h.peak = Math.max(h.peak, h.active);
    h.calls.push(f.name);
    await new Promise((r) => setTimeout(r, 5));
    h.active--;
    if (f.name === 'bad') throw new Error('cannot decode');
    return { done: f.name };
  }),
}));
vi.mock('./editor/render', () => ({ renderRecipe: vi.fn() }));

describe('the image worker makes ONE picture at a time', () => {
  let posted: Array<{ id: number; ok: boolean; out?: unknown; error?: string }>;
  beforeEach(() => {
    h.active = 0;
    h.peak = 0;
    h.calls = [];
    posted = [];
    vi.spyOn(self, 'postMessage').mockImplementation(((m: unknown) => void posted.push(m as never)) as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it('five messages that arrive together are made in turn, in order, and every one is answered (also after a failure)', async () => {
    await import('./image.worker');
    const send = (id: number, name: string) => (self.onmessage as (e: MessageEvent) => void)({ data: { id, file: { name } } } as MessageEvent);
    ['a', 'b', 'bad', 'c', 'd'].forEach((name, i) => send(i + 1, name));
    await vi.waitFor(() => expect(posted).toHaveLength(5));
    expect(h.peak).toBe(1);
    expect(h.calls).toEqual(['a', 'b', 'bad', 'c', 'd']);
    expect(posted.map((p) => p.id)).toEqual([1, 2, 3, 4, 5]);
    expect(posted[2]).toMatchObject({ ok: false, error: 'cannot decode' });
    expect(posted[3]).toMatchObject({ ok: true, out: { done: 'c' } });
  });
});
