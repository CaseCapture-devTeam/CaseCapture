import { describe, expect, it } from 'vitest';
import {
  PREF_CHANGE_AGE_MAX_MS,
  PREF_KEYS,
  RETIRED_PREF_KEYS,
  driveHintBodySchema,
  isPrefKey,
  isRetiredPrefKey,
  prefValueSchema,
  prefsAnswerSchema,
  prefsChangeSchema,
  putPrefsBodySchema,
  type PrefKey,
} from './prefs.js';
import { PATIENT_REMINDERS_DEFAULT } from './patientRetention.js';

/** [valid values, invalid values] of each preference. */
const CASES: Record<PrefKey, { good: unknown[]; bad: unknown[] }> = {
  doctor: { good: ['', 'Dr Sara', 'x'.repeat(80), '  trimmed  '], bad: ['x'.repeat(81), 5, null, ['a'], undefined] },
  clinic: { good: ['', 'Smile Clinic', 'x'.repeat(120)], bad: ['x'.repeat(121), 5, null, {}, undefined] },
  defaultSpecialty: { good: [null, 'ortho', 'endo', 'my_special-1'], bad: ['', 'Ortho', '1ortho', 'a', 'x'.repeat(42), 5, undefined] },
  defaultFormats: {
    good: [['pptx'], ['pdf', 'html'], ['pptx', 'pdf', 'html']],
    bad: [[], ['pptx', 'pptx'], ['docx'], ['pptx', 'pdf', 'html', 'pptx'], 'pptx', null, [null]],
  },
  recentSpecialties: { good: [[], ['ortho'], ['a1', 'b1', 'c1', 'd1', 'e1', 'f1']], bad: [['a1', 'b1', 'c1', 'd1', 'e1', 'f1', 'g1'], ['Ortho'], [''], 'ortho', null, [5]] },
  onboarded: { good: [true, false], bad: ['true', 1, null, undefined] },
  driveSaveExports: { good: [true, false], bad: ['false', 0, null, undefined] },
  driveExportFormats: {
    good: [['pptx'], ['pdf'], ['html'], ['pdf', 'html'], ['html', 'pptx', 'pdf']],
    bad: [[], ['pptx', 'pptx'], ['docx'], ['image'], ['pptx', 'pdf', 'html', 'pptx'], 'pptx', true, null, [null], undefined],
  },
  clinicWhatsApp: { good: ['', '+201001234567', '201001234567', '0100', '+9665512345678'], bad: ['+', '12 34', '++20100', 'abc', '+20100123456789012345', 5, null, undefined] },
  showMadeWith: { good: [true, false], bad: ['true', 'false', 0, 1, null, undefined] },
  teamEmails: { good: [true, false], bad: ['true', 'false', 0, 1, null, undefined] },
  notifySound: { good: [true, false], bad: ['true', 'false', 0, 1, null, undefined] },
  issueReports: { good: [true, false], bad: ['true', 'false', 0, 1, null, undefined] },
  sorterShare: { good: [true, false], bad: ['true', 'false', 0, 1, null, undefined] },
  driveSyncMode: { good: ['standard', 'faster'], bad: ['fast', 'Standard', '', true, null] },
  lang: { good: ['en', 'ar'], bad: ['fr', 'EN', '', null, 1] },
  toothNumbering: { good: ['FDI', 'Universal', 'Palmer'], bad: ['fdi', 'ISO', '', null, 11] },
  theme: { good: ['light', 'dark', 'system'], bad: ['Dark', 'auto', '', null, true, 1] },
  motionMode: { good: ['auto', 'full', 'gentle', 'off'], bad: ['Auto', 'reduced', 'none', '', null, true, 1] },
  profilePromptAt: { good: [0, 1_700_000_000_000], bad: [-1, 1.5, '0', null, true, undefined] },
  patientAgreementAt: { good: [1, 1_700_000_000_000], bad: [0, -1, 1.5, '1', null, true, undefined] },
  patientReminders: {
    good: [PATIENT_REMINDERS_DEFAULT, { ...PATIENT_REMINDERS_DEFAULT, on: false, review: 'https://g.page/r/abc/review', time: 'evening' }, { ...PATIENT_REMINDERS_DEFAULT, review: '' }],
    bad: [null, undefined, {}, true, 'x', { ...PATIENT_REMINDERS_DEFAULT, review: 'http://insecure.example/x' }, { ...PATIENT_REMINDERS_DEFAULT, review: 'javascript:alert(1)' }, { ...PATIENT_REMINDERS_DEFAULT, review: 'https://x.example/ a' }, { ...PATIENT_REMINDERS_DEFAULT, time: 'night' }, { ...PATIENT_REMINDERS_DEFAULT, extra: 1 }, { ...PATIENT_REMINDERS_DEFAULT, rhythm: { ...PATIENT_REMINDERS_DEFAULT.rhythm, ortho: { every: 0, after: 5, on: true } } }, { ...PATIENT_REMINDERS_DEFAULT, rhythm: { ortho: PATIENT_REMINDERS_DEFAULT.rhythm.ortho } }],
  },
  teamTour: {
    good: [{}, { colleague: '2026-10-08T10:00:00.000Z' }, { lead: '2026-10-08T10:00:00Z' }, { colleague: '2026-10-08T10:00:00.000Z', lead: '2026-10-09T10:00:00.000Z' }],
    bad: [null, undefined, true, 5, 'x', [], { colleague: 'yesterday' }, { colleague: 5 }, { colleague: '2026-10-08' }, { colleague: '2026-10-08T10:00:00+02:00' }, { viewer: '2026-10-08T10:00:00.000Z' }, { colleague: 'x'.repeat(41) }, { lead: null }],
  },
  seenStoryVersion: { good: [0, 6, 1000], bad: [-1, 1.5, 1001, '6', null, undefined, true] },
  seenTeamScenes: { good: [0, 6], bad: [-1, 2.5, 1001, '6', null, undefined] },
  watchedParts: { good: [[], [1], [1, 2, 3], Array.from({ length: 40 }, () => 1)], bad: [Array.from({ length: 41 }, () => 1), [10], [-1], [1.5], ['1'], 1, null, undefined] },
  checklistDismissed: { good: [true, false], bad: ['true', 1, null, undefined] },
  summarySeen: { good: [[], ['2026-09'], Array.from({ length: 24 }, (_, i) => `2026-${String((i % 12) + 1).padStart(2, '0')}`)], bad: [Array.from({ length: 25 }, () => '2026-09'), ['2026-9'], ['September'], ['2026-09-01'], [5], 'x', null, undefined] },
  pushCardDismissedAt: { good: [0, 1_700_000_000_000], bad: [-1, 1.5, 10_000_000_000_000, '0', true, null, undefined] },
  driveOffer: {
    good: [
      { dismissals: 0, lastDismissedAt: null, welcomeAt: null, mirrorAt: null },
      { dismissals: 3, lastDismissedAt: 1_700_000_000_000, welcomeAt: 1_700_000_000_000, mirrorAt: 1 },
    ],
    bad: [{}, { dismissals: 1 }, { dismissals: -1, lastDismissedAt: null, welcomeAt: null, mirrorAt: null }, { dismissals: 1, lastDismissedAt: 'x', welcomeAt: null, mirrorAt: null }, { dismissals: 1, lastDismissedAt: null, welcomeAt: null, mirrorAt: null, note: 'hi' }, null, 3, undefined],
  },
  driveProtectDismissedAt: { good: [0, 1_700_000_000_000], bad: [-1, 0.5, '1', null, undefined] },
  giftsSeen: {
    good: [{ ids: [], at: 0 }, { ids: ['n-1', 'abc_2', '3f2a1c9e-1111-2222-3333-444455556666'], at: 1_700_000_000_000 }, { ids: Array.from({ length: 60 }, (_, i) => `g${i}`), at: 5 }],
    bad: [{ ids: [], at: -1 }, { ids: ['has space'], at: 1 }, { ids: ['x'.repeat(65)], at: 1 }, { ids: Array.from({ length: 61 }, (_, i) => `g${i}`), at: 1 }, { ids: [] }, { at: 1 }, { ids: [], at: 1, extra: true }, null, undefined],
  },
  medalSeen: { good: [0, 25, 1_000_000], bad: [-1, 1.5, 1_000_001, '5', null, undefined] },
  shareMedalSeen: { good: [0, 1, 4, 10], bad: [-1, 1.5, 11, '2', null, undefined] },
  levelSeen: { good: ['bronze', 'silver', 'diamond', 'tier-2'], bad: ['', 'Silver', 'Dr Sara', '1st', 'x'.repeat(33), 5, null, undefined] },
  almostSeen: { good: ['', 'Gold', 'ذهبي', 'x'.repeat(80)], bad: ['x'.repeat(81), 5, null, undefined] },
  inviteNudgeDay: { good: ['2026-10-02'], bad: ['', '2026-10-2', '02/10/2026', '2026-10-02T10:00', 5, null, undefined] },
  exportInviteHiddenUntil: { good: [0, 1_800_000_000_000], bad: [-5, 1.1, '1', null, undefined] },
  guidesSeen: { good: [[], ['diagnose'], ['plan-2', 'photos'], Array.from({ length: 60 }, (_, i) => `g${i}`)], bad: [Array.from({ length: 61 }, (_, i) => `g${i}`), ['Has Caps'], ['1abc'], [''], ['x'.repeat(33)], [5], 'x', null, undefined] },
  fifthExportCardAt: { good: [0, 1_800_000_000_000], bad: [-5, 1.1, '1', null, undefined] },
  guestCardDismissed: { good: [true, false], bad: ['true', 0, null, undefined] },
  sampleCardDismissed: { good: [true, false], bad: ['true', 0, null, undefined] },
  portfolioMomentSeen: { good: [true, false], bad: ['yes', 1, null, undefined, []] },
  billingNotified: { good: [[], ['a1'], Array.from({ length: 60 }, (_, i) => `n${i}`)], bad: [Array.from({ length: 61 }, (_, i) => `n${i}`), ['a b'], [''], [5], 'x', null, undefined] },
  teamSeen: {
    good: [{}, { 'c1f0a8e0-1111-4222-8333-944455556666': 1_700_000_000_000 }, Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`case${i}`, i]))],
    bad: [Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`case${i}`, i])), { 'has space': 1 }, { a: -1 }, { a: 'x' }, { a: 1.5 }, [], null, undefined],
  },
};

