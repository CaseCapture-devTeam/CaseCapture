import { describe, expect, it } from 'vitest';
import { PATIENT_REMINDERS_DEFAULT, type PrefsChange } from '@casecapture/shared';
import {
  HANDLED_PREF_KEYS,
  PREF_DEFAULTS,
  UNWIRED_PREF_KEYS,
  adoptChangesSomething,
  changesToPush,
  cleanPref,
  dirtyTimes,
  emptyMeta,
  markDirty,
  markLogoDirty,
  planLogo,
  planPull,
  settle,
  type LocalPrefs,
  type MirrorMeta,
  type ServerPrefs,
} from './merge';

const NOW = 1_000_000_000;
const freshDevice: LocalPrefs = { ...PREF_DEFAULTS };
const server = (rows: Record<string, { value: unknown; at: number }>): ServerPrefs => rows as ServerPrefs;

describe('planPull: a fresh device', () => {
  it('never uploads defaults over the account: nothing is pushed, the account\'s values are adopted', () => {
    const plan = planPull(freshDevice, emptyMeta(), server({ doctor: { value: 'Dr Mona', at: 500 }, clinic: { value: 'Smile', at: 600 }, onboarded: { value: true, at: 700 } }), NOW);
    expect(plan.push).toEqual([]);
    expect(plan.adopt).toEqual({ doctor: 'Dr Mona', clinic: 'Smile', onboarded: true });
    expect(plan.meta.keys.doctor).toEqual({ at: 500 });
  });

  it('with an EMPTY account, defaults are not seeded either', () => {
    const plan = planPull(freshDevice, emptyMeta(), server({}), NOW);
    expect(plan.push).toEqual([]);
    expect(plan.adopt).toEqual({});
  });

  it('a key with the same value on both sides is only noted, not adopted', () => {
    const plan = planPull({ ...freshDevice, doctor: 'Dr Mona' }, emptyMeta(), server({ doctor: { value: 'Dr Mona', at: 500 } }), NOW);
    expect(plan.adopt).toEqual({});
    expect(plan.meta.keys.doctor).toEqual({ at: 500 });
  });
});

describe('planPull: seeding', () => {
  it('seeds the account with a value the dentist actually chose here (not the default)', () => {
    const local: LocalPrefs = { ...freshDevice, doctor: 'Dr Old', defaultFormats: ['pdf', 'pptx'], driveSyncMode: 'faster' };
    const plan = planPull(local, emptyMeta(), server({}), NOW);
    expect(plan.push).toEqual(['doctor', 'defaultFormats', 'driveSyncMode']);
    expect(plan.meta.keys.doctor?.dirtySince).toBe(NOW);
    expect(plan.adopt).toEqual({});
  });

  it('a language or tooth numbering that exists locally is seeded (they have no default), one that is missing is not', () => {
    const withBoth = planPull({ ...freshDevice, lang: 'ar', toothNumbering: 'FDI' }, emptyMeta(), server({}), NOW);
    expect(withBoth.push).toEqual(['lang', 'toothNumbering']);
    const without = planPull(freshDevice, emptyMeta(), server({}), NOW);
    expect(without.push).toEqual([]);
  });

  it('a language chosen on the login screen competes by time: it is pushed with its own age instead of losing', () => {
    const plan = planPull({ ...freshDevice, lang: 'ar' }, emptyMeta(), server({ lang: { value: 'en', at: 5 } }), NOW, { lang: NOW - 60_000 });
    expect(plan.push).toEqual(['lang']);
    expect(plan.adopt).toEqual({});
    expect(plan.meta.keys.lang?.dirtySince).toBe(NOW - 60_000);
    const [change] = changesToPush(plan.meta, { ...freshDevice, lang: 'ar' }, NOW);
    expect(change).toEqual({ key: 'lang', value: 'ar', agoMs: 60_000 });
  });

  it('a language WITHOUT a choice time loses to the account (it only came from the browser)', () => {
    const plan = planPull({ ...freshDevice }, emptyMeta(), server({ lang: { value: 'ar', at: 5 } }), NOW);
    expect(plan.adopt).toEqual({ lang: 'ar' });
  });
});

