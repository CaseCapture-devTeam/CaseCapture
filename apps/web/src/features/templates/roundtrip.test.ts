import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSpecialties } from '@/app/stores';
import { useContent } from '@/features/content/store';
import { closeUserDb, db, deleteUserDb, openUserDb, type CustomTemplate } from '@/storage/db';
import { exportBackup, importBackup, mergeLibraryData, readLibraryData } from '@/storage/backup';
import { createDriveEngine, type DriveEngine, SEND_QUIET_MS } from '@/features/drive/engine';
import { FakeDrive } from '@/features/drive/fakeDrive';
import { libraryBackupFile, parseLibraryBackup } from '@/features/drive/serialize';
import { createTemplateSession } from './session';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `tpl-roundtrip-${++n}`;
  await openUserDb(userId);
  useContent.setState({ doc: null, ready: true });
  useSpecialties.setState({ custom: [] });
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

/** A real template, made through the editor session (with slots, keys, base version and snapshot). */
async function makeTemplate(): Promise<CustomTemplate> {
  const s = createTemplateSession({ delay: 10, now: () => 2_000_000, track: () => undefined });
  await s.getState().open('ortho');
  s.getState().edit((d) => ({
    ...d,
    problem: d.problem.filter((c) => c.label !== 'Skeletal').concat({ label: 'Habits', presets: ['Thumb sucking'] }),
    plan: d.plan.map((r) => (r.label === 'Appliance' ? { ...r, label: 'Device' } : r)),
  }));
  await s.getState().close();
  return (await db.templates.get('ortho'))!;
}

describe('a template travels in a .ccbackup file', () => {
  it('comes back exactly as it was, with its base version, snapshot, slots and keys', async () => {
    const before = await makeTemplate();
    expect(before.baseVersion).toBe(0);
    expect(before.problem.map((c) => c.slot)).toEqual([0, 2, 3, 4]);
    expect(before.plan.find((r) => r.label === 'Device')!.key).toBe('Appliance');

    const file = await exportBackup();
    for (const t of db.tables) await t.clear();
    expect(await db.templates.count()).toBe(0);
    await importBackup(file);
    expect(await db.templates.get('ortho')).toEqual(before);
  });

  it('importing an older copy never replaces a newer one on the device', async () => {
    const old = await makeTemplate();
    const file = await exportBackup();
    await db.templates.put({ ...old, findings: ['Edited later'], updatedAt: old.updatedAt + 1000 });
    await importBackup(file);
    expect((await db.templates.get('ortho'))!.findings).toEqual(['Edited later']);
  });
});

describe('a template travels in the Google Drive library file', () => {
  it('the library file carries it with the new fields; merging it back gives the same row', async () => {
    const before = await makeTemplate();
    const lib = libraryBackupFile(await readLibraryData(), 1);
    const parsed = parseLibraryBackup(JSON.parse(JSON.stringify(lib)))!;
    expect(parsed.templates[0]).toEqual(before);

    await db.templates.clear();
    await mergeLibraryData(parsed);
    expect(await db.templates.get('ortho')).toEqual(before);
  });

  it('the newer copy wins in both directions', async () => {
    const mine = await makeTemplate();
    const older = { ...mine, updatedAt: mine.updatedAt - 10, findings: ['Older'] };
    const newer = { ...mine, updatedAt: mine.updatedAt + 10, findings: ['Newer'], baseVersion: 7 };
    await mergeLibraryData({ learned: [], pairs: [], corrections: [], kv: [], templates: [older] });
    expect((await db.templates.get('ortho'))!.findings).toEqual(mine.findings);
    await mergeLibraryData({ learned: [], pairs: [], corrections: [], kv: [], templates: [newer] });
    expect(await db.templates.get('ortho')).toMatchObject({ findings: ['Newer'], baseVersion: 7 });
  });
});

describe('a template change marks the library as changed for the Drive engine', () => {
  let drive: FakeDrive;
  let engine: DriveEngine;
  let timers: { id: number; fn: () => void; ms: number }[];
  let clock: number;

  beforeEach(() => {
    drive = new FakeDrive();
    timers = [];
    clock = 10_000_000;
    engine = createDriveEngine({
      db,
      provider: drive,
      refreshAuth: async () => undefined,
      now: () => ++clock,
      isOnline: () => true,
      onStatus: () => undefined,
      random: () => 1,
      setTimer: (fn, ms) => {
        const id = timers.length + 1;
        timers.push({ id, fn, ms });
        return id;
      },
      clearTimer: (id) => {
        timers = timers.filter((t) => t.id !== id);
      },
      listen: false,
    });
    engine.start();
  });
  afterEach(() => engine.stop());

  it('saving, changing and resetting a template each ask for a backup soon, and the next pass uploads the library with it', async () => {
    await engine.runPass(); // first pass: an empty library
    const uploads = () => drive.count('putLibrary');
    const base = uploads();

    timers = [];
    const row = await makeTemplate(); // creating
    expect(timers.some((t) => t.ms > 0 && t.ms <= SEND_QUIET_MS)).toBe(true);
    await engine.runPass();
    expect(uploads()).toBe(base + 1);
    const lib = JSON.parse(drive.library!) as { templates: CustomTemplate[] };
    expect(lib.templates).toHaveLength(1);
    expect(lib.templates[0]).toMatchObject({ id: 'ortho', baseVersion: 0, nextSlot: row.nextSlot });

    await engine.runPass(); // nothing changed: nothing uploaded
    expect(uploads()).toBe(base + 1);

    timers = [];
    await db.templates.update('ortho', { findings: ['Changed'] }); // updating
    expect(timers.some((t) => t.ms > 0 && t.ms <= SEND_QUIET_MS)).toBe(true);
    await engine.runPass();
    expect(uploads()).toBe(base + 2);

    timers = [];
    await db.templates.delete('ortho'); // reset to standard = deleting
    expect(timers.some((t) => t.ms > 0 && t.ms <= SEND_QUIET_MS)).toBe(true);
    await engine.runPass();
    expect(uploads()).toBe(base + 3);
    expect((JSON.parse(drive.library!) as { templates: unknown[] }).templates).toHaveLength(0);
  });
});
