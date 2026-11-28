import { describe, expect, it } from 'vitest';
import {
  REWARD_WEEK_MS,
  licenceRewardsSchema,
  parseRewardReason,
  rewardWeek,
  rewardWeekFromIso,
  rewardWeekIso,
  rewardWeekStart,
  streakReason,
  weeklyReason,
  type LicenceRewards,
} from './rewards.js';
import type { LicenceClaims } from './licence.js';
import { localDay, zonedParts } from './dates.js';

const HOUR = 3_600_000;
/** Saturday 2026-10-03 00:00 in Cairo (summer time, UTC+3) = Friday 2026-10-02 21:00 UTC: the start of a reward week. */
const SAT_START = Date.UTC(2026, 9, 2, 21, 0, 0);

describe('the reward week (Saturday 00:00 on the real local clock, summer time included)', () => {
  it('starts at local midnight: 21:00 UTC on Friday in Cairo summer time, 22:00 UTC in winter', () => {
    expect(REWARD_WEEK_MS).toBe(7 * 24 * HOUR);
    expect(new Date(rewardWeekStart(0)).toISOString()).toBe('1969-12-26T22:00:00.000Z');
    expect(new Date(rewardWeekStart(rewardWeek(SAT_START))).toISOString()).toBe('2026-10-02T21:00:00.000Z');
    expect(new Date(rewardWeekStart(rewardWeek(Date.UTC(2026, 10, 10, 12)))).toISOString()).toBe('2026-11-06T22:00:00.000Z'); // Saturday 7 Nov, winter time
  });

  it('edges: one second before local midnight is the old week, local midnight starts the next', () => {
    const week = rewardWeek(SAT_START);
    expect(rewardWeek(SAT_START - 1000)).toBe(week - 1);
    expect(rewardWeek(SAT_START - 1)).toBe(week - 1);
    expect(rewardWeek(SAT_START)).toBe(week);
    expect(rewardWeek(rewardWeekStart(week + 1) - 1)).toBe(week);
    expect(rewardWeek(rewardWeekStart(week + 1))).toBe(week + 1);
  });

  it('a Saturday morning at 00:30 in Egypt belongs to the NEW week, also in summer (the old fixed UTC+2 put it in the old one)', () => {
    expect(rewardWeek(Date.UTC(2026, 9, 2, 21, 30, 0))).toBe(rewardWeek(SAT_START)); // 00:30 Saturday in Cairo (UTC+3)
    expect(rewardWeek(Date.UTC(2026, 9, 2, 12, 0, 0))).toBe(rewardWeek(SAT_START) - 1); // Friday noon
    expect(rewardWeek(Date.UTC(2026, 9, 9, 20, 59, 59))).toBe(rewardWeek(SAT_START)); // next Friday 23:59:59 in Cairo
  });

  it('follows the clock change: a week with a change is 167 or 169 hours, and every week still starts at local midnight on a Saturday', () => {
    const lengths = new Set<number>();
    for (let week = rewardWeek(Date.UTC(2026, 0, 1)); week < rewardWeek(Date.UTC(2027, 0, 1)); week += 1) {
      const start = rewardWeekStart(week);
      const next = rewardWeekStart(week + 1);
      lengths.add((next - start) / HOUR);
      expect(localDay(start, 'Africa/Cairo')).toBe(rewardWeekIso(week));
      expect(zonedParts(start, 'Africa/Cairo').hour).toBe(0);
      expect(zonedParts(start, 'Africa/Cairo').weekday).toBe(6);
    }
    expect([...lengths].sort()).toEqual([167, 168, 169]);
  });

  it('the week number and the ledger label do not depend on the zone rules: the same Saturday is the same week in every country', () => {
    for (const tz of ['Africa/Cairo', 'Asia/Riyadh', 'Europe/London', 'America/New_York', 'Pacific/Auckland']) {
      const week = rewardWeek(Date.UTC(2026, 9, 7, 12), tz); // Wednesday 7 Oct, noon UTC
      expect(rewardWeekIso(week), tz).toBe('2026-10-03');
      expect(weeklyReason(week), tz).toBe('weekly:2026-10-03');
      expect(rewardWeek(rewardWeekStart(week, tz), tz), tz).toBe(week);
      expect(rewardWeek(rewardWeekStart(week, tz) - 1, tz), tz).toBe(week - 1);
    }
  });

  it("a dentist in New York has their own Saturday midnight: 00:30 Saturday in Cairo is still Friday evening there", () => {
    const t = Date.UTC(2026, 9, 2, 21, 30, 0);
    expect(rewardWeek(t, 'Africa/Cairo')).toBe(rewardWeek(t, 'America/New_York') + 1);
  });

  it('rewardWeekStart and rewardWeek round-trip, also before 1970', () => {
    for (const week of [-3, -1, 0, 1, 2900, 2950]) {
      const start = rewardWeekStart(week);
      expect(rewardWeek(start)).toBe(week);
      expect(rewardWeek(start - 1)).toBe(week - 1);
    }
  });

  it('rewardWeekIso is the Saturday date, always a Saturday, and the labels did not change', () => {
    expect(rewardWeekIso(rewardWeek(SAT_START))).toBe('2026-10-03');
    expect(rewardWeekIso(rewardWeek(SAT_START) + 1)).toBe('2026-10-10');
    expect(rewardWeekIso(rewardWeek(SAT_START) - 1)).toBe('2026-09-26');
    expect(rewardWeekIso(0)).toBe('1969-12-27');
    for (let week = 2900; week < 2960; week += 1) expect(new Date(`${rewardWeekIso(week)}T00:00:00Z`).getUTCDay()).toBe(6);
    expect(rewardWeekIso(rewardWeek(Date.UTC(2026, 11, 31, 12, 0, 0)))).toBe('2026-12-26');
  });

  it('rewardWeekFromIso is the inverse for a Saturday, and null for anything else', () => {
    const week = rewardWeek(SAT_START);
    expect(rewardWeekFromIso('2026-10-03')).toBe(week);
    expect(rewardWeekFromIso(rewardWeekIso(week + 5))).toBe(week + 5);
    expect(rewardWeekFromIso('2026-10-04')).toBeNull(); // a Sunday
    expect(rewardWeekFromIso('2026-10-02')).toBeNull(); // the Friday
    expect(rewardWeekFromIso('2026-13-03')).toBeNull();
    expect(rewardWeekFromIso('2026-10-3')).toBeNull();
    expect(rewardWeekFromIso('not a date')).toBeNull();
    expect(rewardWeekFromIso('')).toBeNull();
  });
});

