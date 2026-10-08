import Dexie, { liveQuery } from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { beginBusy, resetBusy } from '@/app/busy';
import { blankCase } from '@/features/cases/repo';
import { AFTER_ACTIVITY_MS, createDriveEngine, type DriveEngine, type EngineStatus } from '@/features/drive/engine';
import { photoSignature } from '@/features/drive/serialize';
import { useDrive } from '@/features/drive/store';
import { fingerprintOf } from '@/features/export/kept';
import type { BackupProvider } from '@/features/drive/provider';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';

// The test database cannot keep real Blobs (see fakeDrive.ts): a picture here is a small object with a size, a type and a fill byte, and the copy is made
// from those. Reading and drawing real Blobs is tested in tinyBuild.test.ts.
type FakePic = { size: number; type: string; fill: number };
const fake = vi.hoisted(() => ({
  tinyFields: vi.fn(async (row: { thumb: unknown; w: number; h: number }) => {
    const t = row.thumb as FakePic;
    const tiny = new Uint8Array(t.size).fill(t.fill).buffer;
    return { tiny, tinyType: t.type, tinyOf: `${t.size}:${t.type}:${row.w}x${row.h}` };
  }),
}));
vi.mock('./tinyBuild', () => fake);

import { tinyFields } from './tinyBuild';
import { FILL_PAGE, createTinyFiller, fillTiny, needsTiny, type FillDeps } from './tinyFill';
import { TINY_KEYS, hasFreshTiny, thumbKey } from './tiny';

const blobOf = (size: number, fill = 7, type = 'image/jpeg') => ({ size, type, fill }) as unknown as Blob;
const photo = (caseId: string, n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `${caseId}-p${n}`, caseId, name: `p${n}.jpg`, category: 'extraoral', order: n, cover: false, w: 40, h: 30,
  blob: blobOf(500), thumb: blobOf(2000 + n, n + 1), mime: 'image/jpeg', createdAt: 1000 + n, updatedAt: 1000 + n, hash: `${n}`.repeat(16), ...over,
});

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `tiny-fill-${++n}`;
  await openUserDb(userId);
  resetBusy();
  useDrive.setState({ status: 'idle', restoreWanted: false, restore: null });
  vi.mocked(tinyFields).mockClear();
});
afterEach(async () => {
  resetBusy();
  closeUserDb();
  await deleteUserDb(userId);
});

