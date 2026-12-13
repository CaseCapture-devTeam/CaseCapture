import { describe, expect, it } from 'vitest';
import { PULSE_DEFAULT_MS, driveBeatResponseSchema,PULSE_IDLE_AFTER_MS, PULSE_IDLE_MS, PULSE_MAX_MS, PULSE_MIN_MS, pulseIntervalMs, pulseResponseSchema } from './pulse.js';
import { rulesSettingsPutSchema, rulesSettingsSchema } from './settings.js';

const GOOD = {
  build: 'abc1234-lq3x9',
  prefs: '3:1790000000000:5370000000000',
  profile: '1790000000000:1789000000000:0',
  licence: 'a',
  bell: '2:1790000000000:1',
  support: { unread: 0, enabled: true, whatsapp: null },
  casesElsewhere: 4,
};

describe('the pulse', () => {
  it('has the agreed timings', () => {
    expect([PULSE_DEFAULT_MS, PULSE_MIN_MS, PULSE_MAX_MS, PULSE_IDLE_MS, PULSE_IDLE_AFTER_MS]).toEqual([20_000, 5_000, 600_000, 120_000, 600_000]);
  });

  it('reads the answer, and ignores a part a newer server added', () => {
    expect(pulseResponseSchema.safeParse(GOOD).success).toBe(true);
    const parsed = pulseResponseSchema.safeParse({ ...GOOD, later: 1 });
    expect(parsed.success && 'later' in parsed.data).toBe(false);
    expect(pulseResponseSchema.safeParse({ ...GOOD, casesElsewhere: -1 }).success).toBe(false);
    expect(pulseResponseSchema.safeParse({ ...GOOD, bell: '' }).success).toBe(false);
    expect(pulseResponseSchema.safeParse({ ...GOOD, support: { unread: 1, enabled: true } }).success).toBe(false);
  });

  it('reads the answer with and without the Drive beat time (an older server has none)', () => {
    const withDrive = pulseResponseSchema.safeParse({ ...GOOD, drive: '1790000000123' });
    expect(withDrive.success && withDrive.data.drive).toBe('1790000000123');
    const without = pulseResponseSchema.safeParse(GOOD);
    expect(without.success && without.data.drive).toBeUndefined();
    expect(pulseResponseSchema.safeParse({ ...GOOD, drive: '0' }).success).toBe(true);
    expect(pulseResponseSchema.safeParse({ ...GOOD, drive: '' }).success).toBe(false);
  });

  it('the beat answer is a time and nothing else', () => {
    expect(driveBeatResponseSchema.safeParse({ at: 1790000000123 }).success).toBe(true);
    expect(driveBeatResponseSchema.safeParse({ at: -1 }).success).toBe(false);
    expect(driveBeatResponseSchema.safeParse({}).success).toBe(false);
  });

  it('forces the owner\'s interval into the allowed range', () => {
    expect(pulseIntervalMs(undefined)).toBe(PULSE_DEFAULT_MS);
    expect(pulseIntervalMs(null)).toBe(PULSE_DEFAULT_MS);
    expect(pulseIntervalMs(Number.NaN)).toBe(PULSE_DEFAULT_MS);
    expect(pulseIntervalMs(1)).toBe(PULSE_MIN_MS);
    expect(pulseIntervalMs(99_999_999)).toBe(PULSE_MAX_MS);
    expect(pulseIntervalMs(30_000)).toBe(30_000);
  });
});

describe('the owner setting rules.pulseEveryMs', () => {
  const rules = { countRule: 'export', offlineGraceDays: 14, patientPagesMax: 50, patientPageFree: 2, patientEngineFree: 3, teamCaseFree: 2, videoFree: 1, shareLinksTrial: 2, shareLinksWallet: 3 } as const;
  it('is a whole number of milliseconds between 5 s and 10 min', () => {
    for (const ok of [PULSE_MIN_MS, PULSE_DEFAULT_MS, PULSE_MAX_MS]) expect(rulesSettingsSchema.safeParse({ ...rules, pulseEveryMs: ok }).success).toBe(true);
    for (const bad of [4_999, 600_001, 20_000.5, '20000', null, undefined]) expect(rulesSettingsSchema.safeParse({ ...rules, pulseEveryMs: bad }).success, String(bad)).toBe(false);
  });
  it('may be missing from a console save (an older tab), but never out of range', () => {
    expect(rulesSettingsPutSchema.safeParse(rules).success).toBe(true);
    expect(rulesSettingsPutSchema.safeParse({ ...rules, pulseEveryMs: 1000 }).success).toBe(false);
    expect(rulesSettingsPutSchema.safeParse({ ...rules, pulseEveryMs: 10_000, extra: 1 }).success).toBe(false);
  });
});
