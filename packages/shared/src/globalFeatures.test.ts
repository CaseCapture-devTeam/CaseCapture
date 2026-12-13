import { describe, expect, it } from 'vitest';
import { FEATURES } from './events.js';
import { DEFAULT_GLOBAL_FEATURES, globalFeaturesPutSchema, globalFeaturesSchema } from './settings.js';

const FIVE = { ocr: true, htmlExport: true, templates: true, backup: true, driveBackup: true };

describe('global feature switches', () => {
  it('has the agreed defaults: journey, patient page and the connected case flow on, team cases off, the public portfolio on and not listed by search engines, change notes on', () => {
    expect(DEFAULT_GLOBAL_FEATURES).toEqual({ ...FIVE, journey: true, patientPage: true, teams: false, cycle: true, portfolio: true, portfolioIndexable: false, syncNotes: false });
    expect(globalFeaturesSchema.safeParse(DEFAULT_GLOBAL_FEATURES).success).toBe(true);
  });

  it('the strict schema needs every key, and refuses unknown ones', () => {
    expect(globalFeaturesSchema.safeParse(FIVE).success).toBe(false);
    expect(globalFeaturesSchema.safeParse({ ...DEFAULT_GLOBAL_FEATURES, extra: true }).success).toBe(false);
  });

  it('the PUT schema also takes a body from an older console tab (the newer keys missing)', () => {
    expect(globalFeaturesPutSchema.safeParse(FIVE).success).toBe(true);
    expect(globalFeaturesPutSchema.safeParse({ ...FIVE, journey: false }).success).toBe(true);
    expect(globalFeaturesPutSchema.safeParse(DEFAULT_GLOBAL_FEATURES).success).toBe(true);
    expect(globalFeaturesPutSchema.safeParse({ ...FIVE, cycle: false }).success).toBe(true);
    expect(globalFeaturesPutSchema.safeParse({ ...FIVE, cycle: 'no' }).success).toBe(false);
    // The change-notes switch may be missing (an older console tab) and must be true / false when it is there.
    expect(globalFeaturesPutSchema.safeParse({ ...FIVE, syncNotes: false }).success).toBe(true);
    expect(globalFeaturesPutSchema.safeParse({ ...FIVE, syncNotes: 'yes' }).success).toBe(false);
    // Still strict about everything else.
    expect(globalFeaturesPutSchema.safeParse({ ...FIVE, journey: 'no' }).success).toBe(false);
    expect(globalFeaturesPutSchema.safeParse({ ...FIVE, extra: true }).success).toBe(false);
    expect(globalFeaturesPutSchema.safeParse({ ocr: true }).success).toBe(false);
  });
});

describe('journey and patient page usage events', () => {
  it('are known features', () => {
    for (const f of ['journey_mark', 'journey_stage_add', 'journey_owner', 'journey_completed', 'patient_page_create', 'patient_page_update', 'patient_page_stop', 'patient_page_send']) {
      expect(FEATURES).toContain(f);
    }
    expect(new Set(FEATURES).size).toBe(FEATURES.length);
  });
});
