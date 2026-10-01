import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, deleteUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { blankCase, deleteCasesForever, emptyTrash, restoreCases, trashCases } from './repo';
import { loadCover } from './CaseCard';

vi.mock('@/features/sync/caseEvents', () => ({
  trackCaseCreated: vi.fn(),
  trackCaseDeleted: vi.fn(),
  trackFeature: vi.fn(),
  trackStatusChanged: vi.fn(),
}));

const photo = (caseId: string, order: number, over: Partial<PhotoRecord> = {}): PhotoRecord =>
  ({
    id: `${caseId}-p${order}`, caseId, name: 'x', category: 'extraoral', order, cover: false, w: 1, h: 1,
    blob: { full: true } as unknown as Blob, thumb: { n: order } as unknown as Blob, mime: 'image/jpeg', createdAt: 1, ...over,
  }) as PhotoRecord;

beforeAll(async () => {
  await openUserDb('bulk-test');
});
afterAll(async () => {
  await deleteUserDb('bulk-test');
});
beforeEach(async () => {
  await db.cases.clear();
  await db.photos.clear();
  await db.snapshots.clear();
});

async function seed(n: number) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const c = blankCase(getSpecialty('endo'));
    await db.cases.add(c);
    await db.photos.add(photo(c.id, 0));
    ids.push(c.id);
  }
  return ids;
}

describe('bulk trash operations', () => {
  it('moves several cases to the trash in one go and Undo brings exactly them back', async () => {
    const ids = await seed(4);
    expect(await trashCases(ids.slice(0, 3))).toBe(3);
    expect((await db.cases.toArray()).filter((c) => c.deletedAt).map((c) => c.id).sort()).toEqual(ids.slice(0, 3).sort());
    expect(await restoreCases(ids.slice(0, 3))).toBe(3);
    expect((await db.cases.toArray()).some((c) => c.deletedAt)).toBe(false);
  });

  it('deletes cases for good together with their photos and versions', async () => {
    const ids = await seed(3);
    await db.snapshots.add({ id: 's1', caseId: ids[0]!, at: 1, label: 'x', data: {} } as never);
    expect(await deleteCasesForever([ids[0]!, ids[1]!])).toBe(2);
    expect(await db.cases.count()).toBe(1);
    expect(await db.photos.count()).toBe(1);
    expect(await db.snapshots.count()).toBe(0);
  });

  it('Empty trash deletes only what is in the trash', async () => {
    const ids = await seed(3);
    await trashCases([ids[0]!, ids[2]!]);
    expect(await emptyTrash()).toBe(2);
    expect((await db.cases.toArray()).map((c) => c.id)).toEqual([ids[1]]);
    expect(await emptyTrash()).toBe(0);
  });

  it('does nothing (and does not fail) for an empty list', async () => {
    expect(await trashCases([])).toBe(0);
    expect(await deleteCasesForever([])).toBe(0);
  });
});

describe('card cover (light thumbnails)', () => {
  it('uses the chosen hero photo and counts the photos', async () => {
    const c = blankCase(getSpecialty('endo'));
    await db.cases.add(c);
    await db.photos.bulkAdd([photo(c.id, 0), photo(c.id, 1), photo(c.id, 2)]);
    const cover = await loadCover(c.id, `${c.id}-p2`);
    expect(cover.count).toBe(3);
    expect((cover.thumb as unknown as { n: number }).n).toBe(2);
  });

  it('without a hero it prefers a cover-flagged photo, else the first one in order that is in use', async () => {
    const c = blankCase(getSpecialty('endo'));
    await db.cases.add(c);
    await db.photos.bulkAdd([photo(c.id, 0, { category: 'unused' }), photo(c.id, 1), photo(c.id, 2, { cover: true })]);
    expect(((await loadCover(c.id, null)).thumb as unknown as { n: number }).n).toBe(2);
    await db.photos.update(`${c.id}-p2`, { cover: false });
    expect(((await loadCover(c.id, null)).thumb as unknown as { n: number }).n).toBe(1);
  });

  it('never reads every photo of a case: it asks for a count and at most a few records', async () => {
    const c = blankCase(getSpecialty('endo'));
    await db.cases.add(c);
    await db.photos.bulkAdd(Array.from({ length: 60 }, (_, i) => photo(c.id, i)));
    let read = 0;
    const count = (obj: PhotoRecord) => {
      read++;
      return obj;
    };
    db.photos.hook('reading', count);
    const cover = await loadCover(c.id, null);
    db.photos.hook('reading').unsubscribe(count);
    expect(cover.count).toBe(60);
    expect(cover.thumb).toBeTruthy();
    // Only the first few records were read, not all 60.
    expect(read).toBeLessThanOrEqual(24);
  });
});
