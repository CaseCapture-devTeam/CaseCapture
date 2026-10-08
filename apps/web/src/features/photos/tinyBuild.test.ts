import { Blob as NodeBlob } from 'node:buffer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoRecord } from '@/domain/types';

const proc = vi.hoisted(() => ({ decode: vi.fn(), drawResized: vi.fn() }));
vi.mock('./process', () => proc);

import { TINY_STEPS, makeTiny, tinyFields } from './tinyBuild';
import { TINY_MAX_BYTES, thumbKey } from './tiny';

const blobOf = (size: number, type = 'image/jpeg') => new NodeBlob([new Uint8Array(size).fill(7)], { type }) as unknown as Blob;
const row = (over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: 'p1', caseId: 'c1', name: 'a.jpg', category: 'extraoral', order: 0, cover: false, w: 4000, h: 3000,
  blob: blobOf(500), thumb: blobOf(20_000), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over,
});

beforeEach(() => {
  proc.decode.mockReset().mockResolvedValue({ width: 480, height: 360, close: vi.fn() });
  proc.drawResized.mockReset();
});

describe('makeTiny: the display copy of a thumbnail', () => {
  it('a thumbnail within the budget is copied byte for byte (no drawing)', async () => {
    const made = await makeTiny(blobOf(TINY_MAX_BYTES));
    expect(made?.bytes.byteLength).toBe(TINY_MAX_BYTES);
    expect(new Uint8Array(made!.bytes)[0]).toBe(7);
    expect(made?.type).toBe('image/jpeg');
    expect(proc.decode).not.toHaveBeenCalled();
  });

  it('keeps the type of a small PNG thumbnail (the placeholder one is a PNG)', async () => {
    expect((await makeTiny(blobOf(900, 'image/png')))?.type).toBe('image/png');
  });

  it('a heavy thumbnail is drawn again: 480/0.7, 480/0.6, 360/0.7, 240/0.7 - the first that fits', async () => {
    proc.drawResized
      .mockResolvedValueOnce({ blob: blobOf(52_000), w: 480, h: 360 })
      .mockResolvedValueOnce({ blob: blobOf(44_000), w: 480, h: 360 })
      .mockResolvedValueOnce({ blob: blobOf(31_000), w: 360, h: 270 })
      .mockResolvedValueOnce({ blob: blobOf(9_000), w: 240, h: 180 });
    const made = await makeTiny(blobOf(TINY_MAX_BYTES + 1));
    expect(made?.bytes.byteLength).toBe(31_000);
    expect(made?.type).toBe('image/jpeg');
    expect(proc.drawResized.mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual([[480, 'image/jpeg', 0.7], [480, 'image/jpeg', 0.6], [360, 'image/jpeg', 0.7]]);
    expect(TINY_STEPS.map((s) => `${s.max}/${s.quality}`)).toEqual(['480/0.7', '480/0.6', '360/0.7', '240/0.7']);
  });

  it('closes the decoded picture, and gives null when even the smallest step does not fit', async () => {
    const close = vi.fn();
    proc.decode.mockResolvedValue({ width: 480, height: 360, close });
    proc.drawResized.mockResolvedValue({ blob: blobOf(TINY_MAX_BYTES + 5), w: 240, h: 180 });
    expect(await makeTiny(blobOf(90_000))).toBeNull();
    expect(proc.drawResized).toHaveBeenCalledTimes(4);
    expect(close).toHaveBeenCalled();
  });

  it('never throws: an undecodable picture, a failing draw, something that is not a Blob and an empty thumbnail all give null', async () => {
    proc.decode.mockRejectedValue(new Error('Cannot decode image'));
    expect(await makeTiny(blobOf(90_000))).toBeNull();
    proc.decode.mockResolvedValue({ width: 1, height: 1 });
    proc.drawResized.mockRejectedValue(new Error('encode failed'));
    expect(await makeTiny(blobOf(90_000))).toBeNull();
    expect(await makeTiny({ thumb: true } as unknown as Blob)).toBeNull();
    expect(await makeTiny(blobOf(0))).toBeNull();
  });

  it('a stored thumbnail that never answers is given up after the time-out; one that fails is skipped too', async () => {
    const stuck = Object.assign(blobOf(100), { arrayBuffer: () => new Promise<ArrayBuffer>(() => undefined) });
    const t0 = Date.now();
    expect(await makeTiny(stuck, 40)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1000);
    const failing = Object.assign(blobOf(100), { arrayBuffer: () => Promise.reject(new Error('NotReadableError')) });
    expect(await makeTiny(failing)).toBeNull();
  });
});

describe('tinyFields: what is stored in the photo row', () => {
  it('the bytes, their type and what they were made from', async () => {
    const r = row();
    const f = await tinyFields(r);
    expect(f?.tiny.byteLength).toBe(20_000);
    expect(f?.tinyType).toBe('image/jpeg');
    expect(f?.tinyOf).toBe(thumbKey(r));
  });

  it('the placeholder thumbnail gets a copy like any other (it is tiny)', async () => {
    const f = await tinyFields(row({ thumbPlaceholder: true, thumb: blobOf(300, 'image/png'), pending: true }));
    expect(f?.tiny.byteLength).toBe(300);
  });

  it('a row whose own text and numbers are already big is left as it is', async () => {
    expect(await tinyFields(row({ features: Array.from({ length: 2500 }, (_, i) => i + 0.123456789) }))).toBeNull();
    expect(await tinyFields(row({ features: Array.from({ length: 12 }, (_, i) => i / 7) }))).not.toBeNull();
  });

  it('the total size of a row with a copy stays far below 60 KB (budget 40 KB + 12 KB of text)', async () => {
    const r = row({ thumb: blobOf(TINY_MAX_BYTES), name: 'x'.repeat(200), features: Array.from({ length: 200 }, () => 0.123456789) });
    const f = await tinyFields(r);
    const { blob: _b, thumb: _t, ...text } = r;
    expect(f!.tiny.byteLength + JSON.stringify({ ...text, ...f, tiny: undefined }).length).toBeLessThan(54 * 1024);
  });
});
