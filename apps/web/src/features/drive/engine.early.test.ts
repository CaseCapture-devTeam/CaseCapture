import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { createDriveEngine, EARLY_SEND_MAX, type DriveEngine, type EngineDeps } from './engine';
import { FakeDrive, makeCase, makePhoto } from './fakeDrive';
import { Offline } from './provider';
import type { Span } from './diag/storageTiming';

/**
 * A slow device must still get its own edits out. The first pass after the app opens looks at Drive in full before it sends; if that look takes minutes and the pass is cut
 * short (the page frozen or closed), the next start begins again from the beginning and the edits never leave. So right after Drive is LISTED, the TEXT of the waiting cases goes
 * up (only the cases Drive has nothing newer for), and the slow steps follow.
 */
let userId: string;
let n = 0;
let drive: FakeDrive;
let engine: DriveEngine;
let t: number;

function make(over: Partial<EngineDeps> = {}) {
  engine = createDriveEngine({
    db,
    provider: drive,
    refreshAuth: async () => undefined,
    now: () => Date.now(),
    isOnline: () => true,
    onStatus: () => undefined,
    perf: () => (t += 10),
    random: () => 1,
    setTimer: () => 0,
    clearTimer: () => undefined,
    listen: false,
    restore: {},
    ...over,
  });
  engine.start();
}
const latest = () => engine.reports()[0]!;
const idx = (call: string) => drive.calls.findIndex((c) => c === call || c.startsWith(call));

