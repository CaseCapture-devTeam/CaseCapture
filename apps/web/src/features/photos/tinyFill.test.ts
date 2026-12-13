import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { beginBusy, resetBusy } from '@/app/busy';
import { blankCase } from '@/features/cases/repo';
import { createDriveEngine, type DriveEngine, type EngineStatus, SEND_QUIET_MS } from '@/features/drive/engine';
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
import { FILL_KEY_PAGE, FILL_PAGE, createTinyFiller, fillTiny, needsTiny, type FillDeps } from './tinyFill';
import { thumbKey } from './tiny';

const blobOf = (size: number, fill = 7, type = 'image/jpeg') => ({ size, type, fill }) as unknown as Blob;
const photo = (caseId: string, n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `${caseId}-p${String(n).padStart(4, '0')}`, caseId, name: `p${n}.jpg`, category: 'extraoral', order: n, cover: false, w: 40, h: 30,
  blob: blobOf(500), thumb: blobOf(2000 + n, (n % 200) + 1), mime: 'image/jpeg', createdAt: 1000 + n, updatedAt: 1000 + n, hash: `${n % 10}`.repeat(16), ...over,
});
const pid = (c: string, n: number) => `${c}-p${String(n).padStart(4, '0')}`;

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
const copies = async () => db.photoTiny.toArray();
const copy = async (id: string) => db.photoTiny.get(id);
const nowhere = (fn: () => void) => {
  const h = setTimeout(fn, 0);
  return () => clearTimeout(h);
};
const fillerFor = (over: Parameters<typeof createTinyFiller>[0] = {}) => createTinyFiller({ startDelayMs: 5, debounceMs: 5, pausedRetryMs: 5, retryBaseMs: 5, breatheMs: 0, idle: nowhere, ...over });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('fillTiny: the sweep', () => {
  it("makes a copy for every photo that has none, with the thumbnail's own bytes, in the photoTiny table", async () => {
    await db.photos.bulkPut([photo('c1', 0), photo('c1', 1)]);
    const r = await fillTiny(deps(), null);
    expect(r).toMatchObject({ filled: 2, removed: 0, skipped: [], paused: false });
    const rows = await copies();
    expect(rows.map((x) => x.id)).toEqual([pid('c1', 0), pid('c1', 1)]);
    for (const [i, row] of rows.entries()) {
      expect(row.bytes.byteLength).toBe(2000 + i);
      expect(new Uint8Array(row.bytes)[0]).toBe(i + 1);
      expect(row.type).toBe('image/jpeg');
      expect(row.of).toBe(thumbKey((await db.photos.get(row.id))!));
    }
  });

  it('works from keys: with every copy in place it reads no photo row and no copy row, and writes nothing', async () => {
    await db.photos.bulkPut(Array.from({ length: 30 }, (_, i) => photo('c1', i)));
    await fillTiny(deps(), null);
    let reads = 0;
    let writes = 0;
    const reading = (o: unknown) => {
      reads++;
      return o;
    };
    const writing = () => void writes++;
    db.photos.hook('reading', reading);
    db.photoTiny.hook('reading', reading);
    db.photoTiny.hook('creating', writing);
    db.photoTiny.hook('updating', writing);
    db.photoTiny.hook('deleting', writing);
    const r = await fillTiny(deps(), null);
    db.photos.hook('reading').unsubscribe(reading);
    db.photoTiny.hook('reading').unsubscribe(reading);
    db.photoTiny.hook('creating').unsubscribe(writing);
    db.photoTiny.hook('updating').unsubscribe(writing);
    db.photoTiny.hook('deleting').unsubscribe(writing);
    expect(r).toMatchObject({ filled: 0, removed: 0 });
    expect(reads).toBe(0);
    expect(writes).toBe(0);
  });

  it('removes a copy whose photo is gone (and only that one)', async () => {
    await db.photos.bulkPut([photo('c1', 0), photo('c1', 1)]);
    await fillTiny(deps(), null);
    await db.photos.delete(pid('c1', 0));
    await db.photoTiny.put({ id: 'never-existed', bytes: new ArrayBuffer(3), type: 'image/jpeg', of: 'x' });
    const r = await fillTiny(deps(), null);
    expect(r.removed).toBe(2);
    expect((await copies()).map((x) => x.id)).toEqual([pid('c1', 1)]);
  });

  it('pages by keys across many photos and gives the app room between pages', async () => {
    const total = FILL_KEY_PAGE * 2 + 30;
    await db.photos.bulkPut(Array.from({ length: total }, (_, i) => photo('c1', i)));
    let breaths = 0;
    let readNow = 0;
    let biggest = 0;
    const reading = (o: unknown) => {
      readNow++;
      return o;
    };
    db.photos.hook('reading', reading);
    const toArray = vi.spyOn(db.photos, 'toArray');
    const r = await fillTiny(
      deps({
        breathe: async () => {
          breaths++;
          biggest = Math.max(biggest, readNow);
          readNow = 0;
        },
      }),
      null,
    );
    db.photos.hook('reading').unsubscribe(reading);
    expect(r.filled).toBe(total);
    expect(await db.photoTiny.count()).toBe(total);
    expect(toArray).not.toHaveBeenCalled();
    expect(breaths).toBeGreaterThan(total / FILL_PAGE);
    expect(biggest).toBeLessThanOrEqual(FILL_PAGE * 2); // a batch of rows, and the same rows looked at again right before their copies are written
  });

  it('skips a thumbnail that cannot be read now, records nothing, and gets it on a later pass', async () => {
    await db.photos.bulkPut([photo('c1', 0), photo('c1', 1)]);
    vi.mocked(tinyFields).mockImplementationOnce(async () => null);
    const r = await fillTiny(deps(), null);
    expect(r.filled).toBe(1);
    expect(r.skipped).toEqual([pid('c1', 0)]);
    expect(await copy(pid('c1', 0))).toBeUndefined();
    expect(Object.keys((await db.photos.get(pid('c1', 0)))!).some((k) => /tiny|fail|skip|error/i.test(k))).toBe(false);
    const again = await fillTiny(deps(), r.skipped);
    expect(again.filled).toBe(1);
    expect(await copy(pid('c1', 0))).toBeDefined();
  });

  it('does not write a copy over a thumbnail that was replaced while its bytes were being read', async () => {
    await db.photos.put(photo('c1', 0));
    const original = vi.mocked(tinyFields).getMockImplementation()!;
    vi.mocked(tinyFields).mockImplementationOnce(async (row) => {
      const f = await original(row);
      await db.photos.update((row as PhotoRecord).id, { thumb: blobOf(4000, 55) });
      return f;
    });
    const r = await fillTiny(deps(), null);
    expect(r.filled).toBe(0);
    expect(await copy(pid('c1', 0))).toBeUndefined();
    await fillTiny(deps(), null);
    expect((await copy(pid('c1', 0)))!.bytes.byteLength).toBe(4000);
  });

  it('stops part-way when told to (sign-out) and says it did not finish', async () => {
    await db.photos.bulkPut(Array.from({ length: FILL_PAGE * 3 }, (_, i) => photo('c1', i)));
    let pages = 0;
    const r = await fillTiny(deps({ stopped: () => pages >= 2, breathe: async () => void pages++ }), null);
    expect(r.paused).toBe(true);
    expect(await db.photoTiny.count()).toBeLessThan(FILL_PAGE * 3);
  });

  it('a row that is not a picture has nothing to do', () => {
    expect(needsTiny({ ...photo('c1', 0), thumb: undefined as unknown as Blob })).toBe(false);
    expect(needsTiny({ ...photo('c1', 0), thumb: { thumb: true } as unknown as Blob })).toBe(false);
    expect(needsTiny(photo('c1', 0))).toBe(true);
  });
});

