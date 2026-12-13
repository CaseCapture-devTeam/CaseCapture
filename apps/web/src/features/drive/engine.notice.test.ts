import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { createDriveEngine, type DriveEngine } from './engine';
import { FakeDrive, makeCase, makePhoto } from './fakeDrive';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * The notice to the other devices, sender side: one notice PER CASE, right after that case's file is in Drive and before its big pictures are sent; what has no finer
 * notice (a deletion note, a case without its anonymous code) is announced once, in general, after the pass.
 */
let userId: string;
let n = 0;
let drive: FakeDrive;
let engine: DriveEngine;
let log: string[];

function make(withCaseNotices = true) {
  engine = createDriveEngine({
    db,
    provider: drive,
    refreshAuth: async () => undefined,
    now: () => 10_000_000,
    isOnline: () => true,
    onStatus: () => undefined,
    random: () => 1,
    setTimer: () => 0,
    clearTimer: () => undefined,
    listen: false,
    onSent: () => void log.push('notice:general'),
    ...(withCaseNotices ? { onSentCase: (c: { code: string; at: number }) => void log.push(`notice:${c.code}@${c.at}`), onSentLibrary: () => void log.push('notice:library') } : {}),
  });
  engine.start();
}
const order = () => log.filter((l) => l.startsWith('notice:') || /^(putPhoto|putCase|markDeleted|putLibrary)/.test(l));

beforeEach(async () => {
  userId = `drive-notice-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  log = [];
  drive.before = async (call) => void log.push(call);
});
afterEach(async () => {
  engine.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('a notice for each case', () => {
  it('thumbnail, case file, NOTICE for that case, and only then the full image', async () => {
    make();
    await engine.runPass(); // the first pass sends the library file: out of the way
    log.length = 0;
    await db.cases.put(makeCase('c1', 5000, { syncId: 'code-1' }));
    await db.photos.put(makePhoto('c1', 0));
    await engine.runPass();
    expect(order()).toEqual(['putPhoto:c1/c1-p0/thumb', 'putCase:c1', 'notice:code-1@5000', 'putPhoto:c1/c1-p0/full']);
  });

  it('several cases: each is announced after its own file, and never twice; a pass that sends nothing says nothing', async () => {
    make();
    await engine.runPass();
    log.length = 0;
    await db.cases.bulkPut([makeCase('c1', 5000, { syncId: 'code-1' }), makeCase('c2', 6000, { syncId: 'code-2' })]);
    await db.photos.bulkPut([makePhoto('c1', 0), makePhoto('c2', 0)]);
    await engine.runPass();
    expect(order()).toEqual([
      'putPhoto:c1/c1-p0/thumb',
      'putCase:c1',
      'notice:code-1@5000',
      'putPhoto:c1/c1-p0/full',
      'putPhoto:c2/c2-p0/thumb',
      'putCase:c2',
      'notice:code-2@6000',
      'putPhoto:c2/c2-p0/full',
    ]);
    log.length = 0;
    await engine.runPass();
    expect(order()).toEqual([]);
  });

  it('a text edit of a case that is already in Drive: the notice for that case with the new time, nothing general', async () => {
    make();
    await db.cases.put(makeCase('c1', 5000, { syncId: 'code-1' }));
    await engine.runPass();
    log.length = 0;
    await db.cases.put(makeCase('c1', 5600, { syncId: 'code-1' }));
    await engine.runPass();
    expect(order()).toEqual(['putCase:c1', 'notice:code-1@5600']);
  });

  it('a case without its anonymous code, a deletion note: announced in general (once, after the pass); the library file has its own notice', async () => {
    make();
    await db.cases.put(makeCase('plain', 5000, { syncId: undefined })); // no syncId
    await engine.runPass();
    expect(log).toContain('notice:general');
    expect(log.filter((l) => l === 'notice:general')).toHaveLength(1);
    expect(log).toContain('notice:library');
    log.length = 0;
    await db.tombstones.put({ id: 'case:gone', kind: 'case', refId: 'gone', caseId: 'gone', at: 9_999 });
    await engine.runPass();
    expect(order()).toEqual(['markDeleted:gone@9999', 'notice:general']);
  });

  it('without the per-case hook (an older caller) everything is announced in general, once, as before', async () => {
    make(false);
    await db.cases.bulkPut([makeCase('c1', 5000, { syncId: 'code-1' }), makeCase('c2', 6000, { syncId: 'code-2' })]);
    await engine.runPass();
    expect(log.filter((l) => l.startsWith('notice:'))).toEqual(['notice:general']);
  });
});
