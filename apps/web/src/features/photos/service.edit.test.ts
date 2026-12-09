import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { identityRecipe, type CompositeInfo, type EditRecipe } from '@casecapture/shared';
import { getSpecialty } from '@/app/stores';
import { blankCase, duplicateCase } from '@/features/cases/repo';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { hashBlob, hashPhotos } from './dhash';
import { PhotoNotReadyError, addCompositePhoto, replacePhotoImage, updateCompositePhoto } from './service';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('./dhash', async (orig) => ({ ...(await orig<typeof import('./dhash')>()), hashBlob: vi.fn() }));

const pic = (size: number, type = 'image/jpeg') => ({ size, type }) as unknown as Blob;
const photo = (caseId: string, n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `${caseId}-p${n}`, caseId, name: `p${n}.jpg`, category: 'extraoral', order: n, cover: false, w: 40, h: 30,
  blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 100, updatedAt: 100, hash: `${n}`.repeat(16), ...over,
});
const RECIPE: EditRecipe = { ...identityRecipe(), rotate90: 1, brightness: 20 };
const RECIPE_2: EditRecipe = { ...identityRecipe(), flipH: true, contrast: -10 };

let userId: string;
let n = 0;
let clock = 1_000_000;
beforeEach(async () => {
  userId = `photo-edit-${++n}`;
  await openUserDb(userId);
  clock = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => (clock += 10));
  vi.mocked(hashBlob).mockReset();
});
afterEach(async () => {
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

async function caseWith(count = 3, updatedAt = 500) {
  const c = { ...blankCase(getSpecialty('endo')), updatedAt };
  await db.cases.put(c);
  await db.photos.bulkPut(Array.from({ length: count }, (_, i) => photo(c.id, i)));
  return c;
}
const get = async (id: string) => (await db.photos.get(id))!;
const stamp = async (caseId: string) => (await db.cases.get(caseId))!.updatedAt;

describe('saving an edit', () => {
  it('the first edit keeps the untouched picture as the original and the result as the picture; the fingerprint stays', async () => {
    const c = await caseWith(1);
    const before = await get(`${c.id}-p0`);
    await replacePhotoImage(before.id, pic(555), pic(55), 30, 40, 'image/jpeg', { orig: before.blob, recipe: RECIPE });
    const p = await get(before.id);
    expect(p.orig).toEqual(before.blob);
    expect(p.orig!.size).toBe(100);
    expect(p.edit).toEqual(RECIPE);
    expect(p).toMatchObject({ w: 30, h: 40, mime: 'image/jpeg', hash: '0000000000000000', pending: false });
    expect(p.blob.size).toBe(555);
    expect(p.thumb.size).toBe(55);
    expect(p.updatedAt).toBeGreaterThan(100);
    expect(await stamp(c.id)).toBe(p.updatedAt);
  });

  it('a second edit keeps the SAME original (it is the picture shown that is replaced) and the newest recipe', async () => {
    const c = await caseWith(1);
    const first = await get(`${c.id}-p0`);
    await replacePhotoImage(first.id, pic(555), pic(55), 30, 40, 'image/jpeg', { orig: first.blob, recipe: RECIPE });
    const afterFirst = await get(first.id);
    // The editor now starts from the stored original and offers it again.
    await replacePhotoImage(first.id, pic(777), pic(77), 40, 30, 'image/jpeg', { orig: afterFirst.orig!, recipe: RECIPE_2 });
    const p = await get(first.id);
    expect(p.orig).toEqual(first.blob);
    expect(p.orig!.size).toBe(100);
    expect(p.edit).toEqual(RECIPE_2);
    expect(p.blob.size).toBe(777);
    expect(p.updatedAt).toBeGreaterThan(afterFirst.updatedAt!);
    expect(p.hash).toBe('0000000000000000');
  });

  it('even if a different "original" is offered the stored one is kept', async () => {
    const c = await caseWith(1);
    const first = await get(`${c.id}-p0`);
    await replacePhotoImage(first.id, pic(555), pic(55), 30, 40, 'image/jpeg', { orig: first.blob, recipe: RECIPE });
    await replacePhotoImage(first.id, pic(666), pic(66), 30, 40, 'image/jpeg', { orig: pic(9999), recipe: RECIPE_2 });
    expect((await get(first.id)).orig!.size).toBe(100);
  });

  it('saving the identity puts the original back and lets the original and the recipe go', async () => {
    const c = await caseWith(1);
    const first = await get(`${c.id}-p0`);
    await replacePhotoImage(first.id, pic(555), pic(55), 30, 40, 'image/jpeg', { orig: first.blob, recipe: RECIPE });
    const edited = await get(first.id);
    await replacePhotoImage(first.id, edited.orig!, pic(12), 40, 30, 'image/jpeg', null);
    const p = await get(first.id);
    expect(p.blob).toEqual(first.blob);
    expect('orig' in p).toBe(false);
    expect('edit' in p).toBe(false);
    expect(p).toMatchObject({ w: 40, h: 30, hash: '0000000000000000' });
    expect(p.updatedAt).toBeGreaterThan(edited.updatedAt!);
  });

  it('a plain replacement leaves the edit details alone', async () => {
    const c = await caseWith(1);
    const first = await get(`${c.id}-p0`);
    await replacePhotoImage(first.id, pic(555), pic(55), 30, 40, 'image/jpeg', { orig: first.blob, recipe: RECIPE });
    await replacePhotoImage(first.id, pic(600), pic(60), 30, 40, 'image/jpeg');
    const p = await get(first.id);
    expect(p.edit).toEqual(RECIPE);
    expect(p.orig!.size).toBe(100);
  });

  it('a photo that is only a small preview cannot be edited (its "original" would be the preview)', async () => {
    const c = await caseWith(1);
    await db.photos.update(`${c.id}-p0`, { pending: true });
    await expect(replacePhotoImage(`${c.id}-p0`, pic(5), pic(5), 1, 1, 'image/jpeg', { orig: pic(1), recipe: RECIPE })).rejects.toBeInstanceOf(PhotoNotReadyError);
    const p = await get(`${c.id}-p0`);
    expect(p.pending).toBe(true);
    expect(p.orig).toBeUndefined();
  });

  it('an edit to a photo that is gone does nothing', async () => {
    await caseWith(1);
    await expect(replacePhotoImage('nope', pic(1), pic(1), 1, 1, 'image/jpeg', { orig: pic(1), recipe: RECIPE })).resolves.toBeUndefined();
  });

  it('every editing step leaves the stored photo hash exactly as it was: heavy editing never changes what the reuse guard sees', async () => {
    const c = await caseWith(3);
    const ids = [0, 1, 2].map((i) => `${c.id}-p${i}`);
    const hashesBefore = await hashPhotos(await db.photos.toArray());
    for (const id of ids) {
      const first = await get(id);
      await replacePhotoImage(id, pic(555), pic(55), 30, 40, 'image/jpeg', { orig: first.blob, recipe: RECIPE });
      await replacePhotoImage(id, pic(777), pic(77), 40, 30, 'image/jpeg', { orig: first.blob, recipe: RECIPE_2 });
    }
    await replacePhotoImage(ids[1]!, pic(100), pic(10), 40, 30, 'image/jpeg', null);
    const rows = await db.photos.toArray();
    expect(rows.map((r) => r.hash).sort()).toEqual(['0000000000000000', '1111111111111111', '2222222222222222']);
    expect(await hashPhotos(rows)).toEqual(hashesBefore);
    expect(hashBlob).not.toHaveBeenCalled();
  });
});

describe('before/after pictures', () => {
  const picture = { blob: pic(900), thumb: pic(90), w: 2560, h: 956, mime: 'image/jpeg' };
  const composite = (leftId: string, rightId: string): CompositeInfo => ({
    kind: 'beforeAfter',
    leftId,
    rightId,
    layout: { orientation: 'side', divider: true, showLabels: true, beforeLabel: 'Before', afterLabel: 'After', left: { zoom: 1, panX: 0, panY: 0 }, right: { zoom: 1, panX: 0, panY: 0 } },
  });

  it('is a NEW photo with its own fingerprint, stamps and category, placed right after the later photo of the pair; the case moves forward', async () => {
    vi.mocked(hashBlob).mockResolvedValue('abababababababab');
    const c = await caseWith(4);
    const made = await addCompositePhoto({ caseId: c.id, category: 'final', name: 'p1-before-after.jpg', picture, composite: composite(`${c.id}-p0`, `${c.id}-p1`) });
    const rows = (await db.photos.where('caseId').equals(c.id).toArray()).sort((a, b) => a.order - b.order);
    expect(rows.map((r) => r.id)).toEqual([`${c.id}-p0`, `${c.id}-p1`, made.id, `${c.id}-p2`, `${c.id}-p3`]);
    expect(rows.map((r) => r.order)).toEqual([0, 1, 2, 3, 4]);
    const stored = await get(made.id);
    expect(stored).toMatchObject({ category: 'final', name: 'p1-before-after.jpg', w: 2560, h: 956, hash: 'abababababababab', cover: false });
    expect(stored.composite?.leftId).toBe(`${c.id}-p0`);
    expect(stored.createdAt).toBe(stored.updatedAt);
    expect(hashBlob).toHaveBeenCalledWith(picture.thumb);
    expect(await stamp(c.id)).toBe(stored.updatedAt);
    // Only the photos that really moved were touched.
    expect((await get(`${c.id}-p0`)).updatedAt).toBe(100);
    expect((await get(`${c.id}-p2`)).updatedAt).toBeGreaterThan(100);
  });

  it('goes at the end when its photos are not found, and has no fingerprint when the browser cannot read it', async () => {
    vi.mocked(hashBlob).mockResolvedValue(null);
    const c = await caseWith(2);
    const made = await addCompositePhoto({ caseId: c.id, category: 'final', name: 'x.jpg', picture, composite: composite('gone-1', 'gone-2') });
    expect((await get(made.id)).order).toBe(2);
    expect('hash' in (await get(made.id))).toBe(false);
  });

  it('changing its settings draws it again, keeps its fingerprint, drops any "edit as picture" original, and can move it to another category', async () => {
    vi.mocked(hashBlob).mockResolvedValue('abababababababab');
    const c = await caseWith(2);
    const made = await addCompositePhoto({ caseId: c.id, category: 'final', name: 'x.jpg', picture, composite: composite(`${c.id}-p0`, `${c.id}-p1`) });
    await db.photos.update(made.id, { orig: pic(900), edit: RECIPE });
    const before = await get(made.id);
    const again = composite(`${c.id}-p1`, `${c.id}-p0`);
    await updateCompositePhoto(made.id, { category: 'during', picture: { blob: pic(700), thumb: pic(70), w: 2000, h: 700, mime: 'image/jpeg' }, composite: again });
    const p = await get(made.id);
    expect(p).toMatchObject({ category: 'during', w: 2000, h: 700, hash: 'abababababababab' });
    expect(p.composite).toEqual(again);
    expect('orig' in p).toBe(false);
    expect('edit' in p).toBe(false);
    expect(p.updatedAt).toBeGreaterThan(before.updatedAt!);
  });

  it('a copy of the case points its before/after picture at the COPIES of the two photos', async () => {
    vi.mocked(hashBlob).mockResolvedValue(null);
    const c = await caseWith(2);
    const made = await addCompositePhoto({ caseId: c.id, category: 'final', name: 'x.jpg', picture, composite: composite(`${c.id}-p0`, `${c.id}-p1`) });
    const copyId = (await duplicateCase(c.id))!;
    const copies = await db.photos.where('caseId').equals(copyId).toArray();
    const copyOfComposite = copies.find((p) => p.composite)!;
    const plain = copies.filter((p) => !p.composite).sort((a, b) => a.order - b.order);
    expect(copyOfComposite.id).not.toBe(made.id);
    expect(copyOfComposite.composite!.leftId).toBe(plain[0]!.id);
    expect(copyOfComposite.composite!.rightId).toBe(plain[1]!.id);
    expect(plain.map((p) => p.id)).not.toContain(`${c.id}-p0`);
  });

  it('a copy keeps the original and the recipe of an edited photo', async () => {
    const c = await caseWith(1);
    const first = await get(`${c.id}-p0`);
    await replacePhotoImage(first.id, pic(555), pic(55), 30, 40, 'image/jpeg', { orig: first.blob, recipe: RECIPE });
    const copyId = (await duplicateCase(c.id))!;
    const [copy] = await db.photos.where('caseId').equals(copyId).toArray();
    expect(copy!.orig?.size).toBe(100);
    expect(copy!.edit).toEqual(RECIPE);
    expect(copy!.hash).toBe('0000000000000000');
  });
});