describe('fillTiny: named photos', () => {
  it('refreshes a copy of another thumbnail, makes a missing one, removes the one of a deleted photo, and leaves a fresh one alone (not even a write)', async () => {
    await db.photos.bulkPut([photo('c1', 0), photo('c1', 1), photo('c1', 2), photo('c1', 3)]);
    await fillTiny(deps(), null);
    // 1 gets another thumbnail, 2 loses its copy, 3 is deleted
    await db.photos.update(pid('c1', 1), { thumb: blobOf(3100, 99) });
    await db.photoTiny.delete(pid('c1', 2));
    await db.photos.delete(pid('c1', 3));
    let writes: string[] = [];
    const log = (k: string) => (id: string) => void writes.push(`${k}:${id}`);
    const c = log('creating');
    const u = (_m: unknown, id: string) => void writes.push(`updating:${id}`);
    const d = log('deleting');
    db.photoTiny.hook('creating', c as never);
    db.photoTiny.hook('updating', u as never);
    db.photoTiny.hook('deleting', d as never);
    const r = await fillTiny(deps(), [pid('c1', 0), pid('c1', 1), pid('c1', 2), pid('c1', 3)]);
    db.photoTiny.hook('creating').unsubscribe(c as never);
    db.photoTiny.hook('updating').unsubscribe(u as never);
    db.photoTiny.hook('deleting').unsubscribe(d as never);
    expect(r).toMatchObject({ filled: 2, removed: 1 });
    writes = writes.sort();
    expect(writes).toEqual([`creating:${pid('c1', 2)}`, `deleting:${pid('c1', 3)}`, `updating:${pid('c1', 1)}`]);
    const p1 = (await copy(pid('c1', 1)))!;
    expect(p1.bytes.byteLength).toBe(3100);
    expect(new Uint8Array(p1.bytes)[0]).toBe(99);
    expect(p1.of).toBe(thumbKey((await db.photos.get(pid('c1', 1)))!));
  });
});

