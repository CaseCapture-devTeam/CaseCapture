import { describe, expect, it } from 'vitest';
import {
  PATIENT_PAGES_MAX_DEFAULT,
  PATIENT_PAGES_MAX_MAX,
  PATIENT_PAGES_MAX_MIN,
  PATIENT_PAGE_DAYS,
  PATIENT_PAGE_ID_RE,
  PATIENT_PAGE_MAX_BYTES,
  PATIENT_PAGE_TTL_SECONDS,
  patientPageEndsAt,
} from './patientPage.js';
import { DEFAULT_PATIENT_PAGES_MAX, rulesSettingsPutSchema, rulesSettingsSchema } from './settings.js';

const DAY = 86_400_000;

describe('patient page constants', () => {
  it('match the approved rules', () => {
    expect(PATIENT_PAGE_DAYS).toBe(90);
    expect(PATIENT_PAGE_MAX_BYTES).toBe(2 * 1024 * 1024);
    expect(PATIENT_PAGE_TTL_SECONDS).toBe(91 * 86400);
    expect(PATIENT_PAGES_MAX_DEFAULT).toBe(50);
    expect(PATIENT_PAGES_MAX_MIN).toBe(1);
    expect(PATIENT_PAGES_MAX_MAX).toBe(500);
    // The store's backstop outlives the page's life (every update writes fresh bytes with a fresh expiry).
    expect(PATIENT_PAGE_TTL_SECONDS).toBeGreaterThan(PATIENT_PAGE_DAYS * 86400);
  });

  it('the id is 16 URL-safe characters, like a share id', () => {
    expect(PATIENT_PAGE_ID_RE.test('AAAAAAAAAAAAAAAA')).toBe(true);
    expect(PATIENT_PAGE_ID_RE.test('abc_DEF-123_xyz0')).toBe(true);
    for (const bad of ['', 'short', 'AAAAAAAAAAAAAAAAA', 'AAAAAAAAAAAAAAA!', '../../etc/passwd', 'AAAAAAAAAAAAAAA\n', 'AAAAAAAAAAAAAAA ']) expect(PATIENT_PAGE_ID_RE.test(bad)).toBe(false);
  });
});

describe('patientPageEndsAt', () => {
  it('is 90 days after the last update', () => {
    expect(patientPageEndsAt(1_000)).toBe(1_000 + 90 * DAY);
    expect(patientPageEndsAt(0)).toBe(90 * DAY);
  });
});

describe('the owner setting rules.patientPagesMax', () => {
  const base = { countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 20_000 } as const;

  it('defaults to 50 and accepts whole numbers from 1 to 500 only', () => {
    expect(DEFAULT_PATIENT_PAGES_MAX).toBe(50);
    for (const ok of [1, 50, 500]) expect(rulesSettingsSchema.safeParse({ ...base, patientPagesMax: ok }).success).toBe(true);
    for (const bad of [0, 501, -1, 2.5, '50', null, Number.NaN]) {
      const parsed = rulesSettingsSchema.safeParse({ ...base, patientPagesMax: bad });
      expect(parsed.success, String(bad)).toBe(false);
      if (!parsed.success) expect(parsed.error.issues[0]!.message).toBe('patient_pages_max_invalid');
    }
  });

  it('the strict schema requires it, the tolerant PUT schema lets an older console tab leave it out', () => {
    expect(rulesSettingsSchema.safeParse(base).success).toBe(false);
    expect(rulesSettingsPutSchema.safeParse({ countRule: 'export', offlineGraceDays: 14 }).success).toBe(true);
    expect(rulesSettingsPutSchema.safeParse({ ...base, patientPagesMax: 7 }).success).toBe(true);
    expect(rulesSettingsPutSchema.safeParse({ ...base, patientPagesMax: 501 }).success).toBe(false);
    expect(rulesSettingsPutSchema.safeParse({ ...base, patientPagesMax: 7, extra: 1 }).success).toBe(false);
  });
});
