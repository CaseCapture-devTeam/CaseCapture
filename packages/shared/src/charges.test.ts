import { describe, expect, it } from 'vitest';
import { chargeRequestSchema } from './charges.js';

const UUID = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
const ok = (body: unknown) => chargeRequestSchema.safeParse(body).success;

describe('chargeRequestSchema', () => {
  it('still accepts what an older app sends (no kind): an export', () => {
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first' })).toBe(true);
    expect(ok({ caseRef: UUID, cycle: 3, reason: 'window_expired' })).toBe(true);
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'export' })).toBe(true);
  });

  it('accepts a patient page charge only as cycle 1 / first', () => {
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'patient_page' })).toBe(true);
    expect(ok({ caseRef: UUID, cycle: 2, reason: 'photos_replaced', kind: 'patient_page' })).toBe(false);
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'window_expired', kind: 'patient_page' })).toBe(false);
  });

  it('accepts legacy only on a patient page, and only as true', () => {
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'patient_page', legacy: true })).toBe(true);
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'patient_page', legacy: false })).toBe(false);
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', legacy: true })).toBe(false);
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'export', legacy: true })).toBe(false);
  });

  it('refuses an unknown kind and any other key (it can never name another dentist or a price)', () => {
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'photos' })).toBe(false);
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'patient_page', userId: UUID })).toBe(false);
    expect(ok({ caseRef: UUID, cycle: 1, reason: 'first', kind: 'patient_page', price: 0 })).toBe(false);
  });
});
