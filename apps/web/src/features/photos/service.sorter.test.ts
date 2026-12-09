import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import type { FaceEvidence, ImageStats } from './classifier';
import { compact, toB64 } from './sorter/embed';
import { addPhotos, confirmSortedPhotos, recategorize, resortPhotos, setPhotoCategory } from './service';
import { hashBlob } from './dhash';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('./dhash', async (orig) => ({ ...(await orig<typeof import('./dhash')>()), hashBlob: vi.fn(async () => null) }));

// what the pictures look like to the sorter is scripted per file name
const stats = new Map<string, ImageStats | null>();
vi.mock('./pipeline', () => ({
  processInBackground: vi.fn(async (f: File) => ({ blob: { full: true } as unknown as Blob, thumb: { thumb: f.name } as unknown as Blob, mime: 'image/jpeg', w: 600, h: 800, stats: stats.get(f.name) ?? null, features: [1, 2, 3] })),
}));
const faces = new Map<string, FaceEvidence | null>();
vi.mock('./sorter/faceDetect', () => ({ faceCheck: () => ({ check: async (b: { thumb: string }) => faces.get(b.thumb) ?? null }) }));
const prints = new Map<string, Int8Array | null>();
vi.mock('./sorter/embedPhoto', () => ({ photoEmbedder: () => ({ embed: async (b: { thumb?: string }) => prints.get(b.thumb ?? 'blob') ?? null }) }));
const enqueue = vi.fn(async () => true);
vi.mock('./sorter/share', () => ({ loadSharedModel: vi.fn(async () => null), sorterShareEnabled: () => shareOn.value, enqueueExample: (...a: unknown[]) => (enqueue as (...x: unknown[]) => unknown)(...a) }));
const shareOn = vi.hoisted(() => ({ value: true }));

