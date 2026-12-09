import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { isDeviceOnlyKey, readLibraryData } from '@/storage/backup';
import { deleteCasesForever } from '@/features/cases/repo';
import { discardStash, stashExports, takeStashedExports } from '@/features/drive/exports';
import { removeStage, restoreStage } from '@/features/cases/journey';
import { findingPhotoCase, fixtureCase } from '@/features/export/preview/fixtures';
import { addPointPhoto, unlinkPointPhoto } from '@/features/cases/pointPhotos';
import type { GeneratedFile } from './generate';
import type { StoryFile } from './stories/makeStories';
import { KEPT_INDEX_KEY, KEPT_MAX_AGE_MS, KEPT_PREFIX, dropAllKept, dropKept, fingerprintOf, isStale, keepExports, loadKept } from './kept';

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

describe('expiry never reads other cases files', () => {
  /** Every kept row that was read by value (a `get` of a kept key, or a scan that loads values). */
  function spyReads() {
    const rowsRead: string[] = [];
    const realGet = db.kv.get.bind(db.kv);
    vi.spyOn(db.kv, 'get').mockImplementation(((key: string) => {
      if (typeof key === 'string' && key.startsWith(KEPT_PREFIX)) rowsRead.push(key);
      return realGet(key as never);
    }) as never);
    const proto = Object.getPrototypeOf(db.kv.where('key').startsWith('x')) as { toArray: () => Promise<unknown[]> };
    const realToArray = proto.toArray;
    const scans = vi.fn();
    vi.spyOn(proto, 'toArray').mockImplementation(function (this: unknown) {
      scans();
      return realToArray.call(this);
    });
    return { rowsRead, scans };
  }

  it('loading one case reads that one row and never scans values', async () => {
    for (const id of ['a', 'b', 'c', 'd']) await keepExports(id, files(), { fingerprint: id });
    const spy = spyReads();
    expect((await loadKept('c'))?.fingerprint).toBe('c');
    expect(spy.rowsRead).toEqual([KEPT_PREFIX + 'c']);
    expect(spy.scans).not.toHaveBeenCalled();
    // (the spy does see a value scan when there is one)
    await db.kv.where('key').startsWith(KEPT_PREFIX).toArray();
    expect(spy.scans).toHaveBeenCalledTimes(1);
  });

  it('purging expired files by the index reads no other row, and deletes only the expired ones', async () => {
    await keepExports('old', files(), { fingerprint: 'o' });
    await new Promise((r) => setTimeout(r, 5));
    await keepExports('new', files(), { fingerprint: 'n' });
    const idx = (await db.kv.get(KEPT_INDEX_KEY))!.value as Record<string, number>;
    const spy = spyReads();
    // a hair past a day for 'old', a few milliseconds short of it for 'new'
    expect(await loadKept('new', idx.old! + KEPT_MAX_AGE_MS + 1)).not.toBeNull();
    expect(spy.rowsRead).toEqual([KEPT_PREFIX + 'new']);
    expect(await db.kv.get(KEPT_PREFIX + 'old')).toBeUndefined();
    expect(await db.kv.get(KEPT_PREFIX + 'new')).toBeDefined();
  });

  it('keeps a small index of ages under a device-only key that the files own prefix does not match', async () => {
    expect(isDeviceOnlyKey(KEPT_INDEX_KEY)).toBe(true);
    expect(KEPT_INDEX_KEY.startsWith(KEPT_PREFIX)).toBe(false);
    await keepExports('a', files(), { fingerprint: 'a' });
    await keepExports('b', files(), { fingerprint: 'b' });
    const idx = (await db.kv.get(KEPT_INDEX_KEY))!.value as Record<string, number>;
    expect(Object.keys(idx).sort()).toEqual(['a', 'b']);
    await dropKept('a');
    expect(Object.keys((await db.kv.get(KEPT_INDEX_KEY))!.value as object)).toEqual(['b']);
    await dropAllKept();
    expect(await db.kv.get(KEPT_INDEX_KEY)).toBeUndefined();
    expect(await db.kv.where('key').startsWith(KEPT_PREFIX).count()).toBe(0);
  });

  it('a missing index is rebuilt: only rows it does not know are read, once, to learn their age', async () => {
    await keepExports('a', files(), { fingerprint: 'a' });
    await keepExports('b', files(), { fingerprint: 'b' });
    await db.kv.delete(KEPT_INDEX_KEY);
    const spy = spyReads();
    expect(await loadKept('a')).not.toBeNull();
    expect([...spy.rowsRead].sort()).toEqual([KEPT_PREFIX + 'a', KEPT_PREFIX + 'a', KEPT_PREFIX + 'b']);
    expect(Object.keys((await db.kv.get(KEPT_INDEX_KEY))!.value as object).sort()).toEqual(['a', 'b']);
    spy.rowsRead.length = 0;
    await loadKept('a');
    expect(spy.rowsRead).toEqual([KEPT_PREFIX + 'a']); // all known now
  });

  it('a missing index still expires old files', async () => {
    await keepExports('a', files(), { fingerprint: 'a' });
    await db.kv.delete(KEPT_INDEX_KEY);
    expect(await loadKept('a', Date.now() + KEPT_MAX_AGE_MS + 60_000)).toBeNull();
    expect(await db.kv.where('key').startsWith(KEPT_PREFIX).count()).toBe(0);
  });

  it('a damaged index is treated as missing', async () => {
    await keepExports('a', files(), { fingerprint: 'a' });
    await db.kv.put({ key: KEPT_INDEX_KEY, value: 'garbage' });
    expect(await loadKept('a')).not.toBeNull();
    await db.kv.put({ key: KEPT_INDEX_KEY, value: { a: 'yesterday', b: null } });
    expect(await loadKept('a', Date.now() + KEPT_MAX_AGE_MS + 60_000)).toBeNull();
    expect(await db.kv.where('key').startsWith(KEPT_PREFIX).count()).toBe(0);
  });

  it('a stale index: entries without files are dropped; files the index does not list are looked up', async () => {
    await keepExports('a', files(), { fingerprint: 'a' });
    await db.kv.put({ key: KEPT_INDEX_KEY, value: { a: Date.now(), ghost: Date.now() } }); // "ghost" has no files
    await db.kv.put({ key: KEPT_PREFIX + 'unlisted', value: { at: Date.now() - KEPT_MAX_AGE_MS - 5000, fingerprint: 'u', files: files(), stories: [] } });
    expect(await loadKept('a')).not.toBeNull();
    const idx = (await db.kv.get(KEPT_INDEX_KEY))!.value as Record<string, number>;
    expect(Object.keys(idx)).toEqual(['a']);
    expect(await db.kv.get(KEPT_PREFIX + 'unlisted')).toBeUndefined();
  });

  it('a file that fails to be stored leaves no index entry behind', async () => {
    vi.spyOn(db.kv, 'put').mockImplementation(((row: { key: string }) => (row.key.startsWith(KEPT_PREFIX) ? Promise.reject(new Error('full')) : Promise.resolve(row.key))) as never);
    expect((await keepExports('a', files(), { fingerprint: 'a' })).persisted).toBe(false);
    vi.restoreAllMocks();
    const row = await db.kv.get(KEPT_INDEX_KEY);
    expect(Object.keys((row?.value as object) ?? {})).not.toContain('a');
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

  it('a case without a journey keeps exactly the fingerprint it had, and a journey that holds nothing changes nothing', () => {
    const { c, photos } = fixtureCase('endo');
    const before = fingerprintOf(c, photos);
    const { journey: _none, ...plain } = c as typeof c & { journey?: unknown };
    expect(fingerprintOf(plain as typeof c, photos)).toBe(before);
    expect(fingerprintOf({ ...c, journey: undefined }, photos)).toBe(before);
    expect(fingerprintOf({ ...c, journey: { v: 1 } }, photos)).toBe(before);
    expect(fingerprintOf({ ...c, journey: { v: 1, marks: {}, added: [] } }, photos)).toBe(before);
  });

  it('is not changed by the memory of an un-tick (it is in no file), while the tick itself is', () => {
    const { c, photos } = fixtureCase('endo');
    const before = fingerprintOf(c, photos);
    expect(fingerprintOf({ ...c, journey: { v: 1, cleared: { 'p:0|x': 5 } } }, photos)).toBe(before);
    expect(fingerprintOf({ ...c, journey: { v: 1, marks: { 'p:0|x': { s: 'done', at: 1 } }, cleared: { 'p:0|y': 5 } } }, photos)).not.toBe(before);
  });

  it('is not changed by the memory of when chips appeared and were removed (it is in no file)', () => {
    const { c, photos } = fixtureCase('endo');
    const before = fingerprintOf(c, photos);
    expect(fingerprintOf({ ...c, chipLog: { v: 1, born: { 'f|x': 5, 'r:row1': 5 }, gone: { 's:0|y': 6, 'g:x:ab12': 6 } } }, photos)).toBe(before);
    // while a chip itself still counts
    expect(fingerprintOf({ ...c, findings: [...c.findings, { text: 'A new finding', flag: false }], chipLog: { v: 1, born: { 'f|a new finding': 5 } } }, photos)).not.toBe(before);
  });

  it('is not changed by the patient page: it is not export content', () => {
    const { c, photos } = fixtureCase('endo');
    const before = fingerprintOf(c, photos);
    const page = { id: 'AAAAAAAAAAAAAAAA', key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', lang: 'ar' as const, photoIds: [], showName: true, say: { 'f:x': 'y' }, createdAt: 1, updatedAt: 2, hash: 'h' };
    expect(fingerprintOf({ ...c, patientPage: page }, photos)).toBe(before);
    expect(fingerprintOf({ ...c, patientPage: { ...page, updatedAt: 99, hash: 'z' } }, photos)).toBe(before);
  });

  it('changes when a photo is put on a step, its role changes or it is taken off again', () => {
    const { c, photos } = fixtureCase('endo');
    const before = fingerprintOf(c, photos);
    const linked = { ...c, journey: { v: 1 as const, photos: { 'p:0|x': [{ id: photos[0]!.id, r: 'd' as const }] } } };
    const first = fingerprintOf(linked, photos);
    expect(first).not.toBe(before);
    expect(fingerprintOf({ ...c, journey: { v: 1 as const, photos: { 'p:0|x': [{ id: photos[0]!.id, r: 'a' as const }] } } }, photos)).not.toBe(first);
    expect(fingerprintOf({ ...c, journey: { v: 1 as const, photos: {} } }, photos)).toBe(before);
  });

  it('does not change when teeth are chosen for a step: no file shows them (the patient page does)', () => {
    const { c, photos } = fixtureCase('endo');
    const before = fingerprintOf(c, photos);
    expect(fingerprintOf({ ...c, journey: { v: 1 as const, teeth: { 'p:0|x': ['16', '26'] } } }, photos)).toBe(before);
    const marked = { v: 1 as const, marks: { 'p:0|x': { s: 'done' as const, at: 5 } } };
    expect(fingerprintOf({ ...c, journey: { ...marked, teeth: { 'p:0|x': ['16'] } } }, photos)).toBe(fingerprintOf({ ...c, journey: marked }, photos));
  });

  it('changes when a stage is removed from the case, and is the same again once it is brought back with its steps', () => {
    const { c, photos } = fixtureCase('endo');
    const before = fingerprintOf(c, photos);
    const slot = Object.keys(c.steps).find((k) => (c.steps[k] ?? []).length > 0)!;
    // only the journey changes (an older device that still holds the chips): the files are old
    expect(fingerprintOf({ ...c, journey: removeStage(undefined, `p:${slot}`) }, photos)).not.toBe(before);
    // the way the editor does it: the steps of the stage are cleared too
    const removed = { ...c, steps: { ...c.steps, [slot]: [] }, journey: removeStage(undefined, `p:${slot}`) };
    const gone = fingerprintOf(removed, photos);
    expect(gone).not.toBe(before);
    // a different stage removed is a different set of files
    const other = Object.keys(c.steps).find((k) => k !== slot && (c.steps[k] ?? []).length > 0);
    if (other) expect(fingerprintOf({ ...c, steps: { ...c.steps, [other]: [] }, journey: removeStage(undefined, `p:${other}`) }, photos)).not.toBe(gone);
    // brought back and typed in again: exactly the old content
    expect(fingerprintOf({ ...c, journey: restoreStage(removed.journey, `p:${slot}`) }, photos)).toBe(before);
  });

  it('changes when a step is marked, an owner is typed or a stage is added', () => {
    const { c, photos } = fixtureCase('endo');
    const before = fingerprintOf(c, photos);
    const marked = { ...c, journey: { v: 1 as const, marks: { 'p:0|x': { s: 'done' as const, at: 5 } } } };
    expect(fingerprintOf(marked, photos)).not.toBe(before);
    expect(fingerprintOf({ ...c, journey: { v: 1 as const, stages: { 'p:0': { owner: 'Dr Sara' } } } }, photos)).not.toBe(before);
    expect(fingerprintOf({ ...c, journey: { v: 1 as const, added: [{ id: 'x:1', specialty: 'implant', title: 'Implant', steps: [] }] } }, photos)).not.toBe(before);
    expect(fingerprintOf({ ...marked, journey: { v: 1 as const, marks: { 'p:0|x': { s: 'skipped' as const } } } }, photos)).not.toBe(fingerprintOf(marked, photos));
  });

  it('does not change when a Google Drive photo only finishes downloading (bigger picture, no longer pending)', () => {
    const { c, photos } = fixtureCase('endo');
    const placeholder = photos.map((p) => ({ ...p, pending: true, blob: new Blob(['t']) }));
    const full = photos.map((p) => ({ ...p, pending: false, blob: new Blob(['f'.repeat(5000)]) }));
    expect(fingerprintOf(c, placeholder)).toBe(fingerprintOf(c, full));
    // but a photo the dentist edited (its updatedAt moves) does change it
    expect(fingerprintOf(c, full.map((p, i) => (i === 0 ? { ...p, updatedAt: 99 } : p)))).not.toBe(fingerprintOf(c, full));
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

describe('"made before your last changes": findings with pictures', () => {
  it('changes when a picture is linked to a finding, moved to another, given a tooth or taken off; hiding the slide is a change like hiding any slide', () => {
    const f = findingPhotoCase('ortho', { plan: [2, 1] });
    const none = { ...f.c, pointPhotos: undefined };
    const keys = Object.keys(f.c.pointPhotos!.points);
    const linked = fingerprintOf(f.c, f.photos);
    expect(linked).not.toBe(fingerprintOf(none, f.photos));
    expect(fingerprintOf({ ...f.c }, f.photos)).toBe(linked);
    expect(fingerprintOf({ ...f.c, pointPhotos: addPointPhoto(f.c.pointPhotos, keys[1]!, 'fp0') }, f.photos)).not.toBe(linked);
    expect(fingerprintOf({ ...f.c, pointPhotos: addPointPhoto(f.c.pointPhotos, keys[0]!, 'fp1', '16') }, f.photos)).not.toBe(linked);
    expect(fingerprintOf({ ...f.c, pointPhotos: unlinkPointPhoto(f.c.pointPhotos, 'fp0') }, f.photos)).not.toBe(linked);
    expect(fingerprintOf({ ...f.c, slides: { ...f.c.slides, hidden: [...f.c.slides.hidden, 'findingPhotos'] } }, f.photos)).not.toBe(linked);
  });

  it('a case with nothing linked keeps exactly the fingerprint it had (an empty or absent link list is the same)', () => {
    const { c, photos } = fixtureCase('ortho');
    const before = fingerprintOf(c, photos);
    expect(fingerprintOf({ ...c, pointPhotos: { v: 1, points: {} } }, photos)).toBe(before);
    expect(fingerprintOf({ ...c, pointPhotos: undefined }, photos)).toBe(before);
  });

  it('a picture that moves from the Diagnosis bucket to another category (what a file shows) changes the fingerprint through its category', () => {
    const f = findingPhotoCase('ortho', { plan: [1] });
    const was = fingerprintOf(f.c, f.photos);
    expect(fingerprintOf(f.c, f.photos.map((p) => (p.id === 'fp0' ? { ...p, category: 'extraoral' } : p)))).not.toBe(was);
  });
});

describe('"made before your last changes": a point flipped between finding and problem', () => {
  it('a case where nothing was flipped keeps exactly the fingerprint it had (an empty or absent list is the same)', () => {
    const { c, photos } = fixtureCase('ortho');
    const before = fingerprintOf(c, photos);
    expect(fingerprintOf({ ...c, pointKinds: { v: 1, k: {} } }, photos)).toBe(before);
    expect(fingerprintOf({ ...c, pointKinds: undefined }, photos)).toBe(before);
    expect(fingerprintOf({ ...c, pointKinds: { v: 2, k: { 'c:a': 'f' } } as never }, photos)).toBe(before);
  });

  it('one flip changes it, a flip back to the other value changes it again, and the same flip is the same', () => {
    const { c, photos } = fixtureCase('ortho');
    const before = fingerprintOf(c, photos);
    const f = fingerprintOf({ ...c, pointKinds: { v: 1, k: { 'c:straight profile': 'f' } } }, photos);
    expect(f).not.toBe(before);
    expect(fingerprintOf({ ...c, pointKinds: { v: 1, k: { 'c:straight profile': 'f' } } }, photos)).toBe(f);
    expect(fingerprintOf({ ...c, pointKinds: { v: 1, k: { 'c:straight profile': 'p' } } }, photos)).not.toBe(f);
  });
});
