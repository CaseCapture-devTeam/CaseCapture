import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { KV } from './bookkeeping';
import { FakeDrive, makeCase, makePhoto, pic } from './fakeDrive';
import { Offline, ServerError } from './provider';
import { runRestore, type RestoreDeps, type RestoreOutcome } from './restore';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/** The repair of thumbnails that were missing in Drive: it backs off (at once, 10 min, 1 h, 12 h), is bounded (3 cases, 8 s), asks in parallel, and is silent when nothing is due. */
let userId: string;
let n = 0;
let drive: FakeDrive;
let clock: number;
let repairs: number;

const MIN = 60_000;
const HOUR = 60 * MIN;

function deps(over: Partial<RestoreDeps> = {}): RestoreDeps {
  return {
    db,
    provider: drive,
    now: () => clock,
    check: () => undefined,
    isOpen: () => false,
    labels: () => ({ fromOtherDevice: 'Copy from another device', replacedHere: 'Replaced here' }),
    placeholder: () => pic(1, 'image/png'),
    newId: () => 'made-up-id',
    onProgress: () => undefined,
    onRepair: () => void repairs++,
    ...over,
  };
}
const look = (over: Partial<RestoreDeps> = {}): Promise<RestoreOutcome> => runRestore(deps(over), { confirmed: true, declined: false });
const asked = () => drive.calls.filter((c) => c.startsWith('getPhoto:')).length;
const listed = () => drive.calls.filter((c) => c.startsWith('listPhotoFiles:')).length;
const list = async () => ((await db.kv.get(KV.restoreRetry))?.value as string[] | undefined) ?? null;
const book = async () => ((await db.kv.get(KV.restoreRetryAt))?.value as Record<string, { at: number; tries: number }> | undefined) ?? null;

/** A case on this device whose pictures all have a stand-in thumbnail, waiting in the repair list. */
async function standIns(caseId: string, count = 1, thumbsInDrive = false) {
  const c: CaseRecord = makeCase(caseId, 5000);
  await db.cases.put(c);
  const photos = Array.from({ length: count }, (_, i) => makePhoto(caseId, i, { thumbPlaceholder: true, pending: true }));
  await db.photos.bulkPut(photos);
  if (thumbsInDrive) for (const p of photos) drive.thumbs.set(`${caseId}/${p.id}`, pic(50));
  const ids = (await list()) ?? [];
  await db.kv.put({ key: KV.restoreRetry, value: [...ids, caseId] });
}

