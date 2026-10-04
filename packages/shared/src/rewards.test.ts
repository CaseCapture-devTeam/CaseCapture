import { describe, expect, it } from 'vitest';
import {
  REWARD_WEEK_MS,
  REWARD_WEEK_OFFSET_MS,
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

const HOUR = 3_600_000;
/** Friday 2026-10-02 22:00:00 UTC = Saturday 2026-10-03 00:00 at UTC+2: the start of a reward week. */
const SAT_START = Date.UTC(2026, 9, 2, 22, 0, 0);

describe('the reward week (Saturday 00:00 at fixed UTC+2)', () => {
  it('is seven days long and the offset puts a week start on Friday 22:00 UTC', () => {
    expect(REWARD_WEEK_MS).toBe(7 * 24 * HOUR);
    expect(REWARD_WEEK_OFFSET_MS).toBe(5 * 24 * HOUR + 2 * HOUR);
    expect(new Date(rewardWeekStart(0)).toISOString()).toBe('1969-12-26T22:00:00.000Z');
    expect(new Date(rewardWeekStart(rewardWeek(SAT_START))).toISOString()).toBe('2026-10-02T22:00:00.000Z');
  });

  it('edges: Friday 21:59:59 UTC is still the old week, Friday 22:00:00 UTC starts the next', () => {
    const before = SAT_START - 1000;
    const week = rewardWeek(SAT_START);
    expect(rewardWeek(before)).toBe(week - 1);
    expect(rewardWeek(SAT_START - 1)).toBe(week - 1);
    expect(rewardWeek(SAT_START)).toBe(week);
    expect(rewardWeek(SAT_START + REWARD_WEEK_MS - 1)).toBe(week);
    expect(rewardWeek(SAT_START + REWARD_WEEK_MS)).toBe(week + 1);
  });

  it('a Saturday morning in Egypt (UTC Friday evening) belongs to the new week, and Friday night to the old', () => {
    expect(rewardWeek(Date.UTC(2026, 9, 3, 0, 0, 0))).toBe(rewardWeek(SAT_START)); // Saturday 00:00 UTC = 02:00 Egypt
    expect(rewardWeek(Date.UTC(2026, 9, 2, 12, 0, 0))).toBe(rewardWeek(SAT_START) - 1); // Friday noon
    expect(rewardWeek(Date.UTC(2026, 9, 9, 21, 59, 59))).toBe(rewardWeek(SAT_START)); // next Friday 23:59:59 Egypt
  });

  it('never moves with daylight saving: every week is exactly seven days', () => {
    for (let week = rewardWeek(Date.UTC(2026, 0, 1)); week < rewardWeek(Date.UTC(2027, 0, 1)); week += 1) {
      expect(rewardWeekStart(week + 1) - rewardWeekStart(week)).toBe(REWARD_WEEK_MS);
      expect(new Date(rewardWeekStart(week)).getUTCDay()).toBe(5);
      expect(new Date(rewardWeekStart(week)).getUTCHours()).toBe(22);
    }
  });

  it('rewardWeekStart and rewardWeek round-trip, also before 1970', () => {
    for (const week of [-3, -1, 0, 1, 2900, 2950]) {
      const start = rewardWeekStart(week);
      expect(rewardWeek(start)).toBe(week);
      expect(rewardWeek(start - 1)).toBe(week - 1);
      expect(rewardWeek(start + REWARD_WEEK_MS - 1)).toBe(week);
    }
  });

  it('rewardWeekIso is the Saturday date on the Egypt calendar, always a Saturday', () => {
    expect(rewardWeekIso(rewardWeek(SAT_START))).toBe('2026-10-03');
    expect(rewardWeekIso(rewardWeek(SAT_START) + 1)).toBe('2026-10-10');
    expect(rewardWeekIso(rewardWeek(SAT_START) - 1)).toBe('2026-09-26');
    expect(rewardWeekIso(0)).toBe('1969-12-27');
    for (let week = 2900; week < 2960; week += 1) expect(new Date(`${rewardWeekIso(week)}T00:00:00Z`).getUTCDay()).toBe(6);
    // Across a year boundary.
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