describe('planPull: a device that already agreed once', () => {
  const agreed: MirrorMeta = { keys: { doctor: { at: 100 }, clinic: { at: 100 } }, logoSha: null };

  it('adopts a clean key whose server time is newer, ignores an older or equal one', () => {
    const plan = planPull({ ...freshDevice, doctor: 'Dr A', clinic: 'C' }, agreed, server({ doctor: { value: 'Dr B', at: 200 }, clinic: { value: 'Other', at: 100 } }), NOW);
    expect(plan.adopt).toEqual({ doctor: 'Dr B' });
    expect(plan.meta.keys.doctor).toEqual({ at: 200 });
    expect(plan.meta.keys.clinic).toEqual({ at: 100 });
  });

  it('a dirty key is pushed, never adopted, even when the server row is newer (the server decides when it receives it)', () => {
    const dirty = markDirty(agreed, 'doctor', NOW - 5000);
    const plan = planPull({ ...freshDevice, doctor: 'Dr local' }, dirty, server({ doctor: { value: 'Dr B', at: 999 } }), NOW);
    expect(plan.adopt).toEqual({});
    expect(plan.push).toEqual(['doctor']);
    expect(plan.meta.keys.doctor?.dirtySince).toBe(NOW - 5000);
  });
});

describe('changesToPush', () => {
  it('sends every dirty key with its age, cleaned (trimmed, cut to length)', () => {
    let meta = emptyMeta();
    meta = markDirty(meta, 'doctor', NOW - 1500);
    meta = markDirty(meta, 'clinic', NOW - 10);
    const local: LocalPrefs = { ...freshDevice, doctor: '  Dr Mona  ', clinic: 'x'.repeat(200) };
    const changes = changesToPush(meta, local, NOW);
    expect(changes).toEqual([
      { key: 'doctor', value: 'Dr Mona', agoMs: 1500 },
      { key: 'clinic', value: 'x'.repeat(120), agoMs: 10 },
    ]);
  });

  it('skips a key that cannot be valid and a key with no local value', () => {
    let meta = markDirty(emptyMeta(), 'defaultSpecialty', NOW);
    meta = markDirty(meta, 'toothNumbering', NOW);
    const changes = changesToPush(meta, { ...freshDevice, defaultSpecialty: 'Not An Id!' }, NOW);
    expect(changes).toEqual([]);
  });

  it('never claims a negative age, and caps the age at 30 days', () => {
    let meta = markDirty(emptyMeta(), 'onboarded', NOW + 5000);
    meta = markDirty(meta, 'driveSaveExports', NOW - 90 * 24 * 3600 * 1000);
    const changes = changesToPush(meta, { ...freshDevice, onboarded: true, driveSaveExports: false }, NOW);
    expect(changes.map((c) => c.agoMs)).toEqual([0, 30 * 24 * 3600 * 1000]);
  });

  it('cleanPref cuts and trims text and keeps 6 recent specialties', () => {
    expect(cleanPref('doctor', ' ' + 'a'.repeat(100))).toBe('a'.repeat(80));
    expect(cleanPref('recentSpecialties', ['orthodontics', 'endodontics', 'perio', 'resto', 'pedo', 'implant', 'tmd'])).toHaveLength(6);
    expect(cleanPref('defaultFormats', ['pdf', 'pdf'])).toEqual(['pdf']);
    expect(cleanPref('lang', 'fr')).toBeUndefined();
  });
});