const blank: ImageStats = { gr: 1, redness: 0, oralFrac: 0, skinFrac: 0, whiteFrac: 0, colorFrac: 0.5, edgeFrac: 0.1, w: 600, h: 800, teethFrac: 0, gumTeethFrac: 0, chroma: 40, skinCenterFrac: 0, grayChroma: 30, grayColorFrac: 0.5, darkFrac: 0 };
const file = (name: string) => new File(['x'], name, { type: 'image/jpeg' });
const fingerprint = (seed: number): Int8Array => {
  let s = seed * 31 + 7;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5) * 2;
  return compact(Array.from({ length: 1024 }, () => rnd()))!;
};

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `photo-sorter-${++n}`;
  await openUserDb(userId);
  stats.clear();
  faces.clear();
  prints.clear();
  enqueue.mockClear();
  shareOn.value = true;
  vi.mocked(hashBlob).mockResolvedValue(null);
});
afterEach(async () => {
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

async function newCase(specialty = 'ortho') {
  const c = blankCase(getSpecialty(specialty));
  await db.cases.put(c);
  return { c, cats: photoCategoriesFor(getSpecialty(specialty)) };
}

describe('adding photos: the sorter does not guess', () => {
  it('a face the check finds goes to the face category, sure; a photo nothing places waits in "Not sorted yet" (marked, filed under its best guess)', async () => {
    const { c, cats } = await newCase();
    stats.set('IMG-20260804-WA0001.jpg', { ...blank, skinFrac: 0.05 });
    faces.set('IMG-20260804-WA0001.jpg', { found: true, score: 0.9, areaFrac: 0.2, sideways: false });
    // a face photo comes with a face; the second photo is a colour photo of nothing in particular
    stats.set('IMG-20260804-WA0002.jpg', blank);
    const [a, b] = await addPhotos(c.id, c.specialty, cats, [file('IMG-20260804-WA0001.jpg'), file('IMG-20260804-WA0002.jpg')]);
    expect(a!.category).toBe('extraoral');
    expect((await db.photos.get(a!.id))!.unsure).toBeUndefined();
    const stored = (await db.photos.get(b!.id))!;
    expect(stored.unsure).toBe(true);
    expect(cats.map((x) => x.id)).toContain(stored.category);
    expect(stored.autoCategory).toBe(stored.category);
  });

  it('a colour photo is never filed in an X-ray category, even a tall one', async () => {
    const { c, cats } = await newCase();
    stats.set('IMG-20260804-WA0003.jpg', { ...blank, w: 500, h: 900, skinFrac: 0.01 });
    const [p] = await addPhotos(c.id, c.specialty, cats, [file('IMG-20260804-WA0003.jpg')]);
    expect(['ceph', 'opg', 'tracing']).not.toContain(p!.category);
    expect(p!.unsure).toBe(true);
  });

  it('keeps the photo\'s fingerprint with it, and none when the model could not run', async () => {
    const { c, cats } = await newCase();
    prints.set('IMG-20260804-WA0004.jpg', fingerprint(4));
    const [a, b] = await addPhotos(c.id, c.specialty, cats, [file('IMG-20260804-WA0004.jpg'), file('IMG-20260804-WA0005.jpg')]);
    expect((await db.photos.get(a!.id))!.embed).toBe(toB64(fingerprint(4)));
    expect((await db.photos.get(b!.id))!.embed).toBeUndefined();
  });

  it('a photo added for a treatment step goes where it is told and is never "not sorted"', async () => {
    const { c, cats } = await newCase();
    const [p] = await addPhotos(c.id, c.specialty, cats, [file('IMG-20260804-WA0006.jpg')], undefined, { category: 'steps' });
    expect(p!.category).toBe('steps');
    expect((await db.photos.get(p!.id))!.unsure).toBeUndefined();
  });

  it('the dentist\'s earlier choices sort a look-alike: with a few corrections of "ceph" a similar gray photo goes to the ceph category, sure', async () => {
    const { c, cats } = await newCase();
    const fp = (i: number) => fingerprint(100 + i);
    // five moves to the ceph category teach it (every move teaches, also with no sorter guess behind it)
    for (let i = 0; i < 5; i++) {
      const p: PhotoRecord = { id: `p${i}`, caseId: c.id, name: `x${i}.jpg`, category: 'extraoral', order: i, cover: false, w: 1, h: 1, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, embed: toB64(fp(0)) };
      await db.photos.put(p);
      await recategorize(p, 'ceph', c.specialty, cats);
    }
    stats.set('IMG-20260804-WA0007.jpg', { ...blank, colorFrac: 0, chroma: 2, grayChroma: 2, grayColorFrac: 0, darkFrac: 0.4, w: 1100, h: 1000 });
    prints.set('IMG-20260804-WA0007.jpg', fp(0));
    const [p] = await addPhotos(c.id, c.specialty, cats, [file('IMG-20260804-WA0007.jpg')]);
    expect(p!.category).toBe('ceph');
    expect((await db.photos.get(p!.id))!.unsure).toBeUndefined();
  });
});

describe('every choice teaches', () => {
  const stored = async (over: Partial<PhotoRecord> = {}) => {
    const { c, cats } = await newCase();
    const p: PhotoRecord = { id: 'p1', caseId: c.id, name: 'IMG-20260804-WA0009.jpg', category: 'extraoral', order: 0, cover: false, w: 1, h: 1, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, features: [1, 2], embed: toB64(fingerprint(9)), ...over };
    await db.photos.put(p);
    return { c, cats, p };
  };

  it('a move teaches even when the sorter had no guess; it keeps the fingerprint and the kind, never a camera file name', async () => {
    const { c, cats, p } = await stored();
    await recategorize(p, 'intraoral', c.specialty, cats);
    const [row] = await db.corrections.toArray();
    expect(row).toMatchObject({ specialty: 'ortho', to: 'intraoral', kind: 'intra', embed: p.embed, nameHint: '', from: 'extraoral' });
    expect(enqueue).toHaveBeenCalledWith({ kind: 'intra', specialty: 'ortho', vec: p.embed, source: 'corrected' });
    expect((await db.photos.get('p1'))!.category).toBe('intraoral');
  });

  it('choosing in "Not sorted yet" removes the mark; the guess confirmed counts as the sorter being right', async () => {
    const { c, cats, p } = await stored({ unsure: true, autoCategory: 'extraoral' });
    await recategorize(p, 'extraoral', c.specialty, cats);
    expect((await db.photos.get('p1'))!.unsure).toBeUndefined();
    expect(enqueue).toHaveBeenCalledWith({ kind: 'face', specialty: 'ortho', vec: p.embed, source: 'auto_ok' });
    expect(await db.corrections.count()).toBe(1);
  });

  it('choosing a different category for a waiting photo is a correction', async () => {
    const { c, cats, p } = await stored({ unsure: true });
    await recategorize(p, 'opg', c.specialty, cats);
    expect(enqueue).toHaveBeenCalledWith({ kind: 'opg', specialty: 'ortho', vec: p.embed, source: 'corrected' });
  });

  it('the cover, step and diagnosis photos and "Don\'t use" say nothing about looks: nothing is learned or sent', async () => {
    const { c, cats, p } = await stored();
    for (const to of ['unused', 'steps', 'diagnosis', 'profile']) await recategorize({ ...p, category: 'extraoral' }, to, c.specialty, cats);
    expect(await db.corrections.count()).toBe(0);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('a photo without a fingerprint gets one when it is first sorted by hand (if the model can run); the colour features are kept either way', async () => {
    const { c, cats, p } = await stored({ embed: undefined });
    prints.set('blob', fingerprint(11));
    await recategorize(p, 'intraoral', c.specialty, cats);
    const [row] = await db.corrections.toArray();
    expect(row!.features).toEqual([1, 2]);
    expect(row!.kind).toBe('intra');
    expect(row!.embed).toBe(toB64(fingerprint(11)));
    expect((await db.photos.get('p1'))!.embed).toBe(toB64(fingerprint(11)));
  });

  it('without the categories nothing is learned (the move itself still works), and the same category changes nothing', async () => {
    const { c, p } = await stored();
    await recategorize(p, 'intraoral', c.specialty);
    expect((await db.photos.get('p1'))!.category).toBe('intraoral');
    expect(await db.corrections.count()).toBe(0);
    const before = (await db.photos.get('p1'))!.updatedAt;
    await recategorize({ ...p, category: 'intraoral' }, 'intraoral', c.specialty, photoCategoriesFor(getSpecialty('ortho')));
    expect((await db.photos.get('p1'))!.updatedAt).toBe(before);
  });

  it('keeps at most 300 corrections per specialty (the newest)', async () => {
    const { c, cats, p } = await stored();
    for (let i = 0; i < 305; i++) await recategorize({ ...p, category: 'extraoral', embed: toB64(fingerprint(i)) }, 'intraoral', c.specialty, cats);
    expect(await db.corrections.count()).toBe(300);
  });

  it('setPhotoCategory (no learning) clears "not sorted" too, unless told to keep it', async () => {
    const { p } = await stored({ unsure: true });
    await setPhotoCategory(p.id, 'intraoral', { keepUnsure: true });
    expect((await db.photos.get(p.id))!.unsure).toBe(true);
    await setPhotoCategory(p.id, 'intraoral');
    expect((await db.photos.get(p.id))!.unsure).toBeUndefined();
  });
});

describe('"Sort again": only what the sorter placed is sorted again', () => {
  it('a photo that waited in "Not sorted yet" is placed once the sorter can read it, and the count says so', async () => {
    const { c, cats } = await newCase();
    stats.set('IMG-20260804-WA0010.jpg', blank);
    const [p] = await addPhotos(c.id, c.specialty, cats, [file('IMG-20260804-WA0010.jpg')]);
    expect((await db.photos.get(p!.id))!.unsure).toBe(true);
    // today the face check finds the face
    stats.set('IMG-20260804-WA0010.jpg', { ...blank, skinFrac: 0.05 });
    faces.set('IMG-20260804-WA0010.jpg', { found: true, score: 0.9, areaFrac: 0.2, sideways: false });
    const r = await resortPhotos(c.id, c.specialty, cats);
    const after = (await db.photos.get(p!.id))!;
    expect(after.category).toBe('extraoral');
    expect(after.unsure).toBeUndefined();
    expect(after.autoCategory).toBe('extraoral');
    expect(r.checked).toBe(1);
    expect(r.moved + r.settled).toBe(1);
  });

  it('a photo the dentist moved by hand is never touched', async () => {
    const { c, cats } = await newCase();
    stats.set('IMG-20260804-WA0011.jpg', blank);
    const [p] = await addPhotos(c.id, c.specialty, cats, [file('IMG-20260804-WA0011.jpg')]);
    const other = cats.find((x) => x.id !== p!.category && x.id !== 'extraoral')!;
    await setPhotoCategory(p!.id, other.id);
    stats.set('IMG-20260804-WA0011.jpg', { ...blank, skinFrac: 0.05 });
    faces.set('IMG-20260804-WA0011.jpg', { found: true, score: 0.9, areaFrac: 0.2, sideways: false });
    const r = await resortPhotos(c.id, c.specialty, cats);
    expect((await db.photos.get(p!.id))!.category).toBe(other.id);
    expect(r.moved).toBe(0);
  });

  it('a photo that is already right stays as it is', async () => {
    const { c, cats } = await newCase();
    stats.set('IMG-20260804-WA0012.jpg', { ...blank, skinFrac: 0.05 });
    faces.set('IMG-20260804-WA0012.jpg', { found: true, score: 0.9, areaFrac: 0.2, sideways: false });
    const [p] = await addPhotos(c.id, c.specialty, cats, [file('IMG-20260804-WA0012.jpg')]);
    const before = (await db.photos.get(p!.id))!;
    const r = await resortPhotos(c.id, c.specialty, cats);
    const after = (await db.photos.get(p!.id))!;
    expect(r).toEqual({ checked: 1, moved: 0, settled: 0 });
    expect(after.updatedAt).toBe(before.updatedAt);
  });
});

describe('the silent "yes" at export: photos left where the sorter put them teach the shared sorter, once', () => {
  const sureFace = (name: string, seed: number) => {
    stats.set(name, { ...blank, skinFrac: 0.05 });
    faces.set(name, { found: true, score: 0.9, areaFrac: 0.2, sideways: false });
    prints.set(name, fingerprint(seed));
  };

  it('a photo the sorter placed and the dentist left is sent as "right", with its extra numbers, and never twice', async () => {
    const { c, cats } = await newCase();
    sureFace('IMG-20260804-WA0020.jpg', 20);
    const [p] = await addPhotos(c.id, c.specialty, cats, [file('IMG-20260804-WA0020.jpg')]);
    expect((await db.photos.get(p!.id))!.extra).toHaveLength(21);
    enqueue.mockClear();
    expect(await confirmSortedPhotos(c.id, c.specialty, cats)).toBe(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
    const sent = (enqueue.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(sent).toMatchObject({ kind: 'face', specialty: 'ortho', source: 'auto_ok' });
    expect((sent.x as number[]).length).toBe(21);
    expect(Object.keys(sent).sort()).toEqual(['kind', 'source', 'specialty', 'vec', 'x']);
    expect((await db.photos.get(p!.id))!.taught).toBe(true);
    // the second export of the same case sends nothing more
    expect(await confirmSortedPhotos(c.id, c.specialty, cats)).toBe(0);
  });

  it('a photo moved by hand, one still waiting in "Not sorted yet", and one added to a category directly are not sent', async () => {
    const { c, cats } = await newCase();
    sureFace('IMG-20260804-WA0021.jpg', 21);
    stats.set('IMG-20260804-WA0022.jpg', blank);
    prints.set('IMG-20260804-WA0022.jpg', fingerprint(22));
    const [moved, waiting] = await addPhotos(c.id, c.specialty, cats, [file('IMG-20260804-WA0021.jpg'), file('IMG-20260804-WA0022.jpg')]);
    expect((await db.photos.get(waiting!.id))!.unsure).toBe(true);
    const intra = cats.find((x) => x.kind === 'intra')!;
    await recategorize((await db.photos.get(moved!.id))!, intra.id, c.specialty, cats);
    enqueue.mockClear();
    expect(await confirmSortedPhotos(c.id, c.specialty, cats)).toBe(0);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('with "Help improve photo sorting" off, nothing is sent and nothing is marked', async () => {
    const { c, cats } = await newCase();
    sureFace('IMG-20260804-WA0023.jpg', 23);
    const [p] = await addPhotos(c.id, c.specialty, cats, [file('IMG-20260804-WA0023.jpg')]);
    shareOn.value = false;
    enqueue.mockClear();
    expect(await confirmSortedPhotos(c.id, c.specialty, cats)).toBe(0);
    expect(enqueue).not.toHaveBeenCalled();
    expect((await db.photos.get(p!.id))!.taught).toBeUndefined();
  });
});

describe('the silent "yes" never teaches what it should not', () => {
  it('a photo filed in "Intraoral scans" is not sent as an intraoral photo, and one the shared brain placed is not sent at all', async () => {
    const { c, cats } = await newCase('ortho');
    stats.set('IMG-20260804-WA0030.jpg', { ...blank, skinFrac: 0.05 });
    faces.set('IMG-20260804-WA0030.jpg', { found: true, score: 0.9, areaFrac: 0.2, sideways: false });
    prints.set('IMG-20260804-WA0030.jpg', fingerprint(30));
    const [p] = await addPhotos(c.id, c.specialty, cats, [file('IMG-20260804-WA0030.jpg')]);
    const scan = cats.find((x) => x.id === 'scan');
    if (scan) {
      await db.photos.update(p!.id, { category: scan.id, autoCategory: scan.id });
      enqueue.mockClear();
      expect(await confirmSortedPhotos(c.id, c.specialty, cats)).toBe(0);
    }
    await db.photos.update(p!.id, { category: 'extraoral', autoCategory: 'extraoral', autoByBrain: true });
    enqueue.mockClear();
    expect(await confirmSortedPhotos(c.id, c.specialty, cats)).toBe(0);
    expect(enqueue).not.toHaveBeenCalled();
  });
});
