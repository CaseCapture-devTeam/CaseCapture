/**
 * THE SHARER MEDAL. A dentist who shares a case and brings a colleague in earns recognition, never money: a count ("colleagues who joined from your shares")
 * and a medal for the tier reached. The thresholds live HERE, in one place, so the owner can change them later without touching a screen or the server.
 *
 * What counts as "joined from your shares": a dentist who opened a case page the sharer sent, tapped one of its sign-up buttons, created an account and
 * confirmed their e-mail. One new account counts for at most one sharer (the first), never for the sharer's own account, and never twice.
 * Privacy: only the COUNT is ever shown to the sharer; the new dentist's name, e-mail and the case are never part of anything the sharer receives.
 */

/** The tiers, lowest first. `min` = colleagues needed. The ids are used as words in the app (`shareMedal.tier.<id>`) and as the order of the medals. */
export const SHARE_MEDAL_TIERS = [
  { id: 'bronze', min: 1 },
  { id: 'silver', min: 5 },
  { id: 'gold', min: 15 },
  { id: 'platinum', min: 40 },
] as const;

export type ShareMedalId = (typeof SHARE_MEDAL_TIERS)[number]['id'];

/** At most one "a colleague joined" notice per sharer per this long (the count itself is always exact). */
export const SHARE_NOTICE_COOLDOWN_MS = 60 * 60 * 1000;

/** How many tiers a count has reached (0 = none yet, up to the number of tiers). */
export function shareTiersReached(joined: number): number {
  const n = Number.isFinite(joined) ? Math.max(0, Math.floor(joined)) : 0;
  return SHARE_MEDAL_TIERS.filter((tier) => n >= tier.min).length;
}

export interface ShareStanding {
  /** Colleagues who joined from the dentist's shares (verified accounts). */
  joined: number;
  /** How many tiers are reached (0..4): also the number of medals earned. */
  reached: number;
  /** The highest tier reached, or null while none is. */
  tier: { id: ShareMedalId; min: number } | null;
  /** The next tier up and how many more colleagues it needs, or null at the top. */
  next: { id: ShareMedalId; min: number; remaining: number } | null;
}

/** Where a count stands: the tier reached, the next one and the distance to it. */
export function shareStanding(joined: number): ShareStanding {
  const n = Number.isFinite(joined) ? Math.max(0, Math.floor(joined)) : 0;
  const reached = shareTiersReached(n);
  const tier = reached > 0 ? SHARE_MEDAL_TIERS[reached - 1]! : null;
  const up = reached < SHARE_MEDAL_TIERS.length ? SHARE_MEDAL_TIERS[reached]! : null;
  return {
    joined: n,
    reached,
    tier: tier ? { id: tier.id, min: tier.min } : null,
    next: up ? { id: up.id, min: up.min, remaining: up.min - n } : null,
  };
}

/**
 * How long after a visitor opened a shared case a sign-up can still be credited to its sharer (days). A shared link itself dies within a day of its first open
 * (or after a week unopened), but the visit that brought the visitor is remembered (anonymously) for longer than that, so a colleague who signs up the next week still counts.
 */
export const SHARE_ATTRIBUTION_DAYS = 30;
/** A sharer is credited with at most this many NEW accounts per 24 hours (a safety cap against scripted sign-ups; real sharing never gets near it). */
export const SHARE_ATTRIBUTION_DAILY_CAP = 30;
