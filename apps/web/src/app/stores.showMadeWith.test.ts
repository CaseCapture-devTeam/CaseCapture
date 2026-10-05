import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { DEFAULT_SETTINGS, useSettings } from './stores';

/** "Made with CaseCapture" in exported files: on unless the dentist (on a paid plan) switched it off. */

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `settings-made-with-${++n}`;
  await openUserDb(userId);
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: false });
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the showMadeWith setting', () => {
  it('is on by default', () => {
    expect(DEFAULT_SETTINGS.showMadeWith).toBe(true);
  });

  it('is on for a dentist whose saved settings come from an older app (no such field)', async () => {
    await kvSet('settings', { doctor: 'Dr Sara', clinic: 'Smile' });
    await useSettings.getState().load();
    expect(useSettings.getState().showMadeWith).toBe(true);
    expect(useSettings.getState().doctor).toBe('Dr Sara');
  });

  it('keeps a stored switch-off, and reads a damaged value as on', async () => {
    await kvSet('settings', { showMadeWith: false });
    await useSettings.getState().load();
    expect(useSettings.getState().showMadeWith).toBe(false);
    await kvSet('settings', { showMadeWith: 'nope' });
    await useSettings.getState().load();
    expect(useSettings.getState().showMadeWith).toBe(true);
  });
});