const deps = (over: Partial<FillDeps> = {}): FillDeps => ({ database: db, paused: () => false, stopped: () => false, breathe: async () => undefined, ...over });
const rows = async () => db.photos.toArray();
const nowhere = (fn: () => void) => {
  const h = setTimeout(fn, 0);
  return () => clearTimeout(h);
};
const fillerFor = (over: Parameters<typeof createTinyFiller>[0] = {}) => createTinyFiller({ startDelayMs: 5, debounceMs: 5, pausedRetryMs: 5, retryBaseMs: 5, breatheMs: 0, idle: nowhere, ...over });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('fillTiny: the pass', () => {
  it("fills the photos that have no copy, with the thumbnail's own bytes", async () => {
    await db.photos.bulkPut([photo('c1', 0), photo('c1', 1)]);
    const r = await fillTiny(deps(), null);
    expect(r).toMatchObject({ filled: 2, skipped: [], paused: false });
    for (const p of await rows()) {
      expect(hasFreshTiny(p)).toBe(true);
      expect(p.tiny!.byteLength).toBe(p.thumb.size);
      expect(new Uint8Array(p.tiny!)[0]).toBe(Number(p.id.at(-1)) + 1);
      expect(p.tinyType).toBe('image/jpeg');
      expect(p.tinyOf).toBe(thumbKey(p));
    }
  });

  it('refreshes a copy of another thumbnail and leaves a fresh one alone (not even a write)', async () => {
    await db.photos.bulkPut([photo('c1', 0), photo('c1', 1)]);
    await fillTiny(deps(), null);
    const fresh = (await db.photos.get('c1-p0'))!;
    // p1's thumbnail is replaced by a different one (the row still holds the old copy)
    await db.photos.update('c1-p1', { thumb: blobOf(3100, 99) });
    expect(hasFreshTiny((await db.photos.get('c1-p1'))!)).toBe(false);
    let writes = 0;
    const count = () => void writes++;
    db.photos.hook('updating', count);
    const r = await fillTiny(deps(), null);
    db.photos.hook('updating').unsubscribe(count);
    expect(r.filled).toBe(1);
    expect(writes).toBe(1);
    const p1 = (await db.photos.get('c1-p1'))!;
    expect(p1.tiny!.byteLength).toBe(3100);
    expect(new Uint8Array(p1.tiny!)[0]).toBe(99);
    expect((await db.photos.get('c1-p0'))!.tinyOf).toBe(fresh.tinyOf);
  });

  it('does not write the copy over a thumbnail that was replaced while its bytes were being read', async () => {
    await db.photos.put(photo('c1', 0));
    const original = vi.mocked(tinyFields).getMockImplementation()!;
    vi.mocked(tinyFields).mockImplementationOnce(async (row) => {
      const f = await original(row);
      await db.photos.update(row.id, { thumb: blobOf(4000, 55) }); // the dentist edited the picture meanwhile
      return f;
    });
    const r = await fillTiny(deps(), null);
    expect(r.filled).toBe(0);
    expect((await db.photos.get('c1-p0'))!.tiny).toBeUndefined();
    // the next pass makes the right one
    await fillTiny(deps(), null);
    expect((await db.photos.get('c1-p0'))!.tiny!.byteLength).toBe(4000);
  });

  it('skips a thumbnail that cannot be read now, records nothing, and gets it on a later pass', async () => {
    await db.photos.bulkPut([photo('c1', 0), photo('c1', 1)]);
    vi.mocked(tinyFields).mockImplementationOnce(async () => null);
    const r = await fillTiny(deps(), null);
    expect(r.filled).toBe(1);
    expect(r.skipped).toEqual(['c1-p0']);
    const p0 = (await db.photos.get('c1-p0'))!;
    expect(Object.keys(p0).filter((k) => k.startsWith('tiny'))).toEqual([]);
    expect(Object.keys(p0).some((k) => /fail|skip|error/i.test(k))).toBe(false);
    const again = await fillTiny(deps(), r.skipped);
    expect(again.filled).toBe(1);
    expect(hasFreshTiny((await db.photos.get('c1-p0'))!)).toBe(true);
  });

  it('never loads every row at once: it pages by key and gives the app room between pages', async () => {
    const total = FILL_PAGE * 3 + 5;
    await db.photos.bulkPut(Array.from({ length: total }, (_, i) => photo('c1', i)));
    let breaths = 0;
    let biggestRead = 0;
    let readNow = 0;
    const reading = (o: PhotoRecord) => {
      readNow++;
      return o;
    };
    db.photos.hook('reading', reading);
    const toArray = vi.spyOn(db.photos, 'toArray');
    const r = await fillTiny(
      deps({
        breathe: async () => {
          breaths++;
          biggestRead = Math.max(biggestRead, readNow);
          readNow = 0;
        },
      }),
      null,
    );
    db.photos.hook('reading').unsubscribe(reading);
    expect(r.filled).toBe(total);
    expect(breaths).toBe(4);
    expect(toArray).not.toHaveBeenCalled();
    expect(biggestRead).toBeLessThanOrEqual(FILL_PAGE * 3); // a page, plus each row looked at again where its copy is written
    expect((await rows()).every(hasFreshTiny)).toBe(true);
  });

  it('writes a page of copies in one go: a card on screen is told once per page, not once per photo', async () => {
    await db.photos.bulkPut(Array.from({ length: FILL_PAGE }, (_, i) => photo('c1', i)).concat([photo('c2', 0)]));
    let runs = 0;
    const sub = liveQuery(async () => {
      runs++;
      return db.photos.where('[caseId+order]').between(['c1', Dexie.minKey], ['c1', Dexie.maxKey]).limit(24).toArray();
    }).subscribe({ next: () => undefined });
    await wait(50);
    const first = runs;
    await fillTiny(deps(), null);
    await wait(80);
    sub.unsubscribe();
    expect(runs - first).toBeLessThanOrEqual(2);
  });

  it('a row that is not a picture (nothing to read) or too heavy in its own fields has nothing to do', () => {
    expect(needsTiny({ ...photo('c1', 0), thumb: { thumb: true } as unknown as Blob })).toBe(false);
    expect(needsTiny(photo('c1', 0, { features: Array.from({ length: 3000 }, (_, i) => i + 0.123456) }))).toBe(false);
    expect(needsTiny(photo('c1', 0))).toBe(true);
  });

  it('stops part-way when told to (sign-out) and says it did not finish', async () => {
    await db.photos.bulkPut(Array.from({ length: FILL_PAGE * 2 }, (_, i) => photo('c1', i)));
    let pages = 0;
    const r = await fillTiny(deps({ stopped: () => pages >= 1, breathe: async () => void pages++ }), null);
    expect(r.paused).toBe(true);
    expect((await rows()).filter(hasFreshTiny)).toHaveLength(FILL_PAGE);
  });

  it('only the three fields are ever added to a row', async () => {
    await db.photos.put(photo('c1', 0));
    const before = (await db.photos.get('c1-p0'))!;
    await fillTiny(deps(), null);
    const after = (await db.photos.get('c1-p0'))!;
    expect(Object.keys(after).filter((k) => !(k in before)).sort()).toEqual([...TINY_KEYS].sort());
  });
});

