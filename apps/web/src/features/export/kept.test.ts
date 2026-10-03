import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { isDeviceOnlyKey, readLibraryData } from '@/storage/backup';
import { deleteCasesForever } from '@/features/cases/repo';
import { discardStash, stashExports, takeStashedExports } from '@/features/drive/exports';
import { fixtureCase } from '@/features/export/preview/fixtures';
import type { GeneratedFile } from './generate';
import type { StoryFile } from './stories/makeStories';
import { KEPT_MAX_AGE_MS, KEPT_PREFIX, dropAllKept, dropKept, fingerprintOf, isStale, keepExports, loadKept } from './kept';

let userId = '';
let n = 0;
beforeEach(async () => {
  userId = `kept-test-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await dropAllKept();
  closeUserDb();
  await deleteUserDb(userId);
});

const file = (format: 'pptx' | 'pdf' | 'html'): GeneratedFile => ({ format, name: `Ali_CaseCapture.${format}`, mime: `application/x-${format}`, data: new Blob([format.repeat(50)]) });
const story = (id: string): StoryFile => ({ id: id as StoryFile['id'], name: `Ali_story_${id}.png`, mime: 'image/png', data: new Blob(['png']), width: 1080, height: 1920, hasPhotos: id === 'cover' });
const files = () => [file('pptx'), file('pdf'), file('html')];

describe('keeping the files of an export', () => {
  it('keeps them, and reading does not delete them', async () => {
    expect(await keepExports('case-1', files(), { fingerprint: 'abc', stories: [story('cover'), story('clinic')] })).toEqual({ persisted: true });
    for (let i = 0; i < 3; i++) {
      const back = await loadKept('case-1');
      expect(back?.files.map((f) => f.format)).toEqual(['pptx', 'pdf', 'html']);
      expect(back?.files[0]).toMatchObject({ name: 'Ali_CaseCapture.pptx', mime: 'application/x-pptx' });
      expect(back?.stories.map((s) => s.id)).toEqual(['cover', 'clinic']);
      expect(back?.fingerprint).toBe('abc');
    }
  });

  it('is for one case only, and dropKept forgets just that case', async () => {
    await keepExports('case-1', files(), { fingerprint: 'a' });
    await keepExports('case-2', files(), { fingerprint: 'b' });
    expect(await loadKept('case-3')).toBeNull();
    await dropKept('case-1');
    expect(await loadKept('case-1')).toBeNull();
    expect((await loadKept('case-2'))?.fingerprint).toBe('b');
  });

  it('throws away anything older than a day, for any case', async () => {
    await keepExports('case-1', files(), { fingerprint: 'a' });
    await keepExports('case-2', files(), { fingerprint: 'b' });
    expect(await loadKept('case-1', Date.now() + KEPT_MAX_AGE_MS - 60_000)).not.toBeNull();
    expect(await loadKept('case-1', Date.now() + KEPT_MAX_AGE_MS + 60_000)).toBeNull();
    expect(await db.kv.where('key').startsWith(KEPT_PREFIX).count()).toBe(0); // case-2 went along the way
  });

  it('a failed store never fails the export: the files stay in memory only, and still come back', async () => {
    vi.spyOn(db.kv, 'put').mockRejectedValue(Object.assign(new Error('full'), { name: 'QuotaExceededError' }));
    expect(await keepExports('case-1', files(), { fingerprint: 'a' })).toEqual({ persisted: false });
    expect(await db.kv.get(KEPT_PREFIX + 'case-1')).toBeUndefined();
    expect((await loadKept('case-1'))?.files).toHaveLength(3);
    await dropKept('case-1');
    expect(await loadKept('case-1')).toBeNull();
  });

  it('a memory-only copy expires too, and a later good store replaces it', async () => {
    const put = vi.spyOn(db.kv, 'put').mockRejectedValueOnce(new Error('full'));
    await keepExports('case-1', files(), { fingerprint: 'old' });
    expect(await loadKept('case-1', Date.now() + KEPT_MAX_AGE_MS + 1000)).toBeNull();
    put.mockRestore();
    expect(await keepExports('case-1', files(), { fingerprint: 'new' })).toEqual({ persisted: true });
    expect((await loadKept('case-1'))?.fingerprint).toBe('new');
  });

  it('dropAllKept clears every case (sign-out)', async () => {
    await keepExports('case-1', files(), { fingerprint: 'a' });
    await keepExports('case-2', files(), { fingerprint: 'b' });
    await dropAllKept();
    expect(await loadKept('case-1')).toBeNull();
    expect(await loadKept('case-2')).toBeNull();
  });

  it('deleting a case for good takes its kept files with it', async () => {
    const { c } = fixtureCase('endo');
    await db.cases.put(c);
    await keepExports(c.id, files(), { fingerprint: 'a' });
    await keepExports('other', files(), { fingerprint: 'a' });
    await deleteCasesForever([c.id]);
    expect(await loadKept(c.id)).toBeNull();
    expect(await loadKept('other')).not.toBeNull();
  });
});

describe('patient files never leave the device through a backup', () => {
  it('the kept files are under a device-only key: not in the backup file or the Drive library', async () => {
    expect(isDeviceOnlyKey(KEPT_PREFIX + 'case-1')).toBe(true);
    await keepExports('case-1', files(), { fingerprint: 'a' });
    await db.kv.put({ key: 'engage.weeks', value: 3 });
    const lib = await readLibraryData();
    expect(lib.kv.map((r) => r.key)).toEqual(['engage.weeks']);
  });
});

describe('"made before your last changes"', () => {
  it('changes when the content changes, and not when only the export bookkeeping does', () => {
    const { c, photos } = fixtureCase('endo');
    const before = fingerprintOf(c, photos);
    expect(fingerprintOf({ ...c }, photos)).toBe(before);
    expect(fingerprintOf({ ...c, exportedAt: Date.now(), sharedAt: 5, status: 'active', updatedAt: c.updatedAt + 99, charge: { cycle: 1, chargedAt: 1, photoHashes: [] }, countedAt: 7 }, photos)).toBe(before);
    expect(fingerprintOf({ ...c, patient: { ...c.patient, name: 'Someone Else' } }, photos)).not.toBe(before);
    expect(fingerprintOf({ ...c, output: { ...c.output, style: 'dark' } }, photos)).not.toBe(before);
    expect(fingerprintOf(c, photos.slice(1))).not.toBe(before);
    expect(fingerprintOf(c, photos.map((p, i) => (i === 0 ? { ...p, category: 'unused' } : p)))).not.toBe(before);
  });

  it('isStale compares, and an unknown fingerprint never says stale', () => {
    expect(isStale({ fingerprint: 'a' }, 'a')).toBe(false);
    expect(isStale({ fingerprint: 'a' }, 'b')).toBe(true);
    expect(isStale({ fingerprint: '' }, 'b')).toBe(false);
  });
});

describe('the Google round trip (Drive stash) is a thin layer on top', () => {
  it('stash and take: once, for the Drive trip only', async () => {
    expect(await stashExports('case-1', files())).toBe(true);
    const back = await takeStashedExports('case-1');
    expect(back?.map((f) => f.format)).toEqual(['pptx', 'pdf', 'html']);
    expect(await takeStashedExports('case-1')).toBeNull();
  });

  it('taking never consumes files kept for a reload, and discardStash forgets the stash', async () => {
    await keepExports('case-1', files(), { fingerprint: 'a' });
    expect(await takeStashedExports('case-1')).toBeNull();
    expect(await loadKept('case-1')).not.toBeNull();
    await stashExports('case-2', files());
    await discardStash('case-2');
    expect(await takeStashedExports('case-2')).toBeNull();
  });

  it('a stash is reported as not persisted when the store fails', async () => {
    vi.spyOn(db.kv, 'put').mockRejectedValue(new Error('full'));
    expect(await stashExports('case-1', files())).toBe(false);
  });
});