describe('ledger reasons', () => {
  const week = rewardWeek(SAT_START);

  it('streak and weekly reasons carry the Saturday date', () => {
    expect(streakReason(week)).toBe('streak:2026-10-03');
    expect(weeklyReason(week)).toBe('weekly:2026-10-03');
    expect(streakReason(week)).toMatch(/^streak:\d{4}-\d{2}-\d{2}$/);
  });

  it('parses every kind, including the existing level, referral and campaign reasons', () => {
    expect(parseRewardReason(streakReason(week))).toEqual({ kind: 'streak', week, iso: '2026-10-03' });
    expect(parseRewardReason(weeklyReason(week + 1))).toEqual({ kind: 'weekly', week: week + 1, iso: '2026-10-10' });
    expect(parseRewardReason('level:gold')).toEqual({ kind: 'level', levelId: 'gold' });
    expect(parseRewardReason('level:diamond')).toEqual({ kind: 'level', levelId: 'diamond' });
    expect(parseRewardReason('referral:inviter:user-123')).toEqual({ kind: 'invite', side: 'inviter', inviteeId: 'user-123' });
    expect(parseRewardReason('referral:sharer:user-123')).toEqual({ kind: 'invite', side: 'sharer', inviteeId: 'user-123' });
    expect(parseRewardReason('referral:stranger:user-123')).toBeNull();
    expect(parseRewardReason('referral:invitee:3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b')).toEqual({ kind: 'invite', side: 'invitee', inviteeId: '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b' });
    expect(parseRewardReason('campaign:abc-1')).toEqual({ kind: 'campaign', campaignId: 'abc-1' });
  });

  it('round-trips: a reason made by a helper parses back to the same week', () => {
    for (let w = week - 60; w < week + 60; w += 7) {
      expect(parseRewardReason(streakReason(w))).toMatchObject({ kind: 'streak', week: w });
      expect(parseRewardReason(weeklyReason(w))).toMatchObject({ kind: 'weekly', week: w });
    }
  });

  it('anything else is null', () => {
    for (const reason of [null, undefined, '', 'level:', 'level:copper', 'streak:', 'streak:2026-10-04', 'streak:soon', 'weekly:2026-02-30', 'referral:other:u1', 'referral:inviter:', 'referral:u1', 'campaign:', 'Correction by staff', 'bonus', 'streakish']) {
      expect(parseRewardReason(reason), String(reason)).toBeNull();
    }
  });
});

describe('LicenceRewards', () => {
  const block: LicenceRewards = {
    week: 2950,
    weekly: { cases: 2, rewarded: false },
    streak: { weeks: 3, lastWeek: 2949, lastGiftWeek: null },
    giftsEarned: 2,
    recent: [
      { id: 'a', kind: 'weekly', cases: 1, at: 1_790_000_000_000 },
      { id: 'b', kind: 'level', cases: 2, at: 1_789_000_000_000, levelId: 'silver' },
    ],
  };

  it('accepts the block, an empty history and a fresh dentist', () => {
    expect(licenceRewardsSchema.safeParse(block).success).toBe(true);
    expect(licenceRewardsSchema.safeParse({ ...block, recent: [], giftsEarned: 0 }).success).toBe(true);
    expect(licenceRewardsSchema.safeParse({ ...block, streak: { weeks: 0, lastWeek: null, lastGiftWeek: null } }).success).toBe(true);
  });

  it('refuses unknown kinds, negative numbers, wrong types and extra keys', () => {
    expect(licenceRewardsSchema.safeParse({ ...block, recent: [{ id: 'a', kind: 'bonus', cases: 1, at: 1 }] }).success).toBe(false);
    expect(licenceRewardsSchema.safeParse({ ...block, weekly: { cases: -1, rewarded: false } }).success).toBe(false);
    expect(licenceRewardsSchema.safeParse({ ...block, weekly: { cases: 1, rewarded: 'no' } }).success).toBe(false);
    expect(licenceRewardsSchema.safeParse({ ...block, giftsEarned: 1.5 }).success).toBe(false);
    expect(licenceRewardsSchema.safeParse({ ...block, extra: 1 }).success).toBe(false);
    const { streak: _streak, ...withoutStreak } = block;
    expect(licenceRewardsSchema.safeParse(withoutStreak).success).toBe(false);
  });

  it('is an optional claim: the licence type works with and without it', () => {
    const withRewards: Pick<LicenceClaims, 'rewards'> = { rewards: block };
    const without: Pick<LicenceClaims, 'rewards'> = {};
    expect(withRewards.rewards?.week).toBe(2950);
    expect(without.rewards).toBeUndefined();
  });
});