describe('settle: the server answered a push', () => {
  const sent = (): PrefsChange[] => [
    { key: 'doctor', value: 'Dr Mona', agoMs: 0 },
    { key: 'clinic', value: 'Smile', agoMs: 0 },
  ];

  it('a win clears the dirty mark and records the server time', () => {
    let meta = markDirty(emptyMeta(), 'doctor', NOW);
    meta = markDirty(meta, 'clinic', NOW);
    const times = dirtyTimes(meta, sent());
    const result = settle(meta, sent(), times, server({ doctor: { value: 'Dr Mona', at: 900 }, clinic: { value: 'Smile', at: 900 } }));
    expect(result.adopt).toEqual({});
    expect(result.meta.keys.doctor).toEqual({ at: 900 });
    expect(result.meta.keys.clinic).toEqual({ at: 900 });
  });

  it('a loss (another device was newer) adopts the winner', () => {
    const meta = markDirty(emptyMeta(), 'doctor', NOW);
    const times = dirtyTimes(meta, sent().slice(0, 1));
    const result = settle(meta, sent().slice(0, 1), times, server({ doctor: { value: 'Dr Newer', at: 999 } }));
    expect(result.adopt).toEqual({ doctor: 'Dr Newer' });
    expect(result.meta.keys.doctor).toEqual({ at: 999 });
  });

  it('a key the dentist changed again while the push was in flight stays dirty and is not adopted over', () => {
    const before = markDirty(emptyMeta(), 'doctor', NOW);
    const times = dirtyTimes(before, sent().slice(0, 1));
    const edited = markDirty(before, 'doctor', NOW + 700);
    const result = settle(edited, sent().slice(0, 1), times, server({ doctor: { value: 'Dr Mona', at: 900 } }));
    expect(result.adopt).toEqual({});
    expect(result.meta.keys.doctor).toEqual({ at: 900, dirtySince: NOW + 700 });
  });

  it('a key the server did not answer stays dirty', () => {
    const meta = markDirty(emptyMeta(), 'doctor', NOW);
    const result = settle(meta, sent().slice(0, 1), dirtyTimes(meta, sent()), server({}));
    expect(result.meta.keys.doctor?.dirtySince).toBe(NOW);
  });
});

describe('adoptChangesSomething (when the old settings are copied to mirror.before)', () => {
  it('is false for a fresh device (only defaults would be replaced) and true when a chosen value is replaced', () => {
    expect(adoptChangesSomething(freshDevice, { doctor: 'Dr X' })).toBe(false);
    expect(adoptChangesSomething({ ...freshDevice, doctor: 'Dr Old' }, { doctor: 'Dr X' })).toBe(true);
    expect(adoptChangesSomething({ ...freshDevice, doctor: 'Dr X' }, { doctor: 'Dr X' })).toBe(false);
  });
});

describe('planLogo', () => {
  const sha = 'a'.repeat(64);
  const srv = { sha256: sha, size: 10, at: 1 };
  it('takes the account\'s logo on a device that never heard of one (the account wins), even if it holds a different one', () => {
    expect(planLogo(false, emptyMeta(), srv)).toBe('download');
    expect(planLogo(true, emptyMeta(), srv)).toBe('download');
  });
  it('does nothing when the fingerprints match', () => {
    expect(planLogo(true, { keys: {}, logoSha: sha }, srv)).toBe('none');
  });
  it('takes a newer logo from another device', () => {
    expect(planLogo(true, { keys: {}, logoSha: 'b'.repeat(64) }, srv)).toBe('download');
  });
  it('seeds the account with a logo it lacks, but never when the dentist has none', () => {
    expect(planLogo(true, emptyMeta(), null)).toBe('upload');
    expect(planLogo(false, emptyMeta(), null)).toBe('none');
  });
  it('a logo removed elsewhere is removed here; one that was never known is kept', () => {
    expect(planLogo(true, { keys: {}, logoSha: sha }, null)).toBe('clear-local');
    expect(planLogo(false, { keys: {}, logoSha: sha }, null)).toBe('forget');
  });
  it('a change made here goes first: upload, or the removal', () => {
    const dirty = markLogoDirty(emptyMeta(), 5);
    expect(planLogo(true, dirty, srv)).toBe('upload');
    expect(planLogo(false, dirty, srv)).toBe('delete-remote');
  });
});

