import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { FakeDrive, makeCase, pic } from './fakeDrive';
import { runRestore, type RestoreDeps } from './restore';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/** The restore step and a case that is open in the editor: held unless the app says the case may be replaced (and says it again at the moment of writing). */
let userId: string;
let n = 0;
let drive: FakeDrive;
let clock = 10_000_000;
let open: Set<string>;

function deps(over: Partial<RestoreDeps> = {}): RestoreDeps {
  return {
    db,
    provider: drive,
    now: () => ++clock,
    check: () => undefined,
    isOpen: (id) => open.has(id),
    labels: () => ({ fromOtherDevice: 'Copy from another device', replacedHere: 'Replaced here' }),
    placeholder: () => pic(1, 'image/png'),
    newId: () => 'made-up-id',
    onProgress: () => undefined,
    ...over,
  };
}
const run = (over: Partial<RestoreDeps> = {}) => runRestore(deps(over), { confirmed: true, declined: false });

beforeEach(async () => {
  userId = `drive-restore-open-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  open = new Set(['c1']);
  await db.cases.put({ ...makeCase('c1', 5000), driveSyncedAt: 5000 });
  drive.seedCase(makeCase('c1', 8000));
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

describe('restore and a case that is open', () => {
  it('without any permission the open case is held, as before (a newer copy only; nothing is written)', async () => {
    const out = await run();
    expect(out).toMatchObject({ restored: 0, held: ['c1'], heldConflict: [] });
    expect((await db.cases.get('c1'))!.updatedAt).toBe(5000);
  });

  it('when the app allows it the case is replaced, and the app is told right after the write', async () => {
    const told: number[] = [];
    const asked: string[] = [];
    const out = await run({
      mayReplaceOpen: (id, kind) => (asked.push(`${id}:${kind}`), true),
      onReplacedOpen: async () => void told.push((await db.cases.get('c1'))!.updatedAt),
    });
    expect(out).toMatchObject({ restored: 1, held: [] });
    expect(asked).toContain('c1:newer');
    // The database already held the new copy when the editor was told.
    await vi.waitFor(() => expect(told).toEqual([8000]));
  });

  it('a moment that turns wrong while the pictures are coming holds it back at the very last step', async () => {
    let calm = true;
    drive.before = async (call) => {
      if (call.startsWith('getCase')) calm = false; // the dentist touches the screen while the case is being read
    };
    const told: string[] = [];
    const out = await run({ mayReplaceOpen: () => calm, onReplacedOpen: (id) => void told.push(id) });
    expect(out.held).toEqual(['c1']);
    expect(out.restored).toBe(0);
    expect(told).toEqual([]);
    expect((await db.cases.get('c1'))!.updatedAt).toBe(5000);
  });

  it('a case changed on both devices is held as a both-changed case unless the app allows it; then this device\'s copy becomes a version', async () => {
    await db.cases.put({ ...makeCase('c1', 6000), driveSyncedAt: 5000 });
    const held = await run();
    expect(held).toMatchObject({ held: ['c1'], heldConflict: ['c1'] });
    expect(await db.snapshots.count()).toBe(0);

    const kinds: string[] = [];
    const done = await run({ mayReplaceOpen: (_id, kind) => (kinds.push(kind), true) });
    expect(kinds).toContain('conflict');
    expect(done).toMatchObject({ restored: 1, conflicts: 1, held: [], heldConflict: [] });
    const versions = await db.snapshots.toArray();
    expect(versions.map((v) => v.label)).toEqual(['Replaced here']);
  });

  it('a case deleted for good on the other device while open is removed here too, with no permission asked; the editor is told once', async () => {
    drive.seedDeleted('c1', 9000);
    const gone: [string, string][] = [];
    const out = await run({ onOpenGone: (id, why) => void gone.push([id, why]) });
    expect(out).toMatchObject({ removed: 1, held: [] });
    expect(await db.cases.get('c1')).toBeUndefined();
    expect(await db.tombstones.get('case:c1')).toMatchObject({ at: 9000 });
    expect(gone).toEqual([['c1', 'deleted']]);
    // the next pass has nothing left to tell
    await run({ onOpenGone: (id, why) => void gone.push([id, why]) });
    expect(gone).toHaveLength(1);
  });

  it('a newer copy that puts the open case in the trash comes in without permission; the editor lets go (it is not reloaded)', async () => {
    drive.seedCase(makeCase('c1', 8000, { deletedAt: 7000, trashAct: { at: 7000, on: true } }));
    const gone: [string, string][] = [];
    const reloaded: string[] = [];
    const out = await run({ onOpenGone: (id, why) => void gone.push([id, why]), onReplacedOpen: (id) => void reloaded.push(id) });
    expect(out).toMatchObject({ restored: 1, held: [] });
    expect(await db.cases.get('c1')).toMatchObject({ deletedAt: 7000, trashAct: { at: 7000, on: true }, updatedAt: 8000 });
    expect(gone).toEqual([['c1', 'trashed']]);
    expect(reloaded).toEqual([]);
  });

  it('a newer copy of the open case that is not in the trash is still held, as before', async () => {
    const gone: string[] = [];
    const out = await run({ onOpenGone: (id) => void gone.push(id) });
    expect(out.held).toEqual(['c1']);
    expect(gone).toEqual([]);
  });

  it('this device trashed the case later than the newer copy says: the copy is held (not trashed twice) and nothing is told', async () => {
    await db.cases.put({ ...makeCase('c1', 6000), deletedAt: 5500, trashAct: { at: 5500, on: true }, driveSyncedAt: 5000 });
    const gone: string[] = [];
    const out = await run({ onOpenGone: (id) => void gone.push(id) });
    expect(out.held).toEqual(['c1']);
    expect(gone).toEqual([]);
  });
});
