import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoRecord } from '@/domain/types';
import { REPAIR_GAP_MS, repairThumbCopy, resetThumbRepair } from './tinyRepair';
import { thumbKey } from './tiny';
import { makeTiny } from './tinyBuild';

const h = vi.hoisted(() => ({ decoded: [] as Blob[], photos: new Map<string, unknown>(), tiny: new Map<string, { id: string; bytes: ArrayBuffer; type: string; of: string }>() }));
// (the database itself would not keep real Blobs in this test environment: a small stand-in with the two tables the repair uses)
vi.mock('@/storage/db', () => ({
  db: {
    photos: { get: async (id: string) => h.photos.get(id), put: async (p: { id: string }) => void h.photos.set(p.id, p) },
    photoTiny: { get: async (id: string) => h.tiny.get(id), put: async (r: { id: string; bytes: ArrayBuffer; type: string; of: string }) => void h.tiny.set(r.id, r) },
  },
}));
vi.mock('./process', async (orig) => ({
  ...(await orig<typeof import('./process')>()),
  decode: vi.fn(async (b: Blob) => {
    h.decoded.push(b);
    return { width: 10, height: 10, close: vi.fn() };
  }),
  // the drawing itself needs a real canvas: it hands back a small whole JPEG
  drawResized: vi.fn(async () => ({ blob: new Blob([new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9])], { type: 'image/jpeg' }), w: 10, h: 10 })),
}));

const whole = (n: number) => new Blob([new Uint8Array([0xff, 0xd8, ...new Array(n).fill(5), 0xff, 0xd9])], { type: 'image/jpeg' });
const cut = (n: number) => new Blob([new Uint8Array([0xff, 0xd8, ...new Array(n).fill(5)])], { type: 'image/jpeg' });
const photo = (id: string, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id, caseId: 'c1', name: id, category: 'extraoral', order: 0, cover: false, w: 4, h: 3, blob: whole(900), thumb: cut(50), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over,
});

const db = (await import('@/storage/db')).db;
beforeEach(() => {
  h.photos.clear();
  h.tiny.clear();
  resetThumbRepair();
  h.decoded = [];
});

describe('a copy of a cut-short thumbnail is never made, and is made again from the full picture', () => {
  it('makeTiny refuses a thumbnail that is known to be cut short, and accepts a whole one', async () => {
    expect(await makeTiny(cut(50))).toBeNull();
    expect((await makeTiny(whole(50)))?.type).toBe('image/jpeg');
  });

  it('makes the copy from the full picture and stores it for the photo as it is now (the photo row is not touched)', async () => {
    const p = photo('a');
    await db.photos.put(p);
    expect(await repairThumbCopy('a')).toBe(true);
    const row = await db.photoTiny.get('a');
    expect(row?.of).toBe(thumbKey(p));
    expect(row?.bytes.byteLength).toBeGreaterThan(0);
    expect(h.decoded[0]).toBeDefined();
    expect(h.decoded).toHaveLength(1);
    expect(((await db.photos.get('a')) as PhotoRecord).updatedAt).toBe(1);
  });

  it('a photo that still waits for its full image (the thumbnail stands in for it) has nothing to repair from when that thumbnail is cut short', async () => {
    await db.photos.put(photo('b', { pending: true }));
    expect(await repairThumbCopy('b')).toBe(false);
    expect(await db.photoTiny.get('b')).toBeUndefined();
  });

  it('a photo is tried at most once in ten minutes', async () => {
    await db.photos.put(photo('c', { blob: cut(900) }));
    const t0 = 1_000_000;
    expect(await repairThumbCopy('c', t0)).toBe(false);
    await db.photos.put(photo('c'));
    expect(await repairThumbCopy('c', t0 + 1000)).toBe(false);
    expect(await repairThumbCopy('c', t0 + REPAIR_GAP_MS + 1)).toBe(true);
  });

  it('a photo that is gone answers false and never throws', async () => {
    expect(await repairThumbCopy('missing')).toBe(false);
  });
});
