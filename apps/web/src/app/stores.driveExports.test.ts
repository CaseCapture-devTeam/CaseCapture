import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, db, deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { DEFAULT_SETTINGS, useSettings } from './stores';

/**
 * "Save every export to Google Drive" is ON by default now. It used to be OFF by default, and a stored `false` cannot be told from
 * the old default, so settings saved before the change are switched on ONCE (a flag says it was done); a later switch-off is the
 * dentist's own choice and stays.
 */

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `settings-drive-exports-${++n}`;
  await openUserDb(userId);
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: false, driveSaveExports: false, driveExportsDefaultApplied: false });
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const stored = async () => (await db.kv.get('settings'))?.value as Record<string, unknown> | undefined;
const settle = () => new Promise((r) => setTimeout(r, 20));

describe('the "save exports to Drive" default', () => {
  it('is on for a new dentist (nothing stored yet), and the flag is written so a later choice is kept', async () => {
    await useSettings.getState().load();
    expect(useSettings.getState().driveSaveExports).toBe(true);
    await settle();
    expect(await stored()).toMatchObject({ driveSaveExports: true, driveExportsDefaultApplied: true });
  });

  it('turns an OLD stored "off" (the old default) on, once, and keeps the rest of the settings as they were', async () => {
    await kvSet('settings', { doctor: 'Dr Sara', clinic: 'Smile', driveSaveExports: false, defaultFormats: ['pdf'] });
    await useSettings.getState().load();
    const s = useSettings.getState();
    expect(s).toMatchObject({ driveSaveExports: true, doctor: 'Dr Sara', clinic: 'Smile', defaultFormats: ['pdf'], driveExportsDefaultApplied: true });
    await settle();
    expect(await stored()).toMatchObject({ doctor: 'Dr Sara', driveSaveExports: true, driveExportsDefaultApplied: true, defaultFormats: ['pdf'] });
  });

  it('an old stored "on" stays on', async () => {
    await kvSet('settings', { driveSaveExports: true });
    await useSettings.getState().load();
    expect(useSettings.getState().driveSaveExports).toBe(true);
  });

  it('a switch-off AFTER the change is respected on every later start (the migration never runs twice)', async () => {
    await useSettings.getState().load();
    useSettings.getState().patch({ driveSaveExports: false });
    await settle();
    expect(await stored()).toMatchObject({ driveSaveExports: false, driveExportsDefaultApplied: true });
    for (let i = 0; i < 3; i++) {
      useSettings.setState({ ...DEFAULT_SETTINGS, loaded: false });
      await useSettings.getState().load();
      expect(useSettings.getState().driveSaveExports).toBe(false);
    }
  });

  it('the flag is part of the settings that are saved (patch keeps it)', async () => {
    await useSettings.getState().load();
    useSettings.getState().patch({ clinic: 'New Clinic' });
    await settle();
    expect(await stored()).toMatchObject({ clinic: 'New Clinic', driveExportsDefaultApplied: true, driveSaveExports: true });
  });
});

describe('which export kinds the automatic save sends (driveExportFormats)', () => {
  const ALL = ['pptx', 'pdf', 'html'];
  beforeEach(() => {
    useSettings.setState({ ...DEFAULT_SETTINGS, loaded: false });
  });

  it('is all three by default', () => {
    expect(DEFAULT_SETTINGS.driveExportFormats).toEqual(ALL);
    expect(useSettings.getState().driveExportFormats).toEqual(ALL);
  });

  it('settings stored before the choice existed (no such key) load as all three, and nothing else changes', async () => {
    await kvSet('settings', { doctor: 'Dr Sara', driveSaveExports: true, driveExportsDefaultApplied: true, defaultFormats: ['pdf'] });
    await useSettings.getState().load();
    expect(useSettings.getState()).toMatchObject({ driveExportFormats: ALL, doctor: 'Dr Sara', defaultFormats: ['pdf'], driveSaveExports: true });
  });

  it('a stored choice is kept; a damaged one loads as all three', async () => {
    await kvSet('settings', { driveSaveExports: true, driveExportsDefaultApplied: true, driveExportFormats: ['html', 'pptx'] });
    await useSettings.getState().load();
    expect(useSettings.getState().driveExportFormats).toEqual(['pptx', 'html']);
    await kvSet('settings', { driveSaveExports: true, driveExportsDefaultApplied: true, driveExportFormats: [] });
    await useSettings.getState().load();
    expect(useSettings.getState().driveExportFormats).toEqual(ALL);
    await kvSet('settings', { driveSaveExports: true, driveExportsDefaultApplied: true, driveExportFormats: 'pdf' });
    await useSettings.getState().load();
    expect(useSettings.getState().driveExportFormats).toEqual(ALL);
  });

  it('a change is saved on the device and survives a reload', async () => {
    await useSettings.getState().load();
    useSettings.getState().patch({ driveExportFormats: ['pdf'] });
    await new Promise((r) => setTimeout(r, 30));
    useSettings.setState({ ...DEFAULT_SETTINGS, loaded: false });
    await useSettings.getState().load();
    expect(useSettings.getState().driveExportFormats).toEqual(['pdf']);
  });
});
