import { z } from 'zod';
import { LEVEL_IDS } from './settings.js';

/**
 * Rewards: the weekly goal and the streak. ONE definition of "a week" for the server and every app, so both always agree on which week a charge belongs to.
 *
 * A reward week starts on Saturday at 00:00 in Egypt's standard time, taken as a FIXED UTC+2 (no daylight saving, so a week is always exactly seven
 * days long and never shifts when Egypt changes its clocks). In UTC that is Friday 22:00. Weeks are numbered from the epoch: week 0 is the week that
 * contains 1 January 1970 (it started on Saturday 27 December 1969, 00:00 UTC+2).
 */

export const REWARD_WEEK_MS = 604_800_000;
/** The offset of the fixed UTC+2 start: `rewardWeek(ms) = floor((ms + REWARD_WEEK_OFFSET_MS) / REWARD_WEEK_MS)`. Week 0 starts at `-REWARD_WEEK_OFFSET_MS`. */
export const REWARD_WEEK_OFFSET_MS = 439_200_000;
const EGYPT_UTC_OFFSET_MS = 2 * 60 * 60 * 1000;

/** The reward week (a whole number) that a moment (ms since 1970, UTC) falls in. */
export function rewardWeek(ms: number): number {
  return Math.floor((ms + REWARD_WEEK_OFFSET_MS) / REWARD_WEEK_MS);
}

/** The first moment of a reward week: Saturday 00:00 at UTC+2, as ms since 1970 UTC. */
export function rewardWeekStart(week: number): number {
  return week * REWARD_WEEK_MS - REWARD_WEEK_OFFSET_MS;
}

/** The Saturday a reward week starts on, as `YYYY-MM-DD` (the date on Egypt's standard-time calendar). This is what ledger reasons carry. */
export function rewardWeekIso(week: number): string {
  return new Date(rewardWeekStart(week) + EGYPT_UTC_OFFSET_MS).toISOString().slice(0, 10);
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The reward week that starts on a `YYYY-MM-DD` Saturday; null if the text is not a date or that date is not a week start. */
export function rewardWeekFromIso(iso: string): number | null {
  if (!ISO_RE.test(iso)) return null;
  const at = Date.parse(`${iso}T00:00:00.000Z`);
  if (!Number.isFinite(at)) return null;
  const week = rewardWeek(at - EGYPT_UTC_OFFSET_MS);
  return rewardWeekIso(week) === iso ? week : null;
}

/** Ledger reason of the streak gift of a week (one per dentist and week, enforced by a unique index). */
export const streakReason = (week: number): string => `streak:${rewardWeekIso(week)}`;
/** Ledger reason of the weekly-goal gift of a week (one per dentist and week, enforced by a unique index). */
export const weeklyReason = (week: number): string => `weekly:${rewardWeekIso(week)}`;

export const REWARD_KINDS = ['level', 'streak', 'weekly', 'invite', 'campaign'] as const;
export type RewardKind = (typeof REWARD_KINDS)[number];

/** What a wallet-ledger `reason` of a 'bonus' row means. */
export type ParsedRewardReason =
  | { kind: 'level'; levelId: string }
  | { kind: 'streak'; week: number; iso: string }
  | { kind: 'weekly'; week: number; iso: string }
  | { kind: 'invite'; side: 'inviter' | 'invitee'; inviteeId: string }
  | { kind: 'campaign'; campaignId: string };

/** Read a ledger reason (`level:<id>`, `streak:<iso>`, `weekly:<iso>`, `referral:inviter|invitee:<id>`, `campaign:<id>`); null for anything else. */
export function parseRewardReason(reason: string | null | undefined): ParsedRewardReason | null {
  if (!reason) return null;
  const colon = reason.indexOf(':');
  if (colon < 0) return null;
  const head = reason.slice(0, colon);
  const rest = reason.slice(colon + 1);
  if (rest === '') return null;
  switch (head) {
    case 'level':
      return (LEVEL_IDS as readonly string[]).includes(rest) ? { kind: 'level', levelId: rest } : null;
    case 'streak':
    case 'weekly': {
      const week = rewardWeekFromIso(rest);
      return week === null ? null : { kind: head, week, iso: rest };
    }
    case 'referral': {
      const [side, ...id] = rest.split(':');
      const inviteeId = id.join(':');
      return (side === 'inviter' || side === 'invitee') && inviteeId !== '' ? { kind: 'invite', side, inviteeId } : null;
    }
    case 'campaign':
      return { kind: 'campaign', campaignId: rest };
    default:
      return null;
  }
}

/** The rewards block of the licence card (what the app shows on the Rewards box). Missing on older cards. */
export interface LicenceRewards {
  /** The current reward week ({@link rewardWeek}) at signing time. */
  week: number;
  /** This week's goal: cases charged so far, and whether its gift was already paid. */
  weekly: { cases: number; rewarded: boolean };
  /** Weeks in a row with at least one case; `lastWeek` = the last counted week, `lastGiftWeek` = the week the last streak gift was paid for. */
  streak: { weeks: number; lastWeek: number | null; lastGiftWeek: number | null };
  /** How many gifts the dentist has earned in all (levels, streaks, weekly goals, invites, campaigns). */
  giftsEarned: number;
  /** The latest gifts, newest first. `cases` = the gift in cases; `levelId` only for a level gift. */
  recent: { id: string; kind: RewardKind; cases: number; at: number; levelId?: string }[];
  /** Colleagues who joined from this dentist's shared cases (verified accounts): a count only, never a name. Missing on older cards. */
  shares?: { joined: number };
}

const nonNegInt = z.number().int().min(0);

export const licenceRewardsSchema = z.strictObject({
  week: z.number().int(),
  weekly: z.strictObject({ cases: nonNegInt, rewarded: z.boolean() }),
  streak: z.strictObject({ weeks: nonNegInt, lastWeek: z.number().int().nullable(), lastGiftWeek: z.number().int().nullable() }),
  giftsEarned: nonNegInt,
  recent: z.array(z.strictObject({ id: z.string().min(1).max(64), kind: z.enum(REWARD_KINDS), cases: nonNegInt, at: nonNegInt, levelId: z.string().min(1).max(30).optional() })).max(50),
  shares: z.strictObject({ joined: nonNegInt }).optional(),
});

// Compile-time proof that the schema and the interface describe the same thing (either one drifting breaks the build).
type Parsed = z.infer<typeof licenceRewardsSchema>;
const sameShape: [LicenceRewards] extends [Parsed] ? ([Parsed] extends [LicenceRewards] ? true : never) : never = true;
void sameShape;
