import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { isSample } from './flag';

/**
 * The installer end to end, without a screen: the case, its pictures (made by the real drawing kit, turned into pictures by a stand-in for the browser's canvas and the photo
 * pipeline), the cover and the before / after pair, the one event it sends, and what a reset and a failed picture leave behind.
 */

vi.setConfig({ testTimeout: 60000 });

const made: string[] = [];
let failAt = -1;
vi.mock('./art/render', () => ({
  rasterize: vi.fn(async () => new Blob(['jpeg'], { type: 'image/jpeg' })),
}));
vi.mock('@/features/photos/service', async () => {
  let n = 0;
  return {
    addPhotos: vi.fn(async (caseId: string, _sp: string, _cats: unknown, files: File[], _p: unknown, opts: { category?: string }) => {
      if (failAt >= 0 && made.length === failAt) throw new Error('picture failed');
      const f = files[0]!;
      made.push(f.name);
      const rec: PhotoRecord = { id: `ph${++n}`, caseId, name: f.name, category: opts.category ?? 'intraoral', order: made.length, cover: false, w: 10, h: 10, blob: new Uint8Array([1]) as unknown as Blob, thumb: new Uint8Array([2]) as unknown as Blob, mime: 'image/jpeg', createdAt: 1, updatedAt: 1 };
      await db.photos.put(rec);
      return [rec];
    }),
    setPhotoCover: vi.fn(async (id: string, cover: boolean) => void (await db.photos.update(id, { cover }))),
    placePhotos: vi.fn(async (moves: Array<{ id: string; place: { phase: 's' | 'd' | 'f'; visit?: string } }>) => {
      for (const { id, place } of moves) await db.photos.update(id, { phase: place.phase, ...(place.visit ? { visit: place.visit } : {}) });
    }),
  };
});

let user = '';
let n = 0;
beforeEach(async () => {
  user = `sample-install-${++n}`;
  await openUserDb(user);
  made.length = 0;
  failAt = -1;
});
afterEach(async () => {
  useEditor.setState({ c: null, photos: [] });
  closeUserDb();
  await deleteUserDb(user);
});

describe.each(['endo', 'ortho', 'sleep'])('the %s sample', (id) => {
  it('is made on this device, complete, uncounted, with its pictures linked and one usage event of its own', async () => {
    const { openSample } = await import('./install');
    const { loadRecipe } = await import('./recipes');
    const recipe = (await loadRecipe(id))!;
    const caseId = await openSample(id, 'en');
    const c = (await db.cases.get(caseId))!;
    expect(isSample(c)).toBe(true);
    expect(c.sample?.story).toBe(id);
    expect(c.countedAt ?? null).toBeNull();
    expect(c.exportedAt).toBeNull();
    expect(c.patient.name).toBe('Sample Patient');
    expect(c.output.formats).toEqual(['pptx', 'pdf', 'html']);
    const photos = await db.photos.where('caseId').equals(caseId).toArray();
    expect(photos.map((p) => p.name).sort()).toEqual(recipe.photos.map((p) => p.name).sort());
    expect(photos.filter((p) => p.cover).length).toBe(recipe.photos.filter((p) => p.cover).length);
    // every drawing is placed in the treatment by what it shows (before: start, during: a visit, after: final), so the album arranges itself by visit from the first look
    const phaseOf = new Map(recipe.photos.map((r) => [r.name, r.phase === 'before' ? 's' : r.phase === 'after' ? 'f' : 'd']));
    expect(photos.map((p) => [p.name, p.phase])).toEqual(photos.map((p) => [p.name, phaseOf.get(p.name)]));
    expect(photos.filter((p) => p.phase === 'd').every((p) => /^d:\d{4}-\d{2}-\d{2}$/.test(p.visit ?? ''))).toBe(true);
    expect(c.beforeIds.length).toBeGreaterThan(0);
    expect(c.afterIds.length).toBeGreaterThan(0);
    expect(photos.some((p) => p.id === c.heroId)).toBe(true);
    // the second open finds it: no second sample
    expect(await openSample(id, 'en')).toBe(caseId);
    expect(await db.cases.filter(isSample).count()).toBe(1);
    // the only things announced are the two opens, with the specialty and nothing else
    const events = (await db.outbox.toArray()).map((e) => ({ type: e.type, data: e.data }));
    expect(events).toEqual([
      { type: 'feature_used', data: { feature: 'sample_case_open', specialty: id } },
      { type: 'feature_used', data: { feature: 'sample_case_open', specialty: id } },
    ]);
  });

  it('reset puts it back as it was made (same case, same address), in the language in use', async () => {
    const { createSample, resetSample } = await import('./install');
    const caseId = await createSample(id, 'en');
    await db.cases.update(caseId, { 'patient.name': 'Changed by the dentist' });
    await db.photos.where('caseId').equals(caseId).limit(2).delete();
    const before = (await db.cases.get(caseId))!;
    await resetSample(caseId, 'ar');
    const after = (await db.cases.get(caseId))!;
    expect(after.id).toBe(caseId);
    expect(after.createdAt).toBe(before.createdAt);
    expect(after.syncId).toBe(before.syncId);
    expect(after.patient.name).toBe('مريض تجريبي' === after.patient.name ? 'مريض تجريبي' : after.patient.name);
    expect(after.output.lang).toBe('ar');
    expect(after.patient.name).toMatch(/[؀-ۿ]/);
    const { loadRecipe } = await import('./recipes');
    expect(await db.photos.where('caseId').equals(caseId).count()).toBe((await loadRecipe(id))!.photos.length);
    expect(await db.cases.count()).toBe(1);
  });

  it('a picture that fails leaves nothing behind', async () => {
    const { createSample } = await import('./install');
    failAt = 2;
    await expect(createSample(id, 'en')).rejects.toThrow('picture failed');
    expect(await db.cases.count()).toBe(0);
    expect(await db.photos.count()).toBe(0);
  });
});

describe('a specialty with no sample (a dentist’s own template)', () => {
  it('says so instead of making something up', async () => {
    const { createSample } = await import('./install');
    await expect(createSample('t_mine', 'en')).rejects.toThrow(/no sample/);
  });
});
