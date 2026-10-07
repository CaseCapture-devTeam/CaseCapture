import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, kvGet, kvSet, openUserDb } from './db';
import { exportBackup, importBackup, isDeviceOnlyKey, mergeLibraryData, readLibraryData } from './backup';
import { mergeKv } from './merge';
import { MY_TOOTH_OPTIONS_KEY, addOwn, changeOwn, emptyMyToothOptions, setHidden, type MyToothOptions } from '@/features/specialties/widgets/toothOptionsConfig';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));

/** The dentist's own tooth-chart options are a plain library setting: they travel in the backup and in Google Drive, and the newer copy wins. */

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `backup-tooth-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const T = 1_790_000_000_000;
const mineAt = (name: string, at: number): MyToothOptions =>
  setHidden(changeOwn(addOwn(emptyMyToothOptions(), 'plan', 'u_aaaaaaa1', at), 'plan', 'u_aaaaaaa1', { label: { en: name, ar: name } }, at + 1), 'plan', 'whitening', true, at + 2);

describe('the tooth-chart options in a backup', () => {
  it('is not a device-only key', () => {
    expect(isDeviceOnlyKey(MY_TOOTH_OPTIONS_KEY)).toBe(false);
    expect(isDeviceOnlyKey('toothOptions.other')).toBe(false);
  });

  it('is part of the library data that Google Drive and the backup carry', async () => {
    await kvSet(MY_TOOTH_OPTIONS_KEY, mineAt('Splint', T));
    const { kv } = await readLibraryData();
    expect(kv.find((r) => r.key === MY_TOOTH_OPTIONS_KEY)!.value).toMatchObject({ plan: [{ id: 'u_aaaaaaa1' }], hidden: ['plan:whitening'] });
  });

  it('survives a backup and a restore on an empty device', async () => {
    const mine = mineAt('Splint', T);
    await kvSet(MY_TOOTH_OPTIONS_KEY, mine);
    const file = await exportBackup();
    await db.kv.clear();
    expect(await kvGet(MY_TOOTH_OPTIONS_KEY, null)).toBeNull();
    await importBackup(file);
    expect(await kvGet(MY_TOOTH_OPTIONS_KEY, null)).toEqual(mine);
  });

  it('restoring over a device that has newer options keeps the device copy; over older ones, the file copy wins', async () => {
    await kvSet(MY_TOOTH_OPTIONS_KEY, mineAt('From the file', T + 100));
    const file = await exportBackup();

    await kvSet(MY_TOOTH_OPTIONS_KEY, mineAt('Newer on this device', T + 9000));
    await importBackup(file);
    expect((await kvGet<MyToothOptions>(MY_TOOTH_OPTIONS_KEY, emptyMyToothOptions())).plan[0]!.label.en).toBe('Newer on this device');

    await kvSet(MY_TOOTH_OPTIONS_KEY, mineAt('Older on this device', T - 9000));
    await importBackup(file);
    expect((await kvGet<MyToothOptions>(MY_TOOTH_OPTIONS_KEY, emptyMyToothOptions())).plan[0]!.label.en).toBe('From the file');
  });

  it('merging library data (the Drive library file) keeps the newer one too, and writes nothing for an equal copy', async () => {
    await kvSet(MY_TOOTH_OPTIONS_KEY, mineAt('Device', T + 50));
    const base = { learned: [], pairs: [], corrections: [], templates: [] };
    expect(await mergeLibraryData({ ...base, kv: [{ key: MY_TOOTH_OPTIONS_KEY, value: mineAt('Older', T) }] })).toBe(0);
    expect(await mergeLibraryData({ ...base, kv: [{ key: MY_TOOTH_OPTIONS_KEY, value: mineAt('Device', T + 50) }] })).toBe(0);
    expect(await mergeLibraryData({ ...base, kv: [{ key: MY_TOOTH_OPTIONS_KEY, value: mineAt('Newer', T + 5000) }] })).toBe(1);
    expect((await kvGet<MyToothOptions>(MY_TOOTH_OPTIONS_KEY, emptyMyToothOptions())).plan[0]!.label.en).toBe('Newer');
  });
});

describe('mergeKv', () => {
  it('still adds a missing setting and leaves an existing one alone, for every other key', () => {
    expect(mergeKv(undefined, { key: 'settings', value: 1 })).toEqual({ key: 'settings', value: 1 });
    expect(mergeKv({ key: 'settings', value: 1 }, { key: 'settings', value: 2 })).toBeNull();
  });

  it('takes an incoming copy only when it is readable and newer, and cleans it', () => {
    const mine = mineAt('Mine', T);
    expect(mergeKv({ key: MY_TOOTH_OPTIONS_KEY, value: mine }, { key: MY_TOOTH_OPTIONS_KEY, value: 'garbage' })).toBeNull();
    expect(mergeKv({ key: MY_TOOTH_OPTIONS_KEY, value: mine }, { key: MY_TOOTH_OPTIONS_KEY, value: { ...emptyMyToothOptions(), updatedAt: 0 } })).toBeNull(); // never saved
    expect(mergeKv({ key: MY_TOOTH_OPTIONS_KEY, value: mine }, { key: MY_TOOTH_OPTIONS_KEY, value: { ...mine, junk: 1 } })).toBeNull(); // same time: the device keeps its own
    const newer = mergeKv({ key: MY_TOOTH_OPTIONS_KEY, value: mine }, { key: MY_TOOTH_OPTIONS_KEY, value: { ...mine, updatedAt: T + 99, junk: 1 } });
    expect(newer!.value).toMatchObject({ updatedAt: T + 99 });
    expect(newer!.value).not.toHaveProperty('junk');
    // an unreadable copy on the device is replaced by any readable one
    expect(mergeKv({ key: MY_TOOTH_OPTIONS_KEY, value: 'broken' }, { key: MY_TOOTH_OPTIONS_KEY, value: mine })).toEqual({ key: MY_TOOTH_OPTIONS_KEY, value: mine });
  });
});
