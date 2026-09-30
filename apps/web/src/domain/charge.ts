import type { CaseCharge, CaseRecord } from './types';

/** Pure helpers about a case's paid-export memory (no storage, no React). */

type ChargeFields = Pick<CaseRecord, 'charge' | 'countedAt'>;

/**
 * The charge to compare the next export with. A case counted before the wallet existed has no memory of its photos, so it
 * is treated as cycle 1 charged when it was counted (its free window can still run out, but it can never look "replaced").
 */
export function effectiveCharge(c: Partial<ChargeFields>): CaseCharge | null {
  if (c.charge) return c.charge;
  return c.countedAt ? { cycle: 1, chargedAt: c.countedAt, photoHashes: [] } : null;
}

/** After the first paid export the patient's name and file number are locked: a different patient needs "Duplicate as new case". */
export const isPatientLocked = (c: Partial<ChargeFields>): boolean => !!(c.charge || c.countedAt);

/** Of two copies of a case's charge memory, the newest cycle wins (an older copy - undo, a restored backup - must never wipe it). */
export function newerCharge(a: CaseCharge | null | undefined, b: CaseCharge | null | undefined): CaseCharge | null {
  if (!a) return b ?? null;
  if (!b) return a;
  if (b.cycle !== a.cycle) return b.cycle > a.cycle ? b : a;
  return b.chargedAt > a.chargedAt ? b : a;
}
