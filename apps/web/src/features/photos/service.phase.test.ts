import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { jpegDated } from './phase/exifFixtures.testkit';
import { placeContextOf } from './phase/phases';
import { addPhotos, placePhotos } from './service';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('./pipeline', () => ({
  processInBackground: vi.fn(async () => ({ blob: { full: true } as unknown as Blob, thumb: { thumb: true } as unknown as Blob, mime: 'image/jpeg', w: 100, h: 80, stats: null, features: [1, 2, 3] })),
}));
vi.mock('./dhash', async (orig) => ({ ...(await orig<typeof import('./dhash')>()), hashBlob: vi.fn(async () => 'abcdefabcdefabcd') }));

let userId: string;
let n = 0;
const at = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h).getTime();
const cats = () => photoCategoriesFor(getSpecialty('ortho'));
/** A JPEG file with the camera date inside it (the file's own "last modified" is deliberately wrong). */
const dated = (name: string, text: string) => new File([jpegDated(text) as BlobPart], name, { type: 'image/jpeg', lastModified: at(2020, 1, 1) });
/** What a chat app leaves: no camera date; "last modified" is the day it was received. */
const chat = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 4, 1, 2, 0xff, 0xda, 0, 3, 0, 1, 2, 0xff, 0xd9]) as BlobPart], name, { type: 'image/jpeg', lastModified: at(2026, 3, 12) });

async function newCase(createdAt: number) {
  const c = { ...blankCase(getSpecialty('ortho')), createdAt, updatedAt: createdAt };
  await db.cases.put(c);
  return c;
}
const byName = async (caseId: string) => Object.fromEntries((await db.photos.where('caseId').equals(caseId).toArray()).map((p) => [p.name, p]));

beforeEach(async () => {
  userId = `photo-phase-service-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('adding photos with a camera date', () => {
  it('reads the camera date and places the first photos of a case as its start records', async () => {
    const c = await newCase(at(2026, 3, 12));
    await addPhotos(c.id, c.specialty, cats(), [dated('a.jpg', '2026:03:12 10:41:07'), dated('b.jpg', '2026:03:12 10:43:00')]);
    const p = await byName(c.id);
    expect(p['a.jpg']!.phase).toBe('s');
    expect(p['b.jpg']!.phase).toBe('s');
    expect(new Date(p['a.jpg']!.takenAt!).getHours()).toBe(10);
    expect(p['a.jpg']!.visit).toBeUndefined();
  });

  it('a later batch is a visit of its day, and photos of one day are one visit', async () => {
    const c = await newCase(at(2026, 3, 12));
    await addPhotos(c.id, c.specialty, cats(), [dated('a.jpg', '2026:03:12 10:41:07')]);
    await addPhotos(c.id, c.specialty, cats(), [dated('v1.jpg', '2026:04:02 09:00:00'), dated('v2.jpg', '2026:04:02 15:30:00'), dated('v3.jpg', '2026:06:30 09:00:00')]);
    const p = await byName(c.id);
    expect([p['v1.jpg']!.phase, p['v1.jpg']!.visit]).toEqual(['d', 'd:2026-04-02']);
    expect(p['v2.jpg']!.visit).toBe('d:2026-04-02');
    expect(p['v3.jpg']!.visit).toBe('d:2026-06-30');
  });

  it('with the final day known, photos of that day on are the final records', async () => {
    const c = await newCase(at(2026, 3, 12));
    await addPhotos(c.id, c.specialty, cats(), [dated('a.jpg', '2026:03:12 10:41:07')]);
    const ctx = { ...placeContextOf(c), finished: true, finalFrom: '2026-09-14' };
    await addPhotos(c.id, c.specialty, cats(), [dated('z.jpg', '2026:09:14 11:00:00')], undefined, { placeContext: ctx });
    expect((await byName(c.id))['z.jpg']!.phase).toBe('f');
  });
});

describe('adding photos without a camera date', () => {
  it('leaves them unplaced and never reads the file\'s "last modified" as a date', async () => {
    const c = await newCase(at(2026, 3, 12));
    await addPhotos(c.id, c.specialty, cats(), [chat('IMG-20260312-WA0004.jpg')]);
    const p = (await byName(c.id))['IMG-20260312-WA0004.jpg']!;
    expect(p.takenAt).toBeUndefined();
    expect(p.phase).toBeUndefined();
    expect(p.visit).toBeUndefined();
  });

  it('a photo taken a moment ago with this device\'s camera is taken now', async () => {
    const now = Date.now();
    const c = await newCase(now - 5000);
    await addPhotos(c.id, c.specialty, cats(), [chat('cam.jpg')], undefined, { fresh: true });
    const p = (await byName(c.id))['cam.jpg']!;
    expect(Math.abs(p.takenAt! - now)).toBeLessThan(60_000);
    expect(p.phase).toBe('s');
  });

  it('a photo added for a treatment step is a visit of today, with no question', async () => {
    const c = await newCase(at(2026, 3, 12));
    await addPhotos(c.id, c.specialty, cats(), [chat('step.jpg')], undefined, { category: 'steps' });
    const p = (await byName(c.id))['step.jpg']!;
    expect(p.phase).toBe('d');
    expect(p.visit).toMatch(/^d:\d{4}-\d{2}-\d{2}$/);
  });

  it('a diagnosis photo with no date is a start record', async () => {
    const c = await newCase(at(2026, 3, 12));
    await addPhotos(c.id, c.specialty, cats(), [chat('dx.jpg')], undefined, { category: 'diagnosis' });
    expect((await byName(c.id))['dx.jpg']!.phase).toBe('s');
  });
});

describe('moving photos between places', () => {
  it('writes the new place with a new stamp, moves the case forward, and drops the visit when the photo leaves it', async () => {
    const c = await newCase(at(2026, 3, 12));
    await addPhotos(c.id, c.specialty, cats(), [chat('a.jpg'), chat('b.jpg')]);
    const rows = Object.values(await byName(c.id));
    const before = rows.map((r) => r.updatedAt!);
    const caseBefore = (await db.cases.get(c.id))!.updatedAt;
    await placePhotos(rows.map((r) => ({ id: r.id, place: { phase: 'd' as const, visit: 'v:x' } })));
    let after = Object.values(await byName(c.id));
    expect(after.every((r) => r.phase === 'd' && r.visit === 'v:x')).toBe(true);
    expect(after.every((r, i) => r.updatedAt! > before[i]!)).toBe(true);
    expect((await db.cases.get(c.id))!.updatedAt).toBeGreaterThanOrEqual(caseBefore);
    await placePhotos([{ id: rows[0]!.id, place: { phase: 'f' } }]);
    after = Object.values(await byName(c.id));
    const moved = after.find((r) => r.id === rows[0]!.id)!;
    expect(moved.phase).toBe('f');
    expect('visit' in moved && moved.visit !== undefined).toBe(false);
  });

  it('leaves a photo that is already there alone (no new stamp), and skips a photo that is gone', async () => {
    const c = await newCase(at(2026, 3, 12));
    await addPhotos(c.id, c.specialty, cats(), [chat('a.jpg')]);
    const [row] = Object.values(await byName(c.id));
    await placePhotos([{ id: row!.id, place: { phase: 's' } }]);
    const stamp = (await db.photos.get(row!.id))!.updatedAt;
    await placePhotos([{ id: row!.id, place: { phase: 's' } }, { id: 'gone', place: { phase: 'f' } }]);
    expect((await db.photos.get(row!.id))!.updatedAt).toBe(stamp);
  });
});