describe('driveExportFormats (which export kinds are saved to Google Drive)', () => {
  const ALL = ['pptx', 'pdf', 'html'];

  it('a fresh device holds all three, and "all three" is never uploaded as if it were a choice', () => {
    expect(freshDevice.driveExportFormats).toEqual(ALL);
    expect(planPull(freshDevice, emptyMeta(), server({}), NOW).push).toEqual([]);
  });

  it('the account\'s choice is adopted by a fresh device, without sending anything back', () => {
    const plan = planPull(freshDevice, emptyMeta(), server({ driveExportFormats: { value: ['pdf'], at: 500 } }), NOW);
    expect(plan.adopt).toEqual({ driveExportFormats: ['pdf'] });
    expect(plan.push).toEqual([]);
  });

  it('a choice made here is seeded into an account that lacks it', () => {
    const plan = planPull({ ...freshDevice, driveExportFormats: ['pdf', 'html'] }, emptyMeta(), server({}), NOW);
    expect(plan.push).toEqual(['driveExportFormats']);
  });

  it('a device that never had the key (settings from an older app) holds the default and so does not wipe the account\'s choice', () => {
    // An older settings object has no such field; the store fills in the default, which the account's value then replaces.
    const plan = planPull({ ...freshDevice }, emptyMeta(), server({ driveExportFormats: { value: ['html'], at: 900 } }), NOW);
    expect(plan.push).toEqual([]);
    expect(plan.adopt.driveExportFormats).toEqual(['html']);
  });

  it('what is sent is cleaned: once each, in the app order, and never empty', () => {
    const meta = markDirty(emptyMeta(), 'driveExportFormats', NOW);
    expect(changesToPush(meta, { ...freshDevice, driveExportFormats: ['html', 'pptx', 'html'] }, NOW)).toEqual([{ key: 'driveExportFormats', value: ['pptx', 'html'], agoMs: 0 }]);
    expect(changesToPush(meta, { ...freshDevice, driveExportFormats: [] }, NOW)).toEqual([]);
    expect(cleanPref('driveExportFormats', ['pdf', 'pptx'])).toEqual(['pptx', 'pdf']);
    expect(cleanPref('driveExportFormats', ['docx'])).toBeUndefined();
  });

  it('adopting the account\'s choice replaces a choice made here only when it differs, and then a copy is kept', () => {
    expect(adoptChangesSomething({ ...freshDevice, driveExportFormats: ['pdf'] }, { driveExportFormats: ['html'] })).toBe(true);
    expect(adoptChangesSomething(freshDevice, { driveExportFormats: ['html'] })).toBe(false);
  });
});

describe('notifySound (Sound for notifications)', () => {
  it('a fresh device holds true, and the default is never uploaded as if it were a choice', () => {
    expect(freshDevice.notifySound).toBe(true);
    expect(planPull(freshDevice, emptyMeta(), server({}), NOW).push).toEqual([]);
  });

  it('a choice made on the account is adopted by a fresh device; a choice made here is seeded; only true / false is accepted', () => {
    expect(planPull(freshDevice, emptyMeta(), server({ notifySound: { value: false, at: 500 } }), NOW)).toMatchObject({ adopt: { notifySound: false }, push: [] });
    expect(planPull({ ...freshDevice, notifySound: false }, emptyMeta(), server({}), NOW).push).toEqual(['notifySound']);
    expect(changesToPush(markDirty(emptyMeta(), 'notifySound', NOW), { ...freshDevice, notifySound: false }, NOW)).toEqual([{ key: 'notifySound', value: false, agoMs: 0 }]);
    expect(cleanPref('notifySound', 'false')).toBeUndefined();
    expect(cleanPref('notifySound', 1)).toBeUndefined();
  });
});

describe('teamEmails (E-mail me about shared cases)', () => {
  it('a fresh device holds true, and the default is never uploaded as if it were a choice', () => {
    expect(freshDevice.teamEmails).toBe(true);
    expect(planPull(freshDevice, emptyMeta(), server({}), NOW).push).toEqual([]);
  });

  it('a choice made on the account is adopted by a fresh device; a choice made here is seeded; only true / false is accepted', () => {
    expect(planPull(freshDevice, emptyMeta(), server({ teamEmails: { value: false, at: 500 } }), NOW)).toMatchObject({ adopt: { teamEmails: false }, push: [] });
    expect(planPull({ ...freshDevice, teamEmails: false }, emptyMeta(), server({}), NOW).push).toEqual(['teamEmails']);
    expect(changesToPush(markDirty(emptyMeta(), 'teamEmails', NOW), { ...freshDevice, teamEmails: false }, NOW)).toEqual([{ key: 'teamEmails', value: false, agoMs: 0 }]);
    expect(cleanPref('teamEmails', 'false')).toBeUndefined();
    expect(cleanPref('teamEmails', 0)).toBeUndefined();
  });
});