describe('it is not a change of any photo', () => {
  async function synced() {
    const c = { ...blankCase(getSpecialty('endo')), id: 'c1', updatedAt: 5000, createdAt: 1, driveSyncedAt: 5000, driveFolderId: 'dir' };
    await db.cases.put(c);
    await db.photos.bulkPut([photo('c1', 0, { driveFileId: 'f0', driveSyncedAt: 1000, driveSig: 'sig0' }), photo('c1', 1, { driveFileId: 'f1', driveSyncedAt: 1001, driveSig: 'sig1' })]);
    return c;
  }

  it('the photo rows are deep-equal before and after, and the case, photoSignature and an export fingerprint are unchanged', async () => {
    const c = await synced();
    const before = await db.photos.toArray();
    const fp = fingerprintOf(c, before);
    const sigs = before.map((p) => photoSignature(p));
    const r = await fillTiny(deps(), null);
    expect(r.filled).toBe(2);
    const after = await db.photos.toArray();
    expect(after).toEqual(before);
    expect(after.map((p) => photoSignature(p))).toEqual(sigs);
    expect(fingerprintOf((await db.cases.get('c1'))!, after)).toBe(fp);
    expect(await db.cases.get('c1')).toEqual(c);
  });

  it('writes the photos table not at all: no hook on it fires during a fill', async () => {
    await synced();
    const seen: string[] = [];
    const note = (k: string) => () => void seen.push(k);
    const c = note('creating');
    const u = note('updating');
    const d = note('deleting');
    db.photos.hook('creating', c);
    db.photos.hook('updating', u);
    db.photos.hook('deleting', d);
    await fillTiny(deps(), null);
    await fillTiny(deps(), [pid('c1', 0)]);
    db.photos.hook('creating').unsubscribe(c);
    db.photos.hook('updating').unsubscribe(u);
    db.photos.hook('deleting').unsubscribe(d);
    expect(seen).toEqual([]);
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
    // The seeded case and photos are all backed up; the only thing waiting is the library file (the settings), which every new device has. It is not a case, so nothing is counted.
    await vi.waitFor(() => expect(statuses.length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(statuses.at(-1)?.pending).toBe(0));
    timers.length = 0;
    await fillTiny(deps(), null);
    expect(timers.map((t) => t.ms)).toEqual([]);
    expect(statuses.at(-1)?.pending).toBe(0);
    // ...while a real change right after still does (the hook is on and looking)
    await db.photos.update(pid('c1', 0), { category: 'intraoral' });
    expect(timers.some((t) => t.ms > 0 && t.ms <= SEND_QUIET_MS)).toBe(true);
    engine.stop();
  });
});

describe('the running filler', () => {
  it('fills what is there after the start delay, and again soon after a photo is added, gets another thumbnail, or is deleted', async () => {
    await db.photos.put(photo('c1', 0));
    const f = fillerFor();
    f.start();
    await vi.waitFor(async () => expect(await copy(pid('c1', 0))).toBeDefined());
    await db.photos.put(photo('c1', 1)); // a photo arrives (restore, import, composite...)
    await vi.waitFor(async () => expect(await copy(pid('c1', 1))).toBeDefined());
    await db.photos.update(pid('c1', 1), { thumb: blobOf(2500, 3) }); // a thumbnail replaced
    await vi.waitFor(async () => expect((await copy(pid('c1', 1)))!.bytes.byteLength).toBe(2500));
    await db.photos.delete(pid('c1', 0)); // a photo deleted (or a case deleted for good)
    await vi.waitFor(async () => expect(await copy(pid('c1', 0))).toBeUndefined());
    f.stop();
  });

  it('a rename, a move or a reorder does not make it work again, and its own writes do not start another round', async () => {
    await db.photos.put(photo('c1', 0));
    const f = fillerFor();
    f.start();
    await vi.waitFor(async () => expect(await copy(pid('c1', 0))).toBeDefined());
    await wait(80);
    vi.mocked(tinyFields).mockClear();
    await db.photos.update(pid('c1', 0), { name: 'renamed.jpg', order: 3, category: 'intraoral', updatedAt: 9999 });
    await wait(120);
    expect(tinyFields).not.toHaveBeenCalled();
    f.stop();
  });

  it('does nothing while a long job is running or a Drive restore is on, and carries on afterwards', async () => {
    await db.photos.put(photo('c1', 0));
    const end = beginBusy('export');
    const f = fillerFor();
    f.start();
    await wait(80);
    expect(await copy(pid('c1', 0))).toBeUndefined();
    expect(await f.runNow()).toBeNull();
    end();
    await vi.waitFor(async () => expect(await copy(pid('c1', 0))).toBeDefined());
    f.stop();

    await db.photos.put(photo('c1', 1));
    useDrive.setState({ status: 'restoring' });
    const g = fillerFor();
    g.start();
    await wait(80);
    expect(await copy(pid('c1', 1))).toBeUndefined();
    useDrive.setState({ status: 'idle', restoreWanted: true });
    expect(await g.runNow()).toBeNull();
    useDrive.setState({ restoreWanted: false });
    await vi.waitFor(async () => expect(await copy(pid('c1', 1))).toBeDefined());
    g.stop();
  });

  it('tries a thumbnail that could not be read again later, and never throws', async () => {
    await db.photos.put(photo('c1', 0));
    vi.mocked(tinyFields).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const f = fillerFor();
    f.start();
    await vi.waitFor(async () => expect(await copy(pid('c1', 0))).toBeDefined(), { timeout: 3000 });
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
    expect(await db.photoTiny.count()).toBe(0);
    expect(await f.runNow()).toBeNull();
    expect(tinyFields).not.toHaveBeenCalled();
  });

  it('the calm start: the first pass waits for the gate (the first Drive pass); a stop or restart meanwhile cancels that wait', async () => {
    await db.photos.put(photo('c1', 0));
    let release!: () => void;
    const f = fillerFor();
    f.start(new Promise<void>((r) => (release = r)));
    await wait(80);
    expect(await db.photoTiny.count()).toBe(0);
    release();
    await vi.waitFor(async () => expect(await copy(pid('c1', 0))).toBeDefined(), { timeout: 3000 });
    f.stop();

    // Stopped while waiting: the gate opening later starts nothing.
    await db.photos.put(photo('c1', 1));
    let release2!: () => void;
    const g = fillerFor();
    g.start(new Promise<void>((r) => (release2 = r)));
    g.stop();
    release2();
    await wait(80);
    expect(await copy(pid('c1', 1))).toBeUndefined();
  });

  it('stopping while a pass is going leaves the rest alone; starting again carries on', async () => {
    await db.photos.bulkPut(Array.from({ length: FILL_PAGE * 3 }, (_, i) => photo('c1', i)));
    const f = fillerFor({ breatheMs: 15 });
    f.start();
    const run = f.runNow();
    await wait(20);
    f.stop();
    await run;
    const done = await db.photoTiny.count();
    expect(done).toBeLessThan(FILL_PAGE * 3);
    await wait(80);
    expect(await db.photoTiny.count()).toBe(done);
    f.start();
    await vi.waitFor(async () => expect(await db.photoTiny.count()).toBe(FILL_PAGE * 3), { timeout: 3000 });
    f.stop();
  });
});
