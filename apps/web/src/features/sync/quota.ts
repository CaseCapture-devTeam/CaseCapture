import { canCountCase, type LicenceClaims } from '@casecapture/shared';

/** When a case is counted: on its first export, or as soon as it is created (chosen by the owner, carried by the licence card). */
export type CountRule = 'export' | 'create';

export type GateResult =
  | { allowed: true; remaining: number | null; why: 'ok' | 'already_counted' | 'other_rule' | 'no_quota' }
  | { allowed: false; remaining: 0; reason: 'trial_exhausted' | 'limit_reached' };

/**
 * The one decision both gates use. `pendingLocal` = cases this device has already counted (queued in the outbox)
 * that the licence card does not include yet. A card without quota numbers (an old-style card) never blocks anyone.
 */
function decide(claims: LicenceClaims | null | undefined, rule: CountRule, pendingLocal: number, now: number): GateResult {
  if (!claims?.quota) return { allowed: true, remaining: null, why: 'no_quota' };
  if ((claims.countRule ?? 'export') !== rule) return { allowed: true, remaining: null, why: 'other_rule' };
  const r = canCountCase(claims, pendingLocal, now);
  return r.allowed ? { allowed: true, remaining: r.remaining, why: 'ok' } : { allowed: false, remaining: 0, reason: r.reason ?? 'limit_reached' };
}

/** May this case be exported? A case that was already counted never needs quota again. */
export function decideExport(claims: LicenceClaims | null | undefined, c: { countedAt?: number | null }, pendingLocal: number, now: number): GateResult {
  if (c.countedAt) return { allowed: true, remaining: null, why: 'already_counted' };
  return decide(claims, 'export', pendingLocal, now);
}

/** May a new case be created? Only matters when the owner counts cases on creation. */
export function decideCreate(claims: LicenceClaims | null | undefined, pendingLocal: number, now: number): GateResult {
  return decide(claims, 'create', pendingLocal, now);
}

export type QuotaSummary =
  | { kind: 'trial'; left: number; total: number }
  | { kind: 'month'; left: number; total: number }
  /** A yearly pool: the cases are for the whole year, with no monthly reset. */
  | { kind: 'year'; left: number; total: number }
  | { kind: 'unlimited' };

/** The numbers behind the "2 of 3 free cases left" chip, or null for a card that has no quota. */
export function quotaSummary(claims: LicenceClaims | null | undefined, pendingLocal: number, now: number): QuotaSummary | null {
  const q = claims?.quota;
  if (!claims || !q) return null;
  const r = canCountCase(claims, pendingLocal, now);
  if (q.isTrial) return { kind: 'trial', left: r.remaining ?? 0, total: q.trialLimit };
  if (q.monthlyLimit === null) return { kind: 'unlimited' };
  return { kind: q.period === 'year' ? 'year' : 'month', left: r.remaining ?? 0, total: q.monthlyLimit + q.bonusRemaining };
}

/** The formats this plan allows (a card without `features` allows everything). */
export function allowedFormats(claims: LicenceClaims | null | undefined): ('pptx' | 'pdf' | 'html')[] {
  return claims?.features?.formats ?? ['pptx', 'pdf', 'html'];
}
