import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { hasFreshTiny, thumbKey, withoutTiny } from './tiny';
import { dropTiny, putTiny, tinyOfPhoto, withTiny } from './tinyStore';

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `tiny-store-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const photo = (id: string, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id, caseId: 'c1', name: id, category: 'extraoral', order: 0, cover: false, w: 4, h: 3, blob: pic(900), thumb: pic(50), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over,
});
const fields = (p: PhotoRecord, len = 7) => ({ tiny: new Uint8Array(len).fill(5).buffer, tinyType: 'image/jpeg', tinyOf: thumbKey(p) });

describe('withTiny: the display copy of the photos on a screen', () => {
  it('attaches the copy to a shallow copy of each photo that has one, in the same order, and leaves the others as they are', async () => {
    const a = photo('a');
    const b = photo('b');
    const c = photo('c');
    await putTiny('a', fields(a, 7));
    await putTiny('c', fields(c, 9));
    const out = await withTiny([a, b, c]);
    expect(out.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(out[0]).not.toBe(a);
    expect(out[0]!.tiny!.byteLength).toBe(7);
    expect(hasFreshTiny(out[0]!)).toBe(true);
    expect(out[1]).toBe(b);
    expect(out[2]!.tiny!.byteLength).toBe(9);
    // the loaded rows themselves are untouched
    expect(a.tiny).toBeUndefined();
  });

  it('reads the table once for the whole list', async () => {
    await putTiny('a', fields(photo('a')));
    await putTiny('b', fields(photo('b')));
    const bulk = vi.spyOn(db.photoTiny, 'bulkGet');
    const one = vi.spyOn(db.photoTiny, 'get');
    const all = vi.spyOn(db.photoTiny, 'toArray');
    await withTiny([photo('a'), photo('b'), photo('z')]);
    expect(bulk).toHaveBeenCalledTimes(1);
    expect(bulk.mock.calls[0]![0]).toEqual(['a', 'b', 'z']);
    expect(one).not.toHaveBeenCalled();
    expect(all).not.toHaveBeenCalled();
  });

  it('never throws: an empty list, and a database that cannot be read, give the photos back unchanged', async () => {
    expect(await withTiny([])).toEqual([]);
    const list = [photo('a')];
    closeUserDb();
    expect(await withTiny(list)).toBe(list);
    expect(await tinyOfPhoto('a')).toEqual({});
    await putTiny('a', fields(list[0]!)); // ignored
    await dropTiny(['a']); // ignored
  });
});

describe('the copy and the photos table', () => {
  it('a photo that came from a loader and is put back stores no copy (withoutTiny)', async () => {
    const p = photo('a');
    await db.photos.put(p);
    await putTiny('a', fields(p));
    const [loaded] = await withTiny([(await db.photos.get('a'))!]);
    expect(loaded!.tiny).toBeDefined();
    await db.photos.put({ ...withoutTiny(loaded!), name: 'renamed' });
    const stored = (await db.photos.get('a'))!;
    expect(Object.keys(stored).filter((k) => k.startsWith('tiny'))).toEqual([]);
    expect(stored.name).toBe('renamed');
  });

  it('tinyOfPhoto reads one copy, dropTiny removes some', async () => {
    const a = photo('a');
    await putTiny('a', fields(a, 4));
    await putTiny('b', fields(photo('b'), 4));
    expect((await tinyOfPhoto('a')).tiny?.byteLength).toBe(4);
    expect(await tinyOfPhoto('nope')).toEqual({});
    await dropTiny(['a', 'b']);
    expect(await db.photoTiny.count()).toBe(0);
    await dropTiny([]);
  });
});
