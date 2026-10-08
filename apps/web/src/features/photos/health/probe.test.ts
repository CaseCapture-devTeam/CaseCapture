import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { READ_TIMEOUT_MS, canRead, probeDevice, unreadableOf } from './probe';

/** A Blob whose reader is stuck in the way Chrome's is: it still has a size and a type, but reading its bytes fails or never ends. */
const rejecting = () => ({ size: 10, type: 'image/jpeg', slice: () => ({ arrayBuffer: () => Promise.reject(new Error('NotReadableError')) }) }) as unknown as Blob;
const hanging = () => ({ size: 10, type: 'image/jpeg', slice: () => ({ arrayBuffer: () => new Promise<ArrayBuffer>(() => undefined) }) }) as unknown as Blob;
const good = () => new Blob(['x'], { type: 'image/jpeg' });

describe('canRead', () => {
  afterEach(() => vi.useRealTimers());

  it('is true for a Blob whose first byte can be read', async () => {
    expect(await canRead(good())).toBe(true);
  });

  it('is false when reading rejects', async () => {
    expect(await canRead(rejecting())).toBe(false);
  });

  it('is false when reading never ends, after the timeout, and not before', async () => {
    vi.useFakeTimers();
    let answer: boolean | null = null;
    void canRead(hanging()).then((v) => (answer = v));
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS - 1);
    expect(answer).toBeNull();
    await vi.advanceTimersByTimeAsync(2);
    expect(answer).toBe(false);
  });

  it('takes the timeout from the caller', async () => {
    vi.useFakeTimers();
    let answer: boolean | null = null;
    void canRead(hanging(), 250).then((v) => (answer = v));
    await vi.advanceTimersByTimeAsync(251);
    expect(answer).toBe(false);
  });

  it('is false for an empty Blob and for no Blob', async () => {
    expect(await canRead(new Blob([]))).toBe(false);
    expect(await canRead(null)).toBe(false);
    expect(await canRead(undefined)).toBe(false);
  });

  it('is false when slice itself throws', async () => {
    const b = { size: 3, slice: () => { throw new Error('boom'); } } as unknown as Blob;
    expect(await canRead(b)).toBe(false);
  });

  it('does not judge a value that is not a Blob at all', async () => {
    expect(await canRead({ size: 12 } as unknown as Blob)).toBe(true);
  });
});

const row = (n: number, tag: 'ok' | 'bad'): PhotoRecord =>
  ({
    id: `p${String(n).padStart(2, '0')}`, caseId: 'c1', name: `p${n}`, category: 'extraoral', order: n, cover: false, w: 1, h: 1,
    // Through the (fake) database a Blob loses its methods, so the rows carry a tag and the test's reader decides.
    blob: { tag } as unknown as Blob, thumb: { tag } as unknown as Blob, mime: 'image/jpeg', createdAt: 1, updatedAt: 1,
  }) as PhotoRecord;
const reader = (b: Blob) => Promise.resolve((b as unknown as { tag: string }).tag === 'ok');

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `photo-probe-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

describe('probeDevice', () => {
  it('is "empty" when the device has no photos', async () => {
    expect(await probeDevice(reader)).toBe('empty');
  });

  it('is "ok" when every sampled picture can be read', async () => {
    await db.photos.bulkPut([row(1, 'ok'), row(2, 'ok')]);
    expect(await probeDevice(reader)).toBe('ok');
  });

  it('is "stuck" when none of them can be read', async () => {
    await db.photos.bulkPut([row(1, 'bad'), row(2, 'bad'), row(3, 'bad')]);
    expect(await probeDevice(reader)).toBe('stuck');
  });

  it('is "mixed" when only some can be read (one damaged picture)', async () => {
    await db.photos.bulkPut([row(1, 'ok'), row(2, 'bad'), row(3, 'ok')]);
    expect(await probeDevice(reader)).toBe('mixed');
  });

  it('looks at the first, a middle and the last photo only, and tests the thumbnail and the full picture of each', async () => {
    await db.photos.bulkPut(Array.from({ length: 11 }, (_, i) => row(i, 'ok')));
    const seen: string[] = [];
    await probeDevice((b) => {
      seen.push((b as unknown as { tag: string }).tag);
      return Promise.resolve(true);
    });
    expect(seen).toHaveLength(6);
    const get = vi.spyOn(db.photos, 'bulkGet');
    await probeDevice(reader);
    expect(get.mock.calls[0]![0]).toEqual(['p00', 'p05', 'p10']);
  });

  it('reads the rows fresh: a picture that is stuck now is found even if it was fine a moment ago', async () => {
    await db.photos.bulkPut([row(1, 'ok')]);
    expect(await probeDevice(reader)).toBe('ok');
    await db.photos.put(row(1, 'bad'));
    expect(await probeDevice(reader)).toBe('stuck');
  });
});

describe('unreadableOf', () => {
  const p = (id: string, tag: 'ok' | 'bad', extra: Partial<PhotoRecord> = {}) => ({ id, blob: { tag } as unknown as Blob, thumb: { tag: 'ok' } as unknown as Blob, ...extra });

  it('lists the photos with a picture that cannot be read', async () => {
    expect(await unreadableOf([p('a', 'ok'), p('b', 'bad')], { read: reader, concurrency: 1 })).toEqual(['b']);
  });

  it('is empty when all can be read', async () => {
    expect(await unreadableOf([p('a', 'ok'), p('b', 'ok')], { read: reader })).toEqual([]);
  });

  it('also looks at the untouched original, unless told which parts to test', async () => {
    const photos = [p('a', 'ok', { orig: { tag: 'bad' } as unknown as Blob })];
    expect(await unreadableOf(photos, { read: reader })).toEqual(['a']);
    expect(await unreadableOf(photos, { read: reader, parts: ['blob', 'thumb'] })).toEqual([]);
  });

  it('stops looking once it found a bad one, so a stuck device costs one wait and not one per photo', async () => {
    const read = vi.fn(() => Promise.resolve(false));
    const photos = Array.from({ length: 50 }, (_, i) => p(`p${i}`, 'bad'));
    const bad = await unreadableOf(photos, { read, concurrency: 2 });
    expect(bad.length).toBeGreaterThan(0);
    expect(read.mock.calls.length).toBeLessThan(10);
  });

  it('is empty for no photos', async () => {
    expect(await unreadableOf([], { read: reader })).toEqual([]);
  });
});
