import { describe, expect, it } from 'vitest';
import {
  PATIENT_BEACON_TAPS,
  PATIENT_REVIEW_TAPS,
  PATIENT_TAPS,
  PATIENT_TAP_BITS,
  isLowAnswer,
  isUrgentAnswer,
  patientBeaconBodySchema,
  patientVisitBodySchema,
  postPatientAnswerBodySchema,
  pushLink,
  pushPayloadSchema,
} from './index.js';

describe('patient-page insights contract', () => {
  it('gives every card its own bit (1, 2, 4 ... 256) and they fit the database check (0..511)', () => {
    const bits = PATIENT_TAPS.map((t) => PATIENT_TAP_BITS[t]);
    expect(bits).toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256]);
    expect(bits.reduce((a, b) => a | b, 0)).toBe(511);
    expect(PATIENT_REVIEW_TAPS).toEqual(['review_google', 'review_facebook']);
    expect(PATIENT_BEACON_TAPS).toContain('notify_off');
  });

  it('accepts only a random id, and a beacon with only numbers, a screen kind and the name of a card', () => {
    expect(patientVisitBodySchema.safeParse({ visitor: 'visitor0000000001' }).success).toBe(true);
    expect(patientVisitBodySchema.safeParse({ visitor: 'visitor0000000001', name: 'Nour' }).success).toBe(false);
    expect(patientBeaconBodySchema.safeParse({ visitor: 'visitor0000000001', seconds: 5, scroll: 40, device: 'tablet', tap: 'review_facebook' }).success).toBe(true);
    for (const bad of [{ tap: 'rating_2' }, { note: 'my tooth hurts' }, { scroll: 120 }, { seconds: -1 }, { device: 'tv' }, { text: 'hello' }]) {
      expect(patientBeaconBodySchema.safeParse({ visitor: 'visitor0000000001', seconds: 1, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('the early warning bit', () => {
  it('marks a low rating (1 to 3 stars) and some pain, but not the note that follows, a high rating, or a fine check-in', () => {
    expect(['1', '2', '3', '4', '5'].map((v) => isLowAnswer({ kind: 'rating', value: v }))).toEqual([true, true, true, false, false]);
    expect(isLowAnswer({ kind: 'rating', value: '2', note: 'long wait' })).toBe(false);
    expect(isLowAnswer({ kind: 'feel', value: 'pain' })).toBe(true);
    expect(isLowAnswer({ kind: 'feel', value: 'fine' })).toBe(false);
    expect(isLowAnswer({ kind: 'confirm', value: 'yes' })).toBe(false);
    // "please call me" is its own, stronger bit
    expect(isUrgentAnswer({ kind: 'feel', value: 'call' })).toBe(true);
    expect(isLowAnswer({ kind: 'feel', value: 'call' })).toBe(false);
  });

  it('travels as one clear boolean and nothing else with the locked answer; a generic push has no patient word and opens Home', () => {
    const box = `${'A'.repeat(342)}.${'B'.repeat(80)}`;
    expect(postPatientAnswerBodySchema.safeParse({ box, low: true }).success).toBe(true);
    expect(postPatientAnswerBodySchema.safeParse({ box, low: true, stars: 2 }).success).toBe(false);
    expect(pushPayloadSchema.safeParse({ type: 'patient_low', lang: 'ar' }).success).toBe(true);
    expect(pushPayloadSchema.safeParse({ type: 'patient_low', lang: 'ar', fromName: 'Nour' }).success).toBe(false);
    expect(pushLink({ type: 'patient_low' })).toBe('/feedback');
  });
});
