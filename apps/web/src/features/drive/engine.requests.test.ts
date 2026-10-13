import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { GoogleDriveProvider, MemoryIdCache } from './google';
import { ALIVE_MS } from './driveCore';
import { HttpDrive } from './driveHttpFake';
import { makeCase, makePhoto } from './fakeDrive';
import { createDriveEngine, type DriveEngine } from './engine';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * How many requests to Google Drive a send costs: the real engine and the real provider against the request-level fake Drive.
 * A small text edit of a case that is already in Drive is ONE request (the case file itself). "It is still there" answers (the CaseCapture folder, the patient's
 * folder, the pictures' listing) are trusted for 3 minutes; a dentist's "Sync now", the first pass of a session, a tidy-up and any problem make the next pass ask again.
 */
let userId: string;
let n = 0;
let drive: HttpDrive;
let clock: number;
let engine: DriveEngine | null = null;

const provider = () => new GoogleDriveProvider({ getToken: async () => 'tok', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch, sleep: async () => undefined, now: () => clock, onRequest: (n) => engine?.noteRequest(n) });
const start = () => {
  engine?.stop();
  engine = createDriveEngine({ db, provider: provider(), refreshAuth: async () => undefined, now: () => clock, isOnline: () => true, onStatus: () => undefined, setTimer: () => 0, clearTimer: () => undefined, listen: false, random: () => 1 });
  engine.start();
  return engine;
};
/** One pass at `clock + advance`; resolves with the requests it made. */
async function pass(e: DriveEngine, advance: number, manual = false) {
  clock += advance;
  const before = drive.log.length;
  if (manual) await e.runNow();
  else await e.runPass();
  return drive.log.slice(before);
}
const edit = async (id: string, text: string) => {
  const row = (await db.cases.get(id))!;
  await db.cases.put({ ...row, patient: { ...row.patient, cc: text }, updatedAt: ++clock });
};
const describeCall = (c: { method: string; url: string }) => `${c.method} ${new URL(c.url).pathname.replace(/\/files\/[^/?]+/, '/files/<id>')}`;

beforeEach(async () => {
  userId = `drive-requests-${++n}`;
  await openUserDb(userId);
  drive = new HttpDrive();
  clock = 10_000_000;
});
afterEach(async () => {
  engine?.stop();
  engine = null;
  closeUserDb();
  await deleteUserDb(userId);
});

async function seed(photos: number) {
  await db.cases.put(makeCase('c1', 5000));
  for (let i = 1; i <= photos; i++) await db.photos.put(makePhoto('c1', i));
}

describe('a small text edit of a case that is already in Drive', () => {
  it('a case without pictures: ONE request, the case file', async () => {
    await seed(0);
    const e = start();
    await pass(e, 0); // everything goes up (the first pass of the session asks Drive about every folder)
    await edit('c1', 'a');
    const calls = await pass(e, 20_000);
    expect(calls.map(describeCall)).toEqual(['PATCH /upload/drive/v3/files/<id>']);
    // The Sync details screen says so: one request in the last send.
    expect(e.status().lastSend).toEqual({ requests: 1, at: clock });
    // ...and it really is the case file with the new text.
    const file = drive.live('case')[0]!;
    expect(file.content.toString()).toContain('"cc":"a"');
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe((await db.cases.get('c1'))!.updatedAt);
  });

  it('a case with pictures: also ONE request (the pictures are the same ones, checked a moment ago)', async () => {
    await seed(2);
    const e = start();
    await pass(e, 0);
    expect(drive.live('photo')).toHaveLength(2);
    await edit('c1', 'a');
    const first = await pass(e, 20_000);
    expect(first.map(describeCall)).toEqual(['PATCH /upload/drive/v3/files/<id>']);
    // Several edits in a row stay at one request each.
    for (const t of ['b', 'c', 'd']) {
      await edit('c1', t);
      expect(await pass(e, 10_000)).toHaveLength(1);
    }
    expect(drive.live('case')[0]!.content.toString()).toContain('"cc":"d"');
  });

  it('after 3 minutes the folders are asked about again (the CaseCapture folder, the patient\'s folder, the pictures), and then it is quiet again', async () => {
    await seed(2);
    const e = start();
    await pass(e, 0);
    await edit('c1', 'a');
    const slow = await pass(e, ALIVE_MS + 1_000);
    expect(slow.length).toBeGreaterThan(1);
    expect(slow.length).toBeLessThanOrEqual(10);
    await edit('c1', 'b');
    expect(await pass(e, 5_000)).toHaveLength(1);
  });

  it('passes a minute and a half apart: the 3 minutes run from the last real answer, they do not slide on with every pass', async () => {
    await seed(2);
    const e = start();
    await pass(e, 0);
    const sizes: number[] = [];
    for (let i = 0; i < 6; i++) {
      await edit('c1', `t${i}`);
      sizes.push((await pass(e, 90_000)).length);
    }
    // 1 request each, except the pass that comes after 3 minutes have gone by since the last real check (every second one here): that one asks again.
    expect(sizes.filter((s) => s === 1).length).toBeGreaterThanOrEqual(3);
    expect(sizes.filter((s) => s > 1).length).toBeGreaterThanOrEqual(2);
    // The CaseCapture folder itself was asked about again and again during these 9 minutes (the first pass, then about every 3 minutes), not only once.
    const rootChecks = drive.log.filter((c) => c.method === 'GET' && /fields=id%2Ctrashed%2CappProperties/.test(c.url)).length;
    expect(rootChecks).toBeGreaterThanOrEqual(3);
  });

  it('"Sync now" (a pass the dentist asked for) asks Drive again, and so does the first pass after the app was opened again', async () => {
    await seed(2);
    const e = start();
    await pass(e, 0);
    await edit('c1', 'a');
    expect((await pass(e, 5_000, true)).length).toBeGreaterThan(1);
    await edit('c1', 'b');
    expect(await pass(e, 5_000)).toHaveLength(1);
    // A new session (a fresh engine and provider, nothing remembered in memory).
    const again = start();
    await edit('c1', 'c');
    expect((await pass(again, 5_000)).length).toBeGreaterThan(1);
  });

  it('a pass that met a problem makes the next one ask again', async () => {
    await seed(2);
    const e = start();
    await pass(e, 0);
    await edit('c1', 'a');
    drive.failures.push({ when: (c) => c.method === 'PATCH', make: () => 'throw', times: 1 });
    await pass(e, 5_000);
    expect((await db.cases.get('c1'))!.driveSyncedAt).not.toBe((await db.cases.get('c1'))!.updatedAt);
    const calls = await pass(e, 10_000);
    expect(calls.length).toBeGreaterThan(1);
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe((await db.cases.get('c1'))!.updatedAt);
  });

  it('a folder found gone while writing is noticed at once, whatever the 3 minutes: the case is made again and its pictures go up again', async () => {
    await seed(2);
    const e = start();
    await pass(e, 0);
    // The dentist deletes the whole patient folder in Drive; 20 seconds later the case is edited.
    const folder = drive.live('casedir').find((f) => f.appProperties.caseId === 'c1')!;
    folder.trashed = true;
    await edit('c1', 'after the folder went');
    for (let i = 0; i < 3 && drive.live('photo').length < 2; i++) await pass(e, 20_000);
    expect(drive.live('casedir').filter((f) => f.appProperties.caseId === 'c1')).toHaveLength(1);
    expect(drive.live('photo')).toHaveLength(2);
    expect(drive.live('thumb')).toHaveLength(2);
    expect(drive.live('case')).toHaveLength(1);
    expect(drive.live('case')[0]!.content.toString()).toContain('after the folder went');
  });

  it('a picture deleted in Drive by hand is found at the next check (within 3 minutes, or at once on "Sync now") and sent again', async () => {
    await seed(2);
    const e = start();
    await pass(e, 0);
    drive.live('photo')[0]!.trashed = true;
    await edit('c1', 'a');
    await pass(e, ALIVE_MS + 1_000);
    for (let i = 0; i < 2 && drive.live('photo').length < 2; i++) await pass(e, 5_000, true);
    expect(drive.live('photo')).toHaveLength(2);
  });
});