describe('the preference allow-list', () => {
  it('lists exactly the keys below (the first group are the settings, the second the synced "seen / dismissed" memories)', () => {
    expect([...PREF_KEYS].sort()).toEqual(
      [
        'clinic', 'clinicWhatsApp', 'defaultFormats', 'defaultSpecialty', 'doctor', 'driveExportFormats', 'driveSaveExports', 'driveSyncMode', 'issueReports', 'lang', 'motionMode', 'notifySound', 'onboarded', 'patientAgreementAt', 'patientReminders', 'profilePromptAt', 'recentSpecialties', 'showMadeWith', 'sorterShare', 'teamEmails', 'teamTour', 'theme', 'toothNumbering',
        'seenStoryVersion', 'seenTeamScenes', 'watchedParts', 'guidesSeen', 'checklistDismissed', 'summarySeen', 'pushCardDismissedAt', 'driveOffer', 'driveProtectDismissedAt', 'giftsSeen', 'medalSeen', 'shareMedalSeen', 'levelSeen', 'almostSeen', 'inviteNudgeDay', 'exportInviteHiddenUntil', 'fifthExportCardAt', 'guestCardDismissed', 'sampleCardDismissed', 'portfolioMomentSeen', 'billingNotified', 'teamSeen',
      ].sort(),
    );
    expect(Object.keys(CASES).sort()).toEqual([...PREF_KEYS].sort());
    for (const key of PREF_KEYS) expect(isPrefKey(key)).toBe(true);
    for (const key of ['logoDataUrl', 'password', '__proto__', 'constructor', 'toString', '']) expect(isPrefKey(key), key).toBe(false);
    expect(() => prefValueSchema('logoDataUrl' as PrefKey)).toThrow();
  });

  for (const key of PREF_KEYS) {
    it(`${key}: accepts valid values and refuses invalid ones`, () => {
      const schema = prefValueSchema(key);
      for (const value of CASES[key].good) expect(schema.safeParse(value).success, JSON.stringify(value)).toBe(true);
      for (const value of CASES[key].bad) expect(schema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    });
  }

  it('free text is trimmed and can never exceed its cap (doctor 80, clinic 120), counted after trimming', () => {
    expect(prefValueSchema('doctor').parse('  Dr Sara  ')).toBe('Dr Sara');
    expect(prefValueSchema('doctor').safeParse(` ${'x'.repeat(80)} `).success).toBe(true);
    expect(prefValueSchema('doctor').safeParse('x'.repeat(81)).success).toBe(false);
    expect(prefValueSchema('clinic').safeParse('x'.repeat(120)).success).toBe(true);
    expect(prefValueSchema('clinic').safeParse('x'.repeat(121)).success).toBe(false);
    expect(prefValueSchema('clinic').safeParse('x'.repeat(100_000)).success).toBe(false);
  });
});

describe('PrefsChange / PutPrefsBody', () => {
  it('a change takes the value shape of its own key', () => {
    expect(prefsChangeSchema.safeParse({ key: 'lang', value: 'ar' }).success).toBe(true);
    expect(prefsChangeSchema.safeParse({ key: 'lang', value: 'ar', agoMs: 1500 }).success).toBe(true);
    expect(prefsChangeSchema.safeParse({ key: 'defaultFormats', value: ['pdf'] }).success).toBe(true);
    expect(prefsChangeSchema.safeParse({ key: 'driveExportFormats', value: ['pdf', 'html'] }).success).toBe(true);
    expect(prefsChangeSchema.safeParse({ key: 'driveExportFormats', value: [] }).success).toBe(false);
    expect(prefsChangeSchema.safeParse({ key: 'driveExportFormats', value: ['pdf', 'pdf'] }).success).toBe(false);
    expect(prefsChangeSchema.safeParse({ key: 'lang', value: 'klingon' }).success).toBe(false);
    expect(prefsChangeSchema.safeParse({ key: 'onboarded', value: 'yes' }).success).toBe(false);
    expect(prefsChangeSchema.safeParse({ key: 'doctor', value: 'x'.repeat(81) }).success).toBe(false);
  });

  it('an unknown key, a missing value and extra fields fail', () => {
    expect(prefsChangeSchema.safeParse({ key: 'logoDataUrl', value: 'data:image/png;base64,AAAA' }).success).toBe(false);
    expect(prefsChangeSchema.safeParse({ key: 'role', value: 'owner' }).success).toBe(false);
    expect(prefsChangeSchema.safeParse({ key: '__proto__', value: 1 }).success).toBe(false);
    expect(prefsChangeSchema.safeParse({ key: 'lang' }).success).toBe(false);
    expect(prefsChangeSchema.safeParse({ value: 'en' }).success).toBe(false);
    expect(prefsChangeSchema.safeParse({ key: 'lang', value: 'en', extra: 1 }).success).toBe(false);
  });

  it('agoMs is a whole number from 0 to 30 days', () => {
    const at = (agoMs: unknown) => prefsChangeSchema.safeParse({ key: 'lang', value: 'en', agoMs }).success;
    expect(at(0)).toBe(true);
    expect(at(PREF_CHANGE_AGE_MAX_MS)).toBe(true);
    expect(PREF_CHANGE_AGE_MAX_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(at(PREF_CHANGE_AGE_MAX_MS + 1)).toBe(false);
    expect(at(-1)).toBe(false);
    expect(at(1.5)).toBe(false);
    expect(at('5')).toBe(false);
  });

  it('a retired key ("findable") is not on the list any more, and is dropped quietly, never refused', () => {
    expect([...RETIRED_PREF_KEYS]).toEqual(['findable']);
    expect(isRetiredPrefKey('findable')).toBe(true);
    expect(isRetiredPrefKey('lang')).toBe(false);
    expect(isRetiredPrefKey(undefined)).toBe(false);
    expect(isPrefKey('findable')).toBe(false);
    for (const key of RETIRED_PREF_KEYS) expect(PREF_KEYS).not.toContain(key);
    // The change itself is no change any more...
    expect(prefsChangeSchema.safeParse({ key: 'findable', value: false }).success).toBe(false);
    // ...but a whole PUT that carries one keeps its other changes and loses only that one.
    const lang = { key: 'lang', value: 'ar', agoMs: 10 };
    const old = putPrefsBodySchema.safeParse({ changes: [{ key: 'findable', value: false, agoMs: 5 }, lang] });
    expect(old.success && old.data.changes).toEqual([lang]);
    // Only a retired change: nothing is left to store, and the call is still valid (the answer is the account's current preferences).
    const only = putPrefsBodySchema.safeParse({ changes: [{ key: 'findable', value: true }] });
    expect(only.success && only.data.changes).toEqual([]);
    // Whatever the old app put in the retired change does not matter...
    expect(putPrefsBodySchema.safeParse({ changes: [{ key: 'findable', value: 'whatever', agoMs: -1 }, lang] }).success).toBe(true);
    // ...but nothing else slips through: other bad changes, extra body keys and the size limits still apply.
    expect(putPrefsBodySchema.safeParse({ changes: [{ key: 'findable', value: false }, { key: 'nope', value: 1 }] }).success).toBe(false);
    expect(putPrefsBodySchema.safeParse({ changes: [{ key: 'findable', value: false }, { key: 'lang', value: 'klingon' }] }).success).toBe(false);
    expect(putPrefsBodySchema.safeParse({ changes: [{ key: 'findable', value: false }], extra: 1 }).success).toBe(false);
    expect(putPrefsBodySchema.safeParse({ changes: Array.from({ length: 21 }, () => ({ key: 'findable', value: false })) }).success).toBe(false);
    expect(putPrefsBodySchema.safeParse({ changes: [] }).success).toBe(false);
  });

  it('a PUT carries 1 to 20 changes', () => {
    const change = { key: 'lang', value: 'en' };
    expect(putPrefsBodySchema.safeParse({ changes: [change] }).success).toBe(true);
    expect(putPrefsBodySchema.safeParse({ changes: Array.from({ length: 20 }, () => change) }).success).toBe(true);
    expect(putPrefsBodySchema.safeParse({ changes: [] }).success).toBe(false);
    expect(putPrefsBodySchema.safeParse({ changes: Array.from({ length: 21 }, () => change) }).success).toBe(false);
    expect(putPrefsBodySchema.safeParse({}).success).toBe(false);
    expect(putPrefsBodySchema.safeParse({ changes: [change], extra: 1 }).success).toBe(false);
    expect(putPrefsBodySchema.safeParse({ changes: [change, { key: 'nope', value: 1 }] }).success).toBe(false);
  });
});

describe('PrefsAnswer', () => {
  const sha = 'a'.repeat(64);
  it('holds only the keys the server has, an optional logo fingerprint and the server time', () => {
    expect(prefsAnswerSchema.safeParse({ prefs: {}, logo: null, serverTime: 1_790_000_000_000 }).success).toBe(true);
    expect(
      prefsAnswerSchema.safeParse({ prefs: { lang: { value: 'ar', at: 5 }, defaultSpecialty: { value: null, at: 6 } }, logo: { sha256: sha, size: 1200, at: 7 }, serverTime: 8 }).success,
    ).toBe(true);
  });

  it('carries showMadeWith like any other key', () => {
    expect(prefsAnswerSchema.safeParse({ prefs: { showMadeWith: { value: false, at: 5 } }, logo: null, serverTime: 1 }).success).toBe(true);
    expect(prefsAnswerSchema.safeParse({ prefs: { showMadeWith: { value: 'no', at: 5 } }, logo: null, serverTime: 1 }).success).toBe(false);
    expect(prefsChangeSchema.safeParse({ key: 'showMadeWith', value: false }).success).toBe(true);
    expect(prefsChangeSchema.safeParse({ key: 'showMadeWith', value: 'false' }).success).toBe(false);
  });

  it('carries driveExportFormats like any other key', () => {
    expect(prefsAnswerSchema.safeParse({ prefs: { driveExportFormats: { value: ['pdf'], at: 5 } }, logo: null, serverTime: 1 }).success).toBe(true);
    expect(prefsAnswerSchema.safeParse({ prefs: { driveExportFormats: { value: ['docx'], at: 5 } }, logo: null, serverTime: 1 }).success).toBe(false);
  });

  it('ignores a key this version does not know (a newer app on another device saved it), keeping the ones it does', () => {
    const parsed = prefsAnswerSchema.safeParse({ prefs: { addedLater: { value: ['x'], at: 1 }, lang: { value: 'ar', at: 5 } }, logo: null, serverTime: 1 });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.prefs).toEqual({ lang: { value: 'ar', at: 5 } });
  });

  it('ignores a retired key ("findable") an older server may still answer', () => {
    const parsed = prefsAnswerSchema.safeParse({ prefs: { findable: { value: false, at: 1 }, lang: { value: 'ar', at: 5 } }, logo: null, serverTime: 1 });
    expect(parsed.success && parsed.data.prefs).toEqual({ lang: { value: 'ar', at: 5 } });
  });

  it('carries the library fingerprint like the logo, and reads a server that does not send it as "none"', () => {
    const withLibrary = prefsAnswerSchema.safeParse({ prefs: {}, logo: null, library: { sha256: sha, size: 900, at: 3 }, serverTime: 1 });
    expect(withLibrary.success && withLibrary.data.library).toEqual({ sha256: sha, size: 900, at: 3 });
    const without = prefsAnswerSchema.safeParse({ prefs: {}, logo: null, serverTime: 1 });
    expect(without.success && without.data.library).toBeNull();
    expect(prefsAnswerSchema.safeParse({ prefs: {}, logo: null, library: { sha256: 'nothex', size: 1, at: 1 }, serverTime: 1 }).success).toBe(false);
  });

  it('carries theme and profilePromptAt like any other key', () => {
    expect(prefsAnswerSchema.safeParse({ prefs: { theme: { value: 'dark', at: 5 }, profilePromptAt: { value: 1_790_000_000_000, at: 6 } }, logo: null, serverTime: 1 }).success).toBe(true);
    expect(prefsAnswerSchema.safeParse({ prefs: { theme: { value: 'blue', at: 5 } }, logo: null, serverTime: 1 }).success).toBe(false);
    expect(prefsChangeSchema.safeParse({ key: 'profilePromptAt', value: 5 }).success).toBe(true);
    expect(prefsChangeSchema.safeParse({ key: 'profilePromptAt', value: -5 }).success).toBe(false);
  });

  it('carries teamTour like any other key, and the answer refuses a teamTour of the wrong shape', () => {
    const value = { colleague: '2026-10-08T10:00:00.000Z' };
    expect(prefsAnswerSchema.safeParse({ prefs: { teamTour: { value, at: 6 } }, logo: null, serverTime: 1 }).success).toBe(true);
    expect(prefsAnswerSchema.safeParse({ prefs: { teamTour: { value: { colleague: 'soon' }, at: 6 } }, logo: null, serverTime: 1 }).success).toBe(false);
    expect(prefsChangeSchema.safeParse({ key: 'teamTour', value }).success).toBe(true);
    expect(prefsChangeSchema.safeParse({ key: 'teamTour', value: { colleague: 5 } }).success).toBe(false);
    expect(prefsChangeSchema.safeParse({ key: 'teamTour', value: { other: value.colleague } }).success).toBe(false);
  });

  it('refuses wrong value shapes and a malformed logo fingerprint', () => {
    expect(prefsAnswerSchema.safeParse({ prefs: { lang: { value: 'xx', at: 1 } }, logo: null, serverTime: 1 }).success).toBe(false);
    expect(prefsAnswerSchema.safeParse({ prefs: {}, logo: { sha256: 'nothex', size: 1, at: 1 }, serverTime: 1 }).success).toBe(false);
    expect(prefsAnswerSchema.safeParse({ prefs: {}, logo: { sha256: sha, size: 0, at: 1 }, serverTime: 1 }).success).toBe(false);
    expect(prefsAnswerSchema.safeParse({ prefs: {}, serverTime: 1 }).success).toBe(false);
  });
});

describe('DriveHintBody', () => {
  it('takes an email of at most 254 characters, or null to clear it', () => {
    expect(driveHintBodySchema.safeParse({ email: 'dr@example.com' }).success).toBe(true);
    expect(driveHintBodySchema.safeParse({ email: null }).success).toBe(true);
    expect(driveHintBodySchema.safeParse({ email: `${'a'.repeat(242)}@example.com` }).success).toBe(true);
    expect(driveHintBodySchema.safeParse({ email: `${'a'.repeat(243)}@example.com` }).success).toBe(false);
    expect(driveHintBodySchema.safeParse({ email: 'not-an-email' }).success).toBe(false);
    expect(driveHintBodySchema.safeParse({ email: '' }).success).toBe(false);
    expect(driveHintBodySchema.safeParse({}).success).toBe(false);
    expect(driveHintBodySchema.safeParse({ email: 'dr@example.com', extra: 1 }).success).toBe(false);
  });
});
