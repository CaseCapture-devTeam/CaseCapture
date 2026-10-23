import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import type { FaceEvidence, ImageStats } from './classifier';
import { addPhotos, resortUnsorted } from './service';

/** The photo sorter in a browser that hides picture details (Brave's shield): nothing is read from pixels, names still sort, the rest waits, and "Sort these photos" tries again. */
vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('./dhash', async (orig) => ({ ...(await orig<typeof import('./dhash')>()), hashBlob: vi.fn(async () => null) }));

const stats = new Map<string, ImageStats | null>();
vi.mock('./pipeline', () => ({
  processInBackground: vi.fn(async (f: File) => ({ blob: { full: true } as unknown as Blob, thumb: { thumb: f.name } as unknown as Blob, mime: 'image/jpeg', w: 600, h: 800, stats: stats.get(f.name) ?? null, features: [1, 2, 3] })),
}));
const faces = new Map<string, FaceEvidence | null>();
const check = vi.hoisted(() => vi.fn());
vi.mock('./sorter/faceDetect', () => ({ faceCheck: () => ({ check }) }));
vi.mock('./sorter/embedPhoto', () => ({ photoEmbedder: () => ({ embed: async () => null }) }));
vi.mock('./sorter/share', () => ({ loadSharedModel: vi.fn(async () => null), enqueueExample: vi.fn(async () => true) }));
// what the browser test says
const avail = vi.hoisted(() => ({ now: 'ok' as 'ok' | 'canvas_protected' | 'engine_failed', calls: [] as unknown[], fail: false }));
vi.mock('./sorter/availability', async (orig) => ({
  ...(await orig<typeof import('./sorter/availability')>()),
  sorterAvailability: vi.fn(async (o?: unknown) => {
    avail.calls.push(o);
    if (avail.fail) throw new Error('boom');
    return avail.now;
  }),
}));
// what the pixels of a stored thumbnail look like when read again
const reread = new Map<string, ImageStats | null>();
vi.mock('./sorter/restats', () => ({ statsOfThumb: vi.fn(async (b: { thumb: string }) => (reread.get(b.thumb) ? { stats: reread.get(b.thumb)!, features: [4, 5, 6] } : null)) }));

const blank: ImageStats = { gr: 1, redness: 0, oralFrac: 0, skinFrac: 0, whiteFrac: 0, colorFrac: 0.5, edgeFrac: 0.1, w: 600, h: 800, teethFrac: 0, gumTeethFrac: 0, chroma: 40, skinCenterFrac: 0, grayChroma: 30, grayColorFrac: 0.5, darkFrac: 0 };
const file = (name: string) => new File(['x'], name, { type: 'image/jpeg' });
const FACE: FaceEvidence = { found: true, score: 0.9, areaFrac: 0.2, sideways: false };

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `sorter-unavailable-${++n}`;
  await openUserDb(userId);
  stats.clear();
  faces.clear();
  reread.clear();
  check.mockReset();
  check.mockImplementation(async (b: { thumb: string }) => faces.get(b.thumb) ?? null);
  avail.now = 'ok';
  avail.fail = false;
  avail.calls.length = 0;
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

async function newCase() {
  const c = blankCase(getSpecialty('ortho'));
  await db.cases.put(c);
  return { c, cats: photoCategoriesFor(getSpecialty('ortho')) };
}

describe('a browser that hides picture details', () => {
  it('reads nothing from pixels: no face check, no colour rules, so a face photo waits; a descriptive file name still sorts', async () => {
    avail.now = 'canvas_protected';
    const { c, cats } = await newCase();
    stats.set('IMG-20260804-WA0001.jpg', { ...blank, skinFrac: 0.05 });
    faces.set('IMG-20260804-WA0001.jpg', FACE);
    const [a, b] = await addPhotos(c.id, c.specialty, cats, [file('IMG-20260804-WA0001.jpg'), file('final result.jpg')]);
    expect((await db.photos.get(a!.id))!.unsure).toBe(true);
    expect(check).not.toHaveBeenCalled();
    const named = (await db.photos.get(b!.id))!;
    expect(named.unsure).toBeUndefined();
    expect(cats.find((x) => x.id === named.category)?.kind).toBe('final');
  });

  it('with the same photo in a normal browser the face is found and sorted (so the difference is the browser, not the sorter)', async () => {
    const { c, cats } = await newCase();
    stats.set('IMG-20260804-WA0001.jpg', { ...blank, skinFrac: 0.05 });
    faces.set('IMG-20260804-WA0001.jpg', FACE);
    const [a] = await addPhotos(c.id, c.specialty, cats, [file('IMG-20260804-WA0001.jpg')]);
    expect((await db.photos.get(a!.id))!.unsure).toBeUndefined();
    expect(a!.category).toBe('extraoral');
  });

  it('the browser test is asked once per import, never per photo, and a photo added for a step does not ask at all', async () => {
    const { c, cats } = await newCase();
    await addPhotos(c.id, c.specialty, cats, [file('a.jpg'), file('b.jpg'), file('c.jpg')]);
    expect(avail.calls).toHaveLength(1);
    await addPhotos(c.id, c.specialty, cats, [file('d.jpg')], undefined, { category: 'steps' });
    expect(avail.calls).toHaveLength(1);
  });
});