describe('it is not a change of the photo', () => {
  async function synced() {
    const c = { ...blankCase(getSpecialty('endo')), id: 'c1', updatedAt: 5000, createdAt: 1, driveSyncedAt: 5000, driveFolderId: 'dir' };
    await db.cases.put(c);
    await db.photos.bulkPut([photo('c1', 0, { driveFileId: 'f0', driveSyncedAt: 1000, driveSig: 'sig0' }), photo('c1', 1, { driveFileId: 'f1', driveSyncedAt: 1001, driveSig: 'sig1' })]);
    return c;
  }

  it("updatedAt, the case, the Drive stamps, photoSignature and an export's fingerprint stay exactly as they were", async () => {
    const c = await synced();
    const before = await rows();
    const fp = fingerprintOf(c, before);
    const sigs = before.map((p) => photoSignature(p));
    await fillTiny(deps(), null);
    const after = await rows();
    expect(after.every(hasFreshTiny)).toBe(true);
    for (const [i, p] of after.entries()) {
      const { tiny: _a, tinyType: _b, tinyOf: _c, ...rest } = p;
      expect(rest).toEqual(before[i]);
      expect(photoSignature(p)).toBe(sigs[i]);
    }
    expect(fingerprintOf((await db.cases.get('c1'))!, after)).toBe(fp);
    expect(await db.cases.get('c1')).toEqual(c);
  });

  it('the Drive engine sees nothing to back up and schedules nothing when the filler writes', async () => {
    await synced();
    const timers: { ms: number }[] = [];
    const statuses: EngineStatus[] = [];
    let id = 0;
    const engine: DriveEngine = createDriveEngine({
      db,
      provider: {} as BackupProvider,
      refreshAuth: async () => undefined,
      now: () => Date.now(),
      isOnline: () => true,
      onStatus: (s) => void statuses.push(s),
      setTimer: (_fn, ms) => {
        timers.push({ ms });
        return ++id;
      },
      clearTimer: () => undefined,
      listen: false,
    });
    engine.start();
    // The seeded case and photos are all backed up; the only thing waiting is the library file (the settings), which every new device has.
    await vi.waitFor(() => expect(statuses.at(-1)?.pending).toBe(1));
    timers.length = 0;
    await fillTiny(deps(), null);
    expect(timers.map((t) => t.ms)).toEqual([]);
    expect(statuses.at(-1)?.pending).toBe(1);
    // ...while a real change right after still does (the hook is on and looking)
    await db.photos.update('c1-p0', { category: 'intraoral' });
    expect(timers.some((t) => t.ms === AFTER_ACTIVITY_MS)).toBe(true);
    engine.stop();
  });
});

