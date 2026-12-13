import { describe, expect, it } from 'vitest';
import { medalsFor, type LevelModel, type StreakModel, type WeeklyModel } from './heroModel';
import { pickNextReward, type NextRewardInput } from './nextReward';
import { rewardTexts, visibleMedals } from './rewardText';

const level = (cases: number, next: { remaining: number; giftCredits: number; minCases?: number; name?: string } | null): LevelModel => ({
  id: 'bronze',
  name: 'Bronze',
  cases,
  next: next ? { name: next.name ?? 'Silver', remaining: next.remaining, giftCredits: next.giftCredits, minCases: next.minCases ?? cases + next.remaining } : null,
  pct: 0,
  almost: false,
});
const weekly = (cases: number, over: Partial<WeeklyModel> = {}): WeeklyModel => ({ cases, goal: 3, giftCredits: 1, rewarded: false, ...over });
const streak = (over: Partial<StreakModel> = {}): StreakModel => ({ weeks: 3, doneThisWeek: false, gift: { everyWeeks: 4, giftCredits: 1, toGift: 1, earnsNow: true }, ...over });
const pick = (over: Partial<NextRewardInput> = {}) => pickNextReward({ level: null, weekly: null, streak: null, medals: null, invite: null, ...over });

describe('pickNextReward: 1. the prize reachable soonest', () => {
  it('a level with a gift', () => {
    expect(pick({ level: level(22, { remaining: 3, giftCredits: 2 }) })).toEqual({ kind: 'level', name: 'Silver', cases: 22, goal: 25, remaining: 3, prize: 2 });
  });

  it('the weekly goal with a gift not earned yet', () => {
    expect(pick({ weekly: weekly(1) })).toEqual({ kind: 'weekly', cases: 1, goal: 3, remaining: 2, prize: 1 });
  });

  it('the fewest cases wins: the weekly goal 2 away beats a level 17 away, and the other way round', () => {
    expect(pick({ weekly: weekly(1), level: level(8, { remaining: 17, giftCredits: 2 }) })).toMatchObject({ kind: 'weekly', remaining: 2 });
    expect(pick({ weekly: weekly(0), level: level(24, { remaining: 1, giftCredits: 2 }) })).toMatchObject({ kind: 'level', remaining: 1 });
  });

  it('a tie goes to the bigger prize, then to the weekly goal, the streak and the level in that order', () => {
    expect(pick({ weekly: weekly(2, { giftCredits: 1 }), level: level(24, { remaining: 1, giftCredits: 5 }) })).toMatchObject({ kind: 'level', prize: 5 });
    expect(pick({ weekly: weekly(2, { giftCredits: 2 }), level: level(24, { remaining: 1, giftCredits: 2 }) })).toMatchObject({ kind: 'weekly' });
    expect(pick({ streak: streak(), level: level(24, { remaining: 1, giftCredits: 1 }) })).toMatchObject({ kind: 'streak' });
    expect(pick({ streak: streak(), weekly: weekly(2) })).toMatchObject({ kind: 'weekly' });
  });

  it('a weekly gift already earned (or a goal already met) is not a candidate', () => {
    expect(pick({ weekly: weekly(3, { rewarded: true }), level: level(8, { remaining: 17, giftCredits: 2 }) })).toMatchObject({ kind: 'level' });
    expect(pick({ weekly: weekly(3), level: level(8, { remaining: 17, giftCredits: 2 }) })).toMatchObject({ kind: 'level' });
  });

  it('a level without a gift is not a prize (it comes later)', () => {
    expect(pick({ weekly: weekly(0), level: level(24, { remaining: 1, giftCredits: 0 }) })).toMatchObject({ kind: 'weekly', remaining: 3 });
  });
});

describe('pickNextReward: 2. the streak gift, only when ONE case this week earns it', () => {
  it('is the headline when one case this week completes it and nothing is nearer', () => {
    expect(pick({ streak: streak() })).toEqual({ kind: 'streak', everyWeeks: 4, prize: 1 });
    expect(pick({ streak: streak(), level: level(8, { remaining: 17, giftCredits: 2 }) })).toMatchObject({ kind: 'streak' });
  });

  it('is not shown when this week would not earn it yet (further weeks to go, or this week already done)', () => {
    const far = streak({ gift: { everyWeeks: 4, giftCredits: 1, toGift: 3, earnsNow: false } });
    expect(pick({ streak: far, level: level(8, { remaining: 17, giftCredits: 2 }) })).toMatchObject({ kind: 'level' });
    expect(pick({ streak: streak({ gift: null }) })).toBeNull();
  });
});