describe('showMadeWith (the "Made with CaseCapture" line in exported files)', () => {
  it('a fresh device holds true, and the default is never uploaded as if it were a choice', () => {
    expect(freshDevice.showMadeWith).toBe(true);
    expect(planPull(freshDevice, emptyMeta(), server({}), NOW).push).toEqual([]);
  });

  it('the account\'s choice is adopted by a fresh device, without sending anything back', () => {
    const plan = planPull(freshDevice, emptyMeta(), server({ showMadeWith: { value: false, at: 500 } }), NOW);
    expect(plan.adopt).toEqual({ showMadeWith: false });
    expect(plan.push).toEqual([]);
  });

  it('a choice made here is seeded into an account that lacks it', () => {
    const plan = planPull({ ...freshDevice, showMadeWith: false }, emptyMeta(), server({}), NOW);
    expect(plan.push).toEqual(['showMadeWith']);
  });

  it('what is sent is a plain true / false, and anything else is refused', () => {
    const meta = markDirty(emptyMeta(), 'showMadeWith', NOW);
    expect(changesToPush(meta, { ...freshDevice, showMadeWith: false }, NOW)).toEqual([{ key: 'showMadeWith', value: false, agoMs: 0 }]);
    expect(cleanPref('showMadeWith', true)).toBe(true);
    expect(cleanPref('showMadeWith', 'false')).toBeUndefined();
    expect(cleanPref('showMadeWith', 0)).toBeUndefined();
  });

  it('adopting the account\'s choice replaces a different one made here only', () => {
    expect(adoptChangesSomething({ ...freshDevice, showMadeWith: false }, { showMadeWith: true })).toBe(true);
    expect(adoptChangesSomething(freshDevice, { showMadeWith: true })).toBe(false);
  });
});

describe('findable ("Colleagues can find me by name") is retired', () => {
  it('is not one of the handled keys, and a fresh device holds no value for it', () => {
    expect(HANDLED_PREF_KEYS).not.toContain('findable');
    expect('findable' in freshDevice).toBe(false);
  });

  it('an answer that still carries it (an older server) is ignored: nothing is adopted, nothing is sent back', () => {
    const plan = planPull(freshDevice, emptyMeta(), server({ findable: { value: false, at: 500 } } as never), NOW);
    expect(plan.adopt).toEqual({});
    expect(plan.push).toEqual([]);
  });

  it('a saved value or an old dirty note for it is never pushed', () => {
    const meta = markDirty(emptyMeta(), 'findable' as never, NOW);
    expect(changesToPush(meta, { ...freshDevice, findable: false } as never, NOW)).toEqual([]);
    expect(planPull({ ...freshDevice, findable: false } as never, emptyMeta(), server({}), NOW).push).toEqual([]);
  });
});

describe('theme and profilePromptAt are handled like language and tooth numbering', () => {
  it('a fresh device adopts the account theme and profile-prompt time, and sends nothing', () => {
    const plan = planPull(freshDevice, emptyMeta(), server({ theme: { value: 'dark', at: 500 }, profilePromptAt: { value: 5, at: 600 }, doctor: { value: 'Dr Mona', at: 700 } }), NOW);
    expect(plan.adopt).toEqual({ theme: 'dark', profilePromptAt: 5, doctor: 'Dr Mona' });
    expect(plan.push).toEqual([]);
    expect(UNWIRED_PREF_KEYS).toEqual([]);
  });

  it('a theme the dentist chose here competes by its choice time (pushed with its age); one never chosen here is neither pushed nor kept', () => {
    const chosen = planPull({ ...freshDevice, theme: 'light' }, emptyMeta(), server({ theme: { value: 'dark', at: 5 } }), NOW, { theme: NOW - 30_000 });
    expect(chosen.push).toEqual(['theme']);
    expect(chosen.adopt).toEqual({});
    expect(changesToPush(chosen.meta, { ...freshDevice, theme: 'light' }, NOW)).toEqual([{ key: 'theme', value: 'light', agoMs: 30_000 }]);
    const never = planPull(freshDevice, emptyMeta(), server({}), NOW);
    expect(never.push).toEqual([]);
  });

  it('a value that exists here and that the account lacks is seeded; a marked change is pushed', () => {
    const local = { ...freshDevice, theme: 'dark', profilePromptAt: 5 } as LocalPrefs;
    expect(planPull(local, emptyMeta(), server({}), NOW).push).toEqual(['theme', 'profilePromptAt']);
    const meta = markDirty(markDirty(emptyMeta(), 'theme', NOW), 'profilePromptAt', NOW);
    expect(changesToPush(meta, local, NOW).map((c) => c.key)).toEqual(['theme', 'profilePromptAt']);
  });

  it('a value that does not fit its key is not pushed', () => {
    expect(cleanPref('theme', 'purple')).toBeUndefined();
    expect(cleanPref('profilePromptAt', -1)).toBeUndefined();
    expect(cleanPref('theme', 'system')).toBe('system');
  });
});