describe('a failing browser test', () => {
  it('never stops an import: the photos are added as always', async () => {
    avail.fail = true;
    const { c, cats } = await newCase();
    const out = await addPhotos(c.id, c.specialty, cats, [file('final result.jpg')]);
    expect(out).toHaveLength(1);
  });
});

describe('"Sort these photos" (try again)', () => {
  const waitingPhoto = async (caseId: string, name: string): Promise<PhotoRecord> => {
    const p: PhotoRecord = { id: `p-${name}`, caseId, name, category: 'intraoral', order: 0, cover: false, w: 600, h: 800, blob: new Blob(['x']), thumb: { thumb: name } as unknown as Blob, mime: 'image/jpeg', createdAt: 1, updatedAt: 1, unsure: true, autoCategory: 'intraoral' };
    await db.photos.put(p);
    return p;
  };

  it('asks the browser again first, then files the photos the sorter is now sure about and leaves the others waiting', async () => {
    const { c, cats } = await newCase();
    const face = await waitingPhoto(c.id, 'IMG-20260804-WA0001.jpg');
    const other = await waitingPhoto(c.id, 'IMG-20260804-WA0002.jpg');
    faces.set(face.name, FACE);
    reread.set(face.name, { ...blank, skinFrac: 0.05 });
    reread.set(other.name, blank);
    const r = await resortUnsorted([face, other], c.specialty, cats);
    expect(avail.calls).toEqual([{ fresh: true }]);
    expect(r).toMatchObject({ sorted: 1, remaining: 1, availability: 'ok' });
    const a = (await db.photos.get(face.id))!;
    expect(a.unsure).toBeUndefined();
    expect(a.category).toBe('extraoral');
    expect(a.autoCategory).toBe('extraoral');
    expect(a.updatedAt).toBeGreaterThan(1);
    expect((await db.photos.get(other.id))!.unsure).toBe(true);
  });

  it('while the browser still hides picture details only a descriptive name can sort, and nothing is read from pixels', async () => {
    avail.now = 'canvas_protected';
    const { c, cats } = await newCase();
    const face = await waitingPhoto(c.id, 'IMG-20260804-WA0001.jpg');
    const named = await waitingPhoto(c.id, 'ceph before.jpg');
    faces.set(face.name, FACE);
    reread.set(face.name, { ...blank, skinFrac: 0.05 });
    const r = await resortUnsorted([face, named], c.specialty, cats);
    expect(r).toMatchObject({ sorted: 1, remaining: 1, availability: 'canvas_protected' });
    expect(check).not.toHaveBeenCalled();
    expect((await db.photos.get(face.id))!.unsure).toBe(true);
    expect((await db.photos.get(named.id))!.unsure).toBeUndefined();
  });

  it('does nothing when no photo is waiting', async () => {
    const { c, cats } = await newCase();
    const r = await resortUnsorted([], c.specialty, cats);
    expect(r).toMatchObject({ sorted: 0, remaining: 0 });
  });

  it('does not move a photo the dentist has sorted in the meantime', async () => {
    const { c, cats } = await newCase();
    const p = await waitingPhoto(c.id, 'IMG-20260804-WA0001.jpg');
    faces.set(p.name, FACE);
    reread.set(p.name, { ...blank, skinFrac: 0.05 });
    await db.photos.update(p.id, { category: 'opg', unsure: undefined });
    const r = await resortUnsorted([p], c.specialty, cats);
    expect(r.sorted).toBe(0);
    expect((await db.photos.get(p.id))!.category).toBe('opg');
  });
});