describe('pickNextReward: 3. a goal without a prize', () => {
  it('a level without a gift', () => {
    expect(pick({ level: level(10, { remaining: 15, giftCredits: 0 }) })).toEqual({ kind: 'level', name: 'Silver', cases: 10, goal: 25, remaining: 15, prize: null });
  });

  it('the weekly goal that pays nothing (cosmetic)', () => {
    expect(pick({ weekly: weekly(1, { giftCredits: 0 }) })).toEqual({ kind: 'weekly', cases: 1, goal: 3, remaining: 2, prize: null });
  });

  it('the fewest cases wins, a level wins a tie', () => {
    expect(pick({ weekly: weekly(2, { giftCredits: 0 }), level: level(8, { remaining: 17, giftCredits: 0 }) })).toMatchObject({ kind: 'weekly' });
    expect(pick({ weekly: weekly(1, { giftCredits: 0 }), level: level(23, { remaining: 2, giftCredits: 0 }) })).toMatchObject({ kind: 'level' });
  });

  it('a prize anywhere beats a nearer goal without one (order 1 before 3)', () => {
    expect(pick({ weekly: weekly(2, { giftCredits: 0 }), level: level(8, { remaining: 17, giftCredits: 2 }) })).toMatchObject({ kind: 'level', prize: 2 });
  });
});

describe('pickNextReward: 4. the top level, 5. the next medal, 6. invite', () => {
  it('at the top level with nothing else: a thank-you with the next medal as the goal', () => {
    const medals = medalsFor(130);
    expect(pick({ level: level(130, null), medals })).toEqual({ kind: 'top', medal: { medal: 250, cases: 130, remaining: 120 } });
  });

  it('at the top level with every medal: the thank-you has no goal', () => {
    expect(pick({ level: level(1200, null), medals: medalsFor(1200) })).toEqual({ kind: 'top', medal: null });
  });

  it('without levels, the next medal', () => {
    expect(pick({ medals: medalsFor(8) })).toEqual({ kind: 'medal', medal: 10, cases: 8, remaining: 2 });
    expect(pick({ medals: medalsFor(0) })).toEqual({ kind: 'medal', medal: 1, cases: 0, remaining: 1 });
  });

  it('a medal is next when the level has no next step but is not the top (it cannot happen) and a goal without a prize still comes first', () => {
    expect(pick({ medals: medalsFor(8), level: level(8, { remaining: 17, giftCredits: 0 }) })).toMatchObject({ kind: 'level', prize: null });
  });

  it('invite a colleague when nothing else is left and invites are on', () => {
    expect(pick({ invite: { credits: 2 } })).toEqual({ kind: 'invite', prize: 2 });
    expect(pick({ medals: medalsFor(1000), invite: { credits: 2 } })).toEqual({ kind: 'invite', prize: 2 });
    expect(pick({ invite: { credits: 0 } })).toBeNull();
  });

  it('nothing at all gives null', () => {
    expect(pick()).toBeNull();
    expect(pick({ medals: medalsFor(1000) })).toBeNull();
  });

  it('a medal comes before the invite', () => {
    expect(pick({ medals: medalsFor(5), invite: { credits: 2 } })).toMatchObject({ kind: 'medal', medal: 10 });
  });
});

describe('visibleMedals: the last reached and the next two', () => {
  it('shows [last reached, next, next]', () => {
    expect(visibleMedals(medalsFor(60)).map((m) => m.n)).toEqual([50, 100, 250]);
    expect(visibleMedals(medalsFor(1)).map((m) => m.n)).toEqual([1, 10, 25]);
  });
  it('the first three when none is reached yet, and the last three at the end', () => {
    expect(visibleMedals(medalsFor(0)).map((m) => m.n)).toEqual([1, 10, 25]);
    expect(visibleMedals(medalsFor(600)).map((m) => m.n)).toEqual([250, 500, 1000]);
    expect(visibleMedals(medalsFor(1000)).map((m) => m.n)).toEqual([250, 500, 1000]);
  });
});

describe('rewardTexts: the ring numbers and the one-line phone row', () => {
  // A tiny translator: the key and its values, so the test sees what is asked for without the wording.
  const t = ((key: string, o?: Record<string, unknown>) => `${key}${o ? JSON.stringify(o) : ''}`) as never;
  it('a level: ring cases / goal, a prize line, and a row with the free cases', () => {
    const texts = rewardTexts(t, pick({ level: level(22, { remaining: 3, giftCredits: 2 }) }))!;
    expect(texts.ring).toEqual({ value: 22, max: 25, unit: 'cases' });
    expect(texts.hasPrize).toBe(true);
    expect(texts.almost).toBe(true);
    expect(texts.headline).toContain('rewards.next.level');
    expect(texts.row).toContain('rewards.row.level');
    expect(texts.row).toContain('rewards.row.free');
  });

  it('no prize: the line says what is unlocked, and the row has no free cases', () => {
    const texts = rewardTexts(t, pick({ level: level(10, { remaining: 15, giftCredits: 0 }) }))!;
    expect(texts.hasPrize).toBe(false);
    expect(texts.prize).toContain('rewards.unlocks');
    expect(texts.row).not.toContain('free');
    expect(texts.almost).toBe(false);
  });

  it('a streak: the ring counts weeks, one short of complete', () => {
    expect(rewardTexts(t, pick({ streak: streak() }))!.ring).toEqual({ value: 3, max: 4, unit: 'weeks' });
  });

  it('an invite has no ring to count, and nothing returns null', () => {
    expect(rewardTexts(t, pick({ invite: { credits: 2 } }))!.ring).toBeNull();
    expect(rewardTexts(t, null)).toBeNull();
  });
});