describe('teamTour (the quick tour of a shared case) is handled like profilePromptAt', () => {
  const seen = { colleague: '2026-10-08T10:00:00.000Z' };
  it('a fresh device adopts the account value and sends nothing; one that has it and the account lacks is seeded', () => {
    expect(planPull(freshDevice, emptyMeta(), server({ teamTour: { value: seen, at: 600 } }), NOW)).toMatchObject({ adopt: { teamTour: seen }, push: [] });
    const local = { ...freshDevice, teamTour: seen } as LocalPrefs;
    expect(planPull(local, emptyMeta(), server({}), NOW).push).toEqual(['teamTour']);
    expect(changesToPush(markDirty(emptyMeta(), 'teamTour', NOW), local, NOW)).toEqual([{ key: 'teamTour', value: seen, agoMs: 0 }]);
  });

  it('an equal value is only noted, and a value of the wrong shape is refused', () => {
    const local = { ...freshDevice, teamTour: seen } as LocalPrefs;
    expect(planPull(local, emptyMeta(), server({ teamTour: { value: { ...seen }, at: 9 } }), NOW).adopt).toEqual({});
    expect(cleanPref('teamTour', { lead: 'later' })).toBeUndefined();
    expect(cleanPref('teamTour', 'seen')).toBeUndefined();
    expect(cleanPref('teamTour', { lead: '2026-10-09T10:00:00.000Z', colleague: seen.colleague })).toEqual({ colleague: seen.colleague, lead: '2026-10-09T10:00:00.000Z' });
  });
});

describe('patientReminders (Settings -> Patient reminders)', () => {
  const chosen = { ...PATIENT_REMINDERS_DEFAULT, on: false, time: 'morning' as const };

  it('a fresh device holds the defaults and does not upload them as a choice', () => {
    expect(freshDevice.patientReminders).toEqual(PATIENT_REMINDERS_DEFAULT);
    expect(planPull(freshDevice, emptyMeta(), server({}), NOW).push).toEqual([]);
  });

  it('a choice on the account is adopted by a fresh device; a choice made here is seeded', () => {
    expect(planPull(freshDevice, emptyMeta(), server({ patientReminders: { value: chosen, at: 500 } }), NOW)).toMatchObject({ adopt: { patientReminders: chosen }, push: [] });
    expect(planPull({ ...freshDevice, patientReminders: chosen }, emptyMeta(), server({}), NOW).push).toEqual(['patientReminders']);
    expect(changesToPush(markDirty(emptyMeta(), 'patientReminders', NOW), { ...freshDevice, patientReminders: chosen }, NOW)).toEqual([{ key: 'patientReminders', value: chosen, agoMs: 0 }]);
  });

  it('trims the review link, and refuses an address that is not https or a value of the wrong shape', () => {
    const ok = cleanPref('patientReminders', { ...PATIENT_REMINDERS_DEFAULT, review: '  https://g.page/r/abc/review  ' });
    expect(ok?.review).toBe('https://g.page/r/abc/review');
    expect(cleanPref('patientReminders', { ...PATIENT_REMINDERS_DEFAULT, review: 'http://g.page/r/abc' })).toBeUndefined();
    expect(cleanPref('patientReminders', { ...PATIENT_REMINDERS_DEFAULT, review: 'javascript:alert(1)' })).toBeUndefined();
    expect(cleanPref('patientReminders', { ...PATIENT_REMINDERS_DEFAULT, time: 'night' })).toBeUndefined();
    expect(cleanPref('patientReminders', 'on')).toBeUndefined();
    expect(cleanPref('patientReminders', { ...PATIENT_REMINDERS_DEFAULT, rhythm: { ...PATIENT_REMINDERS_DEFAULT.rhythm, ortho: { every: 0, after: 5, on: true } } })).toBeUndefined();
  });
});