describe('the running filler', () => {
  it('fills what is there after the start delay, and again soon after a photo is added or changed', async () => {
    await db.photos.put(photo('c1', 0));
    const f = fillerFor();
    f.start();
    await vi.waitFor(async () => expect(hasFreshTiny((await db.photos.get('c1-p0'))!)).toBe(true));
    await db.photos.put(photo('c1', 1)); // a photo arrives (restore, import, composite...)
    await vi.waitFor(async () => expect(hasFreshTiny((await db.photos.get('c1-p1'))!)).toBe(true));
    await db.photos.update('c1-p1', { thumb: blobOf(2500, 3) }); // a thumbnail replaced
    await vi.waitFor(async () => expect((await db.photos.get('c1-p1'))!.tiny!.byteLength).toBe(2500));
    f.stop();
  });

  it('its own writes do not start another round, and a rename or reorder does not make it work again', async () => {
    await db.photos.put(photo('c1', 0));
    const f = fillerFor();
    f.start();
    await vi.waitFor(async () => expect(hasFreshTiny((await db.photos.get('c1-p0'))!)).toBe(true));
    await wait(80);
    vi.mocked(tinyFields).mockClear();
    await wait(80);
    expect(tinyFields).not.toHaveBeenCalled();
    const row = (await db.photos.get('c1-p0'))!;
    await db.photos.put({ ...row, name: 'renamed.jpg', order: 3, updatedAt: 9999 });
    await wait(80);
    // it looked at the row (it changed) but found the copy still belongs to the same thumbnail: nothing was made again
    expect(hasFreshTiny((await db.photos.get('c1-p0'))!)).toBe(true);
    expect(tinyFields).not.toHaveBeenCalled();
    f.stop();
  });

  it('does nothing while a long job is running or a Drive restore is on, and carries on afterwards', async () => {
    await db.photos.put(photo('c1', 0));
    const end = beginBusy('export');
    const f = fillerFor();
    f.start();
    await wait(80);
    expect((await db.photos.get('c1-p0'))!.tiny).toBeUndefined();
    expect(await f.runNow()).toBeNull();
    end();
    await vi.waitFor(async () => expect(hasFreshTiny((await db.photos.get('c1-p0'))!)).toBe(true));
    f.stop();

    await db.photos.put(photo('c1', 1));
    useDrive.setState({ status: 'restoring' });
    const g = fillerFor();
    g.start();
    await wait(80);
    expect((await db.photos.get('c1-p1'))!.tiny).toBeUndefined();
    useDrive.setState({ status: 'idle', restoreWanted: true });
    expect(await g.runNow()).toBeNull();
    useDrive.setState({ restoreWanted: false });
    await vi.waitFor(async () => expect(hasFreshTiny((await db.photos.get('c1-p1'))!)).toBe(true));
    g.stop();
  });

  it('tries a thumbnail that could not be read again later, and never throws', async () => {
    await db.photos.put(photo('c1', 0));
    vi.mocked(tinyFields).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const f = fillerFor();
    f.start();
    await vi.waitFor(async () => expect(hasFreshTiny((await db.photos.get('c1-p0'))!)).toBe(true), { timeout: 3000 });
    expect(tinyFields).toHaveBeenCalledTimes(3);
    f.stop();
  });

  it('after stop: no timers fire, no hooks are left, nothing is written, a pending run does nothing', async () => {
    await db.photos.put(photo('c1', 0));
    const f = fillerFor({ startDelayMs: 40 });
    f.start();
    f.stop();
    await db.photos.put(photo('c1', 1));
    await wait(120);
    expect((await rows()).some((p) => p.tiny)).toBe(false);
    expect(await f.runNow()).toBeNull();
    expect(tinyFields).not.toHaveBeenCalled();
  });

  it('stopping while a pass is going leaves the rest alone; starting again carries on', async () => {
    await db.photos.bulkPut(Array.from({ length: FILL_PAGE * 3 }, (_, i) => photo('c1', i)));
    const f = fillerFor({ breatheMs: 15 });
    f.start();
    const run = f.runNow();
    await wait(20);
    f.stop();
    await run;
    const done = (await rows()).filter(hasFreshTiny).length;
    expect(done).toBeLessThan(FILL_PAGE * 3);
    await wait(80);
    expect((await rows()).filter(hasFreshTiny).length).toBe(done);
    f.start();
    await vi.waitFor(async () => expect((await rows()).every(hasFreshTiny)).toBe(true), { timeout: 3000 });
    f.stop();
  });
});