beforeEach(async () => {
  userId = `drive-early-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  t = 0;
});
afterEach(async () => {
  engine.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the early send on the first pass', () => {
  it('sends the waiting text right after Drive is listed, BEFORE the cases that come in, then the normal send finishes the job', async () => {
    make();
    await db.cases.put(makeCase('mine', 5000));
    drive.seedCase(makeCase('theirs', 7000), [makePhoto('theirs', 0)]);
    await engine.runPass('start');
    expect(idx('listCases')).toBeGreaterThanOrEqual(0);
    expect(idx('putCase:mine')).toBeGreaterThan(idx('listCases'));
    // the case that comes in is fetched after the early send
    expect(idx('getCase:theirs')).toBeGreaterThan(idx('putCase:mine'));
    const r = latest();
    expect(r.stages.map((s) => s.stage)).toEqual(['folder', 'look', 'early', 'restore', 'send']);
    expect(r.stages.find((s) => s.stage === 'early')).toMatchObject({ casesSent: 1 });
    expect(r.outcome).toBe('ok');
    // it is stamped by the normal send, and Drive holds it
    expect((await db.cases.get('mine'))!.driveSyncedAt).toBe(5000);
    expect(drive.cases.has('mine')).toBe(true);
  });

  it('sends only the text first: the full pictures wait for the normal send', async () => {
    make();
    await db.cases.put(makeCase('mine', 5000));
    await db.photos.put(makePhoto('mine', 0));
    drive.seedCase(makeCase('theirs', 7000));
    await engine.runPass('start');
    expect(idx('putPhoto:mine/mine-p0/thumb')).toBeGreaterThanOrEqual(0);
    // the case TEXT goes first, before any picture
    expect(idx('putCase:mine')).toBeGreaterThanOrEqual(0);
    expect(idx('putCase:mine')).toBeLessThan(idx('putPhoto:mine/mine-p0/thumb'));
    // the first full picture goes only after the early step is over (after the cases that came in were fetched)
    expect(idx('putPhoto:mine/mine-p0/full')).toBeGreaterThan(idx('getCase:theirs'));
  });

  it('does NOT send a case Drive has a newer copy of (a possible clash): the normal order merges it first', async () => {
    make();
    // this device last matched Drive at 3000 and changed the case since (5000); another device saved 6000 meanwhile
    await db.cases.put(makeCase('clash', 5000, { driveSyncedAt: 3000 }));
    drive.seedCase(makeCase('clash', 6000));
    await engine.runPass('start');
    const r = latest();
    expect(r.stages.map((s) => s.stage)).not.toContain('early');
    // the merge came first: the case was fetched before anything was put
    expect(idx('getCase:clash')).toBeGreaterThanOrEqual(0);
    expect(idx('putCase:clash') === -1 || idx('getCase:clash') < idx('putCase:clash')).toBe(true);
  });

  it('does NOT send first a case this device once matched in Drive but that Drive no longer lists (removed there): the full look judges it', async () => {
    make();
    await db.cases.put(makeCase('vanished', 5000, { driveSyncedAt: 3000 }));
    await engine.runPass('start');
    expect(latest().stages.map((s) => s.stage)).not.toContain('early');
  });

  it('sends a case Drive holds only the copy this device already matched', async () => {
    make();
    await db.cases.put(makeCase('edited', 5000, { driveSyncedAt: 3000 }));
    drive.seedCase(makeCase('edited', 3000));
    await engine.runPass('start');
    expect(latest().stages.find((s) => s.stage === 'early')).toMatchObject({ casesSent: 1 });
    expect(idx('putCase:edited')).toBeGreaterThan(idx('listCases'));
  });

  it('never more than a few cases first', async () => {
    make();
    for (let i = 0; i < EARLY_SEND_MAX + 3; i++) await db.cases.put(makeCase(`c${i}`, 5000 + i));
    await engine.runPass('start');
    expect(latest().stages.find((s) => s.stage === 'early')!.casesSent).toBe(EARLY_SEND_MAX);
    // the rest follow in the normal send
    expect(latest().stages.find((s) => s.stage === 'send')!.casesSent).toBe(EARLY_SEND_MAX + 3);
  });

  it('only the first pass of a session does it; a later pass keeps the order: look, then send', async () => {
    make();
    await engine.runPass('start');
    await db.cases.put(makeCase('later', 9000));
    await engine.runPass('timer');
    expect(latest().stages.map((s) => s.stage)).not.toContain('early');
  });

  it('nothing waiting: no early step at all', async () => {
    make();
    drive.seedCase(makeCase('theirs', 7000));
    await engine.runPass('start');
    expect(latest().stages.map((s) => s.stage)).not.toContain('early');
  });

  it('a problem while sending first (the connection drops) ends the pass like any other, and the edit is still waiting', async () => {
    make();
    await db.cases.put(makeCase('mine', 5000));
    drive.failures.push({ when: (c) => c.startsWith('putCase:'), error: () => new Offline('x'), times: 1 });
    await engine.runPass('start');
    expect(latest().outcome).toBe('offline');
    expect((await db.cases.get('mine'))!.driveSyncedAt ?? 0).toBeLessThan(5000);
  });
});

describe('the pass log carries what the new recorder knows', () => {
  it('the first pass tells how the app started; later passes do not', async () => {
    make();
    await engine.runPass('start');
    await engine.runPass('timer');
    const [second, first] = engine.reports();
    expect(first!.startNotes).toBeDefined();
    expect(first!.startNotes!.hiddenBeforeMs).toBeGreaterThanOrEqual(0);
    expect(second!.startNotes).toBeUndefined();
    expect(first!.appAgeMs).toBeGreaterThan(0);
  });

  it('a tiny read of the device database is timed at the start of every pass, with what the storage was busy with', async () => {
    const busy: Span[] = [{ kind: 'health', start: -1_000_000, end: null }];
    make({ diag: { storage: () => busy } });
    await engine.runPass('start');
    await new Promise((r) => setTimeout(r, 20));
    const r = latest();
    expect(typeof r.storageProbeMs).toBe('number');
    expect(r.storageProbeBusy).toEqual(['health']);
  });

  it('storage work and requests of a step end up in its split', async () => {
    const spans: Span[] = [{ kind: 'cases', start: -1_000_000, end: 1_000_000 }];
    make({ diag: { storage: () => spans } });
    drive.seedCase(makeCase('theirs', 7000));
    await engine.runPass('start');
    const split = latest().stages.find((s) => s.stage === 'restore')!.split!;
    expect(split.storageKinds.cases).toBeGreaterThan(0);
    expect(split.internet).toBe(0);
  });
});