beforeEach(async () => {
  userId = `drive-repair-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  clock = 50_000_000;
  repairs = 0;
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

describe('thumbnail repair: back-off', () => {
  it('a thumbnail missing in Drive is asked once, not again on the next look, then after 10 minutes, 1 hour and 12 hours', async () => {
    await standIns('c1');
    await look();
    expect(asked()).toBe(1);
    expect((await book())!.c1).toEqual({ at: clock, tries: 1 });

    await look();
    clock += 10 * MIN - 1;
    await look();
    expect(asked()).toBe(1);

    clock += 1; // 10 minutes after the first try
    await look();
    expect(asked()).toBe(2);
    expect((await book())!.c1!.tries).toBe(2);

    clock += HOUR - 1;
    await look();
    expect(asked()).toBe(2);
    clock += 1; // 1 hour after the second try
    await look();
    expect(asked()).toBe(3);
    expect((await book())!.c1!.tries).toBe(3);

    clock += 12 * HOUR - 1;
    await look();
    expect(asked()).toBe(3);
    clock += 1; // 12 hours after the third try, and from here on every 12 hours
    await look();
    expect(asked()).toBe(4);
    expect((await book())!.c1!.tries).toBe(4);
    clock += 12 * HOUR;
    await look();
    expect(asked()).toBe(5);
    expect(await list()).toEqual(['c1']);
  });

  it('a repaired case leaves the list and the map; so does a case that has no stand-in left', async () => {
    await standIns('c1');
    await standIns('c2');
    drive.thumbs.set('c2/c2-p0', pic(50));
    await look();
    expect(await list()).toEqual(['c1']);
    expect(Object.keys((await book())!)).toEqual(['c1']);
    expect((await db.photos.get('c2-p0'))!.thumbPlaceholder).toBeUndefined();

    drive.thumbs.set('c1/c1-p0', pic(60));
    clock += 10 * MIN;
    await look();
    expect(await list()).toBeNull();
    expect(await book()).toBeNull();

    // A case whose stand-ins were replaced some other way (or whose pictures are gone) just leaves.
    await standIns('c3');
    await db.photos.where('caseId').equals('c3').modify((p) => void delete p.thumbPlaceholder);
    await look();
    expect(await list()).toBeNull();
    expect(await book()).toBeNull();
  });

  it('a case that enters the list again is tried at once, whatever its earlier entry said', async () => {
    drive.seedCase(makeCase('c1', 8000), [makePhoto('c1', 0)]);
    drive.thumbs.delete('c1/c1-p0');
    await db.kv.put({ key: KV.restoreRetry, value: ['c1'] });
    await db.kv.put({ key: KV.restoreRetryAt, value: { c1: { at: clock, tries: 3 } } });
    await look();
    // Brought in with a stand-in (remembered again, entry reset) and tried right away: one failed try.
    expect((await book())!.c1).toEqual({ at: clock, tries: 1 });
  });
});

describe('thumbnail repair: bounded and quick', () => {
  it('works on at most 3 cases per look; the others get their turn on the next', async () => {
    for (const id of ['c1', 'c2', 'c3', 'c4', 'c5']) await standIns(id);
    await look();
    expect(listed()).toBe(3);
    expect(asked()).toBe(3);
    await look();
    expect(listed()).toBe(5);
    await look(); // all five are waiting out their back-off now
    expect(listed()).toBe(5);
    expect(await list()).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
  });

  it('stops starting new work after 8 seconds; what is left waits for the next look, without counting as a failed try', async () => {
    await standIns('c1');
    await standIns('c2');
    drive.before = async (call) => {
      if (call.startsWith('getPhoto:c1/')) clock += 9000;
    };
    await look();
    expect(asked()).toBe(1);
    expect(Object.keys((await book())!)).toEqual(['c1']);
    expect(await list()).toEqual(['c1', 'c2']);
    drive.before = null;
    await look();
    expect(asked()).toBe(2); // c2 now; c1 is waiting out its back-off
  });

  it('the budget also stops the pictures of one case; a case with pictures left over is not marked as failed', async () => {
    await standIns('c1', 4, true);
    drive.before = async (call) => {
      if (call.startsWith('getPhoto:')) clock += 9000;
    };
    await look({ thumbConcurrency: 1 });
    expect(asked()).toBe(1);
    expect(await list()).toEqual(['c1']);
    expect(await book()).toBeNull();
    drive.before = null;
    await look({ thumbConcurrency: 1 });
    expect(await list()).toBeNull();
  });

  it('asks for the thumbnails in parallel, at most 3 at a time', async () => {
    await standIns('c1', 8, true);
    drive.delay = 5;
    await look();
    expect(drive.maxInFlight).toBeGreaterThan(1);
    expect(drive.maxInFlight).toBeLessThanOrEqual(3);
    expect(await list()).toBeNull();
    expect((await db.photos.where('caseId').equals('c1').toArray()).every((p) => !p.thumbPlaceholder)).toBe(true);
  });

  it('respects the concurrency the pass was given', async () => {
    await standIns('c1', 8, true);
    drive.delay = 5;
    await look({ thumbConcurrency: 2 });
    expect(drive.maxInFlight).toBe(2);
  });
});

describe('thumbnail repair: quiet when nothing is due', () => {
  it('no list, or only cases that wait: zero requests and no "repair" step', async () => {
    await look();
    expect(repairs).toBe(0);
    expect(asked() + listed()).toBe(0);

    await standIns('c1');
    await look();
    expect(repairs).toBe(1);
    const before = asked() + listed();
    await look();
    clock += 5 * MIN;
    await look();
    expect(repairs).toBe(1);
    expect(asked() + listed()).toBe(before);
  });
});

describe('thumbnail repair: errors', () => {
  it('offline ends the pass and is not swallowed; the case is not marked as tried', async () => {
    await standIns('c1');
    drive.failures.push({ when: (c) => c.startsWith('getPhoto:'), error: () => new Offline('offline'), times: 1 });
    await expect(look()).rejects.toBeInstanceOf(Offline);
    expect(await list()).toEqual(['c1']);
    expect(await book()).toBeNull();
    await look(); // the next look carries on at once
    expect(asked()).toBe(2);
  });

  it('a thumbnail the provider refuses for good counts as missing', async () => {
    await standIns('c1');
    drive.failures.push({ when: (c) => c.startsWith('getPhoto:'), error: () => new ServerError('gone', 404), times: 1 });
    await look();
    expect((await book())!.c1).toEqual({ at: clock, tries: 1 });
    expect(await list()).toEqual(['c1']);
  });

  it('what an earlier case learned is kept when a later case ends the pass', async () => {
    await standIns('c1', 1, true);
    await standIns('c2');
    drive.failures.push({ when: (c) => c.startsWith('getPhoto:c2/'), error: () => new Offline('offline'), times: 1 });
    await expect(look()).rejects.toBeInstanceOf(Offline);
    expect(await list()).toEqual(['c2']);
  });
});
