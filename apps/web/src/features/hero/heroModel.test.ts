import { userTimeZone } from '@/lib/dates';
import { describe, expect, it } from 'vitest';
import { creditsOf, nextChargeSource, rewardWeek, rewardWeekStart, type LevelInfo, type LicenceClaims, type LicenceRewards } from '@casecapture/shared';
import { standingFromLicence } from '@/features/billing/logic';
import { effectiveWalletBalance } from '@/features/sync/wallet';
import { EXPORT_MILESTONES } from '@/features/engagement/celebrate';
import { buildHeroModel, isLowBalance, medalsFor, MEDALS, streakGiftProgress, weekView, type HeroInput, type SourceId } from './heroModel';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 2, 12);

interface Scenario {
  /** Free trial (limit, used) — or a plan. */
  trial?: { limit: number; used: number };
  plan?: { limit: number | null; used: number; bonus?: number; endsInDays?: number };
  balance?: number;
  price?: number;
  pending?: number;
  creditsEnabled?: boolean | null;
  level?: LevelInfo | null;
  levelsOn?: boolean;
  celebrations?: boolean;
  nextPlan?: { name: string; startsAt: string } | null;
  giftsEarned?: number | null;
  streak?: { weeks: number; doneThisWeek: boolean };
  casesCount?: number;
  negative?: boolean;
  rewards?: LicenceRewards | null;
  streakRule?: HeroInput['streakRule'];
  weeklyRule?: HeroInput['weeklyRule'];
  invite?: HeroInput['invite'];
  now?: number;
}

function claimsFor(s: Scenario): LicenceClaims {
  const plan = s.plan;
  const trial = s.trial ?? { limit: 3, used: 0 };
  return {
    v: 2,
    sub: 'u',
    name: 'Dr',
    plan: plan ? { id: 'pro', name: 'Pro', billing: 'monthly' } : { id: 'trial', name: 'Free trial', billing: null },
    features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: plan
      ? { monthlyLimit: plan.limit, usedThisPeriod: plan.used, periodStart: NOW - 10 * DAY, periodEnd: NOW + 20 * DAY, bonusRemaining: plan.bonus ?? 0, trialLimit: 3, trialUsed: 3, isTrial: false }
      : { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: trial.limit, trialUsed: trial.used, isTrial: true },
    subscriptionEnd: plan ? NOW + (plan.endsInDays ?? 20) * DAY : null,
    countRule: 'export',
    wallet: s.creditsEnabled === null ? undefined : { balance: s.balance ?? 0, pricePerCase: s.price ?? 500, enabled: s.creditsEnabled ?? true },
    offlineUntil: NOW + DAY,
    serverTime: NOW,
    iat: 0,
    exp: 0,
  };
}

function run(s: Scenario) {
  const claims = claimsFor(s);
  const pending = s.pending ?? 0;
  const standing = standingFromLicence(claims, pending, NOW);
  const balance = effectiveWalletBalance(claims, pending, NOW);
  const negative = s.negative ?? (balance !== null && balance < 0);
  const credits = balance === null || negative ? 0 : creditsOf(balance, s.price ?? 500);
  const input: HeroInput = {
    standing,
    pending,
    nextPlan: s.nextPlan ?? null,
    credits,
    negativeBalance: negative,
    creditsEnabled: s.creditsEnabled === undefined ? true : s.creditsEnabled,
    level: s.level ?? null,
    levelsOn: s.levelsOn ?? true,
    celebrations: s.celebrations ?? true,
    lang: 'en',
    giftsEarned: s.giftsEarned ?? null,
    streak: s.streak ?? { weeks: 0, doneThisWeek: false },
    casesCount: s.casesCount ?? 0,
    now: s.now ?? NOW,
    rewards: s.rewards ?? null,
    streakRule: s.streakRule ?? null,
    weeklyRule: s.weeklyRule ?? null,
    invite: s.invite ?? null,
  };
  return { model: buildHeroModel(input)!, claims, pending, input };
}

const source = (m: ReturnType<typeof run>['model'], id: SourceId) => m.sources.find((b) => b.id === id);
const ids = (m: ReturnType<typeof run>['model']) => m.sources.map((b) => b.id);

describe('free trial dentists', () => {
  it('trial with cases left and no credits: one source, the next case uses it', () => {
    const { model } = run({ trial: { limit: 3, used: 1 }, creditsEnabled: false });
    expect(ids(model)).toEqual(['trial']);
    expect(source(model, 'trial')).toMatchObject({ left: 2, max: 3, tone: 'normal', isNext: true, showOf: true });
    expect(model.total).toBe(2);
    expect(model.totalTone).toBe('normal');
    expect(model.next).toBe('trial');
    expect(model.notices).toEqual([]);
  });

  it('trial with credits: free cases first, then the wallet; the total adds them', () => {
    const { model } = run({ trial: { limit: 3, used: 1 }, balance: 6000 });
    expect(ids(model)).toEqual(['trial', 'credits']);
    expect(source(model, 'credits')).toMatchObject({ left: 12, isNext: false });
    expect(model.total).toBe(14);
    expect(model.next).toBe('trial');
  });

  it('one free case left is amber', () => {
    const { model } = run({ trial: { limit: 3, used: 2 }, creditsEnabled: false });
    expect(source(model, 'trial')).toMatchObject({ left: 1, tone: 'low' });
    expect(model.totalTone).toBe('low');
  });

  it('trial used up with credits: the wallet is next and the balance is the credits', () => {
    const { model } = run({ trial: { limit: 3, used: 3 }, balance: 6000 });
    expect(source(model, 'trial')).toMatchObject({ left: 0, tone: 'empty', isNext: false });
    expect(model.next).toBe('credits');
    expect(source(model, 'credits')!.isNext).toBe(true);
    expect(model.total).toBe(12);
    expect(model.notices).toEqual([]);
  });

  it('trial used up and an empty wallet: nothing covers the next case, the balance is zero and amber', () => {
    const { model } = run({ trial: { limit: 3, used: 3 }, balance: 0 });
    expect(model.next).toBeNull();
    expect(model.total).toBe(0);
    expect(model.totalTone).toBe('empty');
    expect(model.notices).toContainEqual({ kind: 'nothingNext' });
    expect(source(model, 'credits')).toMatchObject({ left: 0, tone: 'empty' });
    expect(model.sources.some((b) => b.isNext)).toBe(false);
  });
});

describe('subscribers', () => {
  it('a plan with cases left: the plan source with its end date, then credits', () => {
    const { model } = run({ plan: { limit: 15, used: 6, endsInDays: 20 }, balance: 1500 });
    expect(ids(model)).toEqual(['plan', 'credits']);
    expect(source(model, 'plan')).toMatchObject({ left: 9, max: 15, tone: 'normal', isNext: true });
    expect(source(model, 'plan')!.endsAt).toBe(new Date(NOW + 20 * DAY).toISOString());
    expect(model.total).toBe(9 + 3);
  });

  it('exactly one case left is amber', () => {
    const { model } = run({ plan: { limit: 5, used: 4 }, creditsEnabled: false });
    expect(source(model, 'plan')).toMatchObject({ left: 1, tone: 'low', isNext: true });
    expect(model.total).toBe(1);
    expect(model.totalTone).toBe('low');
  });

  it('used up with credits: the wallet is next (the owner example: 0 of 5 left, 12 credits)', () => {
    const { model } = run({ plan: { limit: 5, used: 5 }, balance: 6000 });
    expect(source(model, 'plan')).toMatchObject({ left: 0, tone: 'empty', isNext: false });
    expect(source(model, 'credits')).toMatchObject({ left: 12, isNext: true });
    expect(model.total).toBe(12);
    expect(model.totalTone).toBe('normal');
    expect(model.next).toBe('credits');
  });

  it('used up with nothing else: nothing covers the next case', () => {
    const { model } = run({ plan: { limit: 5, used: 5 }, balance: 0 });
    expect(model.next).toBeNull();
    expect(model.total).toBe(0);
    expect(model.totalTone).toBe('empty');
    expect(model.notices[0]).toEqual({ kind: 'nothingNext' });
  });

  it('an unlimited plan: the total says unlimited, the tone is never amber, credits still count in the line', () => {
    const { model } = run({ plan: { limit: null, used: 40 }, balance: 1000 });
    expect(source(model, 'plan')).toMatchObject({ unlimited: true, left: null, max: null, tone: 'normal', isNext: true, showOf: false });
    expect(model.total).toBe('unlimited');
    expect(model.totalTone).toBe('normal');
    expect(source(model, 'credits')).toMatchObject({ left: 2, isNext: false });
  });

  it('keeps the queued plan notice', () => {
    const { model } = run({ plan: { limit: 15, used: 2 }, creditsEnabled: false, nextPlan: { name: 'Pro Plus', startsAt: '2026-11-01T00:00:00.000Z' } });
    expect(model.notices).toEqual([{ kind: 'nextPlan', name: 'Pro Plus', startsAt: '2026-11-01T00:00:00.000Z' }]);
  });

  it('extra-case pack cases come between the plan and the credits, and only while there are some', () => {
    const withPack = run({ plan: { limit: 5, used: 5, bonus: 3 }, balance: 2500 });
    expect(ids(withPack.model)).toEqual(['plan', 'pack', 'credits']);
    expect(source(withPack.model, 'plan')).toMatchObject({ isNext: false });
    expect(source(withPack.model, 'pack')).toMatchObject({ left: 3, max: null, showOf: false, isNext: true });
    expect(withPack.model.total).toBe(3 + 5);
    expect(withPack.model.next).toBe('pack');
    // The plan still has cases: the pack waits.
    const planFirst = run({ plan: { limit: 5, used: 1, bonus: 3 }, balance: 0 });
    expect(planFirst.model.next).toBe('plan');
    expect(source(planFirst.model, 'pack')!.isNext).toBe(false);
    // No pack cases: no pack source. An unlimited plan never reaches them either.
    expect(ids(run({ plan: { limit: 5, used: 1, bonus: 0 } }).model)).not.toContain('pack');
    expect(ids(run({ plan: { limit: null, used: 1, bonus: 4 } }).model)).not.toContain('pack');
  });

  it('cases counted on this device but not yet on the card are taken off the right source', () => {
    const { model } = run({ plan: { limit: 5, used: 4, bonus: 2 }, balance: 0, pending: 2 });
    expect(source(model, 'plan')!.left).toBe(0);
    expect(source(model, 'pack')!.left).toBe(1);
  });
});

describe('credits', () => {
  it('the owner switch off hides the source when the wallet is empty, but a balance that can still be spent stays', () => {
    expect(ids(run({ plan: { limit: 5, used: 1 }, creditsEnabled: false, balance: 0 }).model)).toEqual(['plan']);
    const spendable = run({ plan: { limit: 5, used: 5 }, creditsEnabled: false, balance: 1500 }).model;
    expect(source(spendable, 'credits')).toMatchObject({ left: 3, isNext: true });
    expect(spendable.total).toBe(3);
    // With credits off the nothing-covers notice is still one notice (the chooser decides what is offered).
    const nothing = run({ plan: { limit: 5, used: 5 }, creditsEnabled: false, balance: 0 }).model;
    expect(nothing.notices).toEqual([{ kind: 'nothingNext' }]);
  });

  it('an old licence card without a wallet shows the plan only', () => {
    const { model } = run({ plan: { limit: 5, used: 2 }, creditsEnabled: null });
    expect(ids(model)).toEqual(['plan']);
    expect(model.total).toBe(3);
  });

  it('a negative balance counts as no credits and says so', () => {
    const { model } = run({ plan: { limit: 5, used: 5 }, balance: -700 });
    expect(source(model, 'credits')).toMatchObject({ left: 0, tone: 'empty' });
    expect(model.notices.map((n) => n.kind)).toEqual(['nothingNext', 'negative']);
    expect(model.total).toBe(0);
    expect(model.totalTone).toBe('empty');
  });

  it('exactly one credit is amber, and so is a balance of one', () => {
    const { model } = run({ plan: { limit: 5, used: 5 }, balance: 500 });
    expect(source(model, 'credits')).toMatchObject({ left: 1, tone: 'low' });
    expect(model.total).toBe(1);
    expect(model.totalTone).toBe('low');
  });
});

describe('the next case uses the same source as nextChargeSource', () => {
  // The server calls the pack source "bonus" and the credits' "wallet".
  const toSource = (s: string | null): SourceId | null => (s === 'bonus' ? 'pack' : s === 'wallet' ? 'credits' : (s as SourceId | null));

  it('for every combination of trial / plan / pack / credits / pending cases', () => {
    const scenarios: Scenario[] = [];
    for (const used of [0, 1, 2, 3]) for (const balance of [0, 500, 1500]) for (const pending of [0, 1, 2, 5]) scenarios.push({ trial: { limit: 3, used }, balance, pending });
    for (const limit of [null, 1, 5]) {
      for (const used of [0, 4, 5, 9]) {
        for (const bonus of [0, 2]) {
          for (const balance of [0, 500, 1000]) {
            for (const pending of [0, 1, 3, 7]) scenarios.push({ plan: { limit, used, bonus }, balance, pending });
          }
        }
      }
    }
    let checked = 0;
    for (const s of scenarios) {
      const { model, claims, pending } = run(s);
      const expected = toSource(nextChargeSource(claims, pending, NOW).source);
      expect(model.next, JSON.stringify(s)).toBe(expected);
      expect(model.sources.filter((b) => b.isNext).map((b) => b.id), JSON.stringify(s)).toEqual(expected ? [expected] : []);
      expect(model.notices.some((n) => n.kind === 'nothingNext'), JSON.stringify(s)).toBe(expected === null);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('the total is the sum of what every source has left', () => {
    for (const s of [
      { trial: { limit: 3, used: 1 }, balance: 1000 },
      { plan: { limit: 10, used: 3, bonus: 4 }, balance: 1500 },
      { plan: { limit: 10, used: 10, bonus: 4 }, balance: 0 },
    ] satisfies Scenario[]) {
      const { model } = run(s);
      expect(model.total).toBe(model.sources.reduce((n, b) => n + (b.left ?? 0), 0));
    }
  });

  it('the balance is amber at exactly one and at zero, never otherwise, and never for an unlimited plan', () => {
    for (const [total, tone] of [
      [0, 'empty'],
      [1, 'low'],
      [2, 'normal'],
      [12, 'normal'],
    ] as const) {
      const { model } = run({ plan: { limit: 100, used: 100 }, balance: total * 500 });
      expect(model.total).toBe(total);
      expect(model.totalTone).toBe(tone);
    }
    expect(run({ plan: { limit: null, used: 0 }, balance: 0 }).model.totalTone).toBe('normal');
  });
});

describe('the quiet line under the balance (what the sources are, in the order they are used)', () => {
  it('the owner example: the plan is used up and the wallet covers it: "Plan 0 of 5", when it ends, then the credits', () => {
    const { model } = run({ plan: { limit: 5, used: 5, endsInDays: 20 }, balance: 6000 });
    expect(model.detail).toEqual([
      { kind: 'plan', left: 0, max: 5, endsAt: new Date(NOW + 20 * DAY).toISOString(), renews: false },
      { kind: 'credits', left: 12 },
    ]);
  });

  it('says "renews" only when a renewal is already queued (a plan does not renew by itself)', () => {
    const queued = run({ plan: { limit: 5, used: 5 }, balance: 0, nextPlan: { name: 'Pro', startsAt: '2026-11-01T00:00:00.000Z' } }).model;
    expect(queued.detail[0]).toMatchObject({ kind: 'plan', renews: true });
    expect(run({ plan: { limit: 5, used: 5 }, balance: 0 }).model.detail[0]).toMatchObject({ kind: 'plan', renews: false });
  });

  it('a free trial: the free cases, then the credits (even at zero while the wallet is on)', () => {
    expect(run({ trial: { limit: 3, used: 2 }, balance: 0 }).model.detail).toEqual([
      { kind: 'trial', left: 1, max: 3 },
      { kind: 'credits', left: 0 },
    ]);
  });

  it('with the wallet off and empty there is no credits part', () => {
    expect(run({ trial: { limit: 3, used: 1 }, creditsEnabled: false }).model.detail).toEqual([{ kind: 'trial', left: 2, max: 3 }]);
    expect(run({ plan: { limit: 5, used: 1 }, creditsEnabled: null }).model.detail.map((p) => p.kind)).toEqual(['plan']);
  });

  it('extra cases are in the line only while there are some, between the plan and the credits', () => {
    expect(run({ plan: { limit: 5, used: 5, bonus: 3 }, balance: 2500 }).model.detail.map((p) => p.kind)).toEqual(['plan', 'pack', 'credits']);
    // All of them spent on this device: the pack is not worth a mention.
    expect(run({ plan: { limit: 5, used: 5, bonus: 2 }, balance: 0, pending: 2 }).model.detail.map((p) => p.kind)).toEqual(['plan', 'credits']);
  });

  it('an unlimited plan is "Unlimited plan" with its end date, and the credits still follow', () => {
    const { model } = run({ plan: { limit: null, used: 9, endsInDays: 20 }, balance: 1000 });
    expect(model.detail).toEqual([{ kind: 'unlimited', endsAt: new Date(NOW + 20 * DAY).toISOString(), renews: false }, { kind: 'credits', left: 2 }]);
  });

  it('a negative balance reads as zero credits', () => {
    expect(run({ plan: { limit: 5, used: 5 }, balance: -700 }).model.detail.at(-1)).toEqual({ kind: 'credits', left: 0 });
  });
});

describe('level, gifts, streak and medals', () => {
  const silver: LevelInfo = { id: 'silver', name: { en: 'Silver', ar: 'فضي' }, cases: 8, next: { id: 'gold', name: { en: 'Gold', ar: 'ذهبي' }, minCases: 25, giftCredits: 2 } };
  const gold: LevelInfo = { id: 'gold', name: { en: 'Gold', ar: 'ذهبي' }, cases: 130, next: null };

  it('the level bar comes from levelProgress and is hidden when the owner switched levels off', () => {
    const on = run({ plan: { limit: 5, used: 1 }, level: silver }).model;
    expect(on.level).toMatchObject({ id: 'silver', name: 'Silver', cases: 8, pct: 32, next: { name: 'Gold', remaining: 17, giftCredits: 2, minCases: 25 } });
    expect(run({ plan: { limit: 5, used: 1 }, level: silver, levelsOn: false }).model.level).toBeNull();
    expect(run({ plan: { limit: 5, used: 1 }, level: null }).model.level).toBeNull();
  });

  it('the top level has no next step', () => {
    expect(run({ plan: { limit: 5, used: 1 }, level: gold }).model.level).toMatchObject({ id: 'gold', next: null, pct: 100 });
  });

  it('medals count the server tally when there is a level, else the exported cases on this device', () => {
    const withLevel = run({ plan: { limit: 5, used: 1 }, level: silver, casesCount: 60 }).model;
    expect(withLevel.badges!.filter((m) => m.reached).map((m) => m.n)).toEqual([1]);
    const noLevel = run({ plan: { limit: 5, used: 1 }, level: null, casesCount: 60 }).model;
    expect(noLevel.badges!.filter((m) => m.reached).map((m) => m.n)).toEqual([1, 10, 25, 50]);
    // The server tally counts even when the owner hid the level bar.
    expect(run({ plan: { limit: 5, used: 1 }, level: gold, levelsOn: false }).model.badges!.filter((m) => m.reached).map((m) => m.n)).toEqual([1, 10, 25, 50, 100]);
  });

  it('medalsFor marks the latest reached medal and how far the rest are', () => {
    expect(MEDALS).toEqual([1, 10, 25, 50, 100, 250, 500, 1000]);
    expect(medalsFor(0).map((m) => m.reached)).toEqual(Array(8).fill(false));
    expect(medalsFor(0).some((m) => m.latest)).toBe(false);
    const m = medalsFor(8);
    expect(m.find((x) => x.latest)!.n).toBe(1);
    expect(m.find((x) => x.n === 10)).toMatchObject({ reached: false, remaining: 2 });
    expect(medalsFor(25).find((x) => x.latest)!.n).toBe(25);
    expect(medalsFor(250).map((x) => x.latest)).toEqual([false, false, false, false, false, true, false, false]);
    // The medals go up to 1000 cases.
    expect(medalsFor(999).find((x) => x.latest)!.n).toBe(500);
    expect(medalsFor(1000).every((x) => x.reached)).toBe(true);
    expect(medalsFor(1000).find((x) => x.latest)!.n).toBe(1000);
    expect(medalsFor(2500).filter((x) => x.latest)).toHaveLength(1);
    expect(medalsFor(300).find((x) => x.n === 500)).toMatchObject({ reached: false, remaining: 200 });
  });

  it('the medals agree with the export celebrations', () => {
    expect(MEDALS.slice(1)).toEqual([...EXPORT_MILESTONES]);
  });

  it('streak and medals hide when the owner switched celebrations off', () => {
    const off = run({ plan: { limit: 5, used: 1 }, celebrations: false, streak: { weeks: 3, doneThisWeek: true }, level: silver }).model;
    expect(off.streak).toBeNull();
    expect(off.badges).toBeNull();
    expect(off.level).not.toBeNull();
    const on = run({ plan: { limit: 5, used: 1 }, streak: { weeks: 3, doneThisWeek: false } }).model;
    expect(on.streak).toEqual({ weeks: 3, doneThisWeek: false, gift: null });
    expect(run({ plan: { limit: 5, used: 1 }, streak: { weeks: 0, doneThisWeek: false } }).model.streak).toBeNull();
  });

  it('gift cases earned are a number of their own for the rewards box; none or unknown is null', () => {
    expect(run({ plan: { limit: 5, used: 1 }, giftsEarned: 4 }).model.giftsEarned).toBe(4);
    expect(run({ plan: { limit: 5, used: 1 }, giftsEarned: 0 }).model.giftsEarned).toBeNull();
    expect(run({ plan: { limit: 5, used: 1 }, giftsEarned: null }).model.giftsEarned).toBeNull();
    expect(run({ plan: { limit: 5, used: 1 }, giftsEarned: 4 }).model.sources.every((b) => !('gifts' in b))).toBe(true);
  });

  it('"almost there" is 3 cases or fewer to the next level, and never at the top or at 0 left', () => {
    const at = (cases: number): LevelInfo => ({ ...silver, cases });
    const almost = (cases: number) => run({ plan: { limit: 5, used: 1 }, level: at(cases) }).model.level!.almost;
    expect(almost(8)).toBe(false);
    expect(almost(21)).toBe(false); // 4 to go
    expect(almost(22)).toBe(true); // 3 to go
    expect(almost(24)).toBe(true); // 1 to go
    expect(almost(25)).toBe(false); // reached (the server would already have moved the level)
    expect(run({ plan: { limit: 5, used: 1 }, level: gold }).model.level!.almost).toBe(false);
  });

  it('is null while the standing is not known', () => {
    const { input } = run({ plan: { limit: 5, used: 1 } });
    expect(buildHeroModel({ ...input, standing: null })).toBeNull();
  });
});

describe('a renewal that is already queued', () => {
  const queued = { name: 'Pro Plus', startsAt: new Date(NOW + 4 * DAY).toISOString() };

  it('shows the notice with the start date and leaves the balance exactly as it was', () => {
    const open = run({ plan: { limit: 15, used: 2, endsInDays: 3 }, creditsEnabled: false }).model;
    expect(open.notices).toEqual([]);
    const waiting = run({ plan: { limit: 15, used: 2, endsInDays: 3 }, creditsEnabled: false, nextPlan: queued }).model;
    expect(waiting.notices).toEqual([{ kind: 'nextPlan', name: 'Pro Plus', startsAt: queued.startsAt }]);
    expect(waiting.total).toBe(open.total);
    expect(waiting.next).toBe(open.next);
  });
});

describe('what the "Your case balance" pop-up reads from the plan source', () => {
  it('the plan source carries its name and that it resets monthly', () => {
    const { model } = run({ plan: { limit: 5, used: 5 }, balance: 6000 });
    expect(source(model, 'plan')).toMatchObject({ planName: 'Pro', period: 'month' });
    expect(source(model, 'credits')).toMatchObject({ planName: '', period: 'month' });
  });

  it('a yearly pool and a localized plan name come through (the name in the dentist\'s language)', () => {
    const { input } = run({ plan: { limit: 180, used: 100 } });
    const named = buildHeroModel({ ...input, lang: 'ar', standing: { ...input.standing!, period: 'year', planName: { en: 'Yearly', ar: 'سنوية' } } })!;
    expect(source(named, 'plan')).toMatchObject({ planName: 'سنوية', period: 'year', left: 80, max: 180 });
  });
});

/** A licence card's rewards block, signed in the reward week of NOW unless said otherwise. */
const WEEK = rewardWeek(NOW, userTimeZone());
interface RewardsOver {
  weekly?: Partial<LicenceRewards['weekly']>;
  streak?: Partial<LicenceRewards['streak']>;
  giftsEarned?: number;
  recent?: LicenceRewards['recent'];
}
const rewardsOf = (over: RewardsOver = {}): LicenceRewards => ({
  week: WEEK,
  giftsEarned: over.giftsEarned ?? 0,
  recent: over.recent ?? [],
  weekly: { cases: 0, rewarded: false, ...over.weekly },
  streak: { weeks: 0, lastWeek: null, lastGiftWeek: null, ...over.streak },
});

describe('the weekly goal and the streak from the licence card', () => {
  const plan = { limit: 5, used: 1 } as const;
  const weeklyRule = { enabled: true, cases: 3, giftCredits: 1 };
  const streakRule = { enabled: true, everyWeeks: 4, giftCredits: 1 };

  it('uses the server count when the card has it, and this device\'s own streak when it does not', () => {
    const device = { weeks: 5, doneThisWeek: true };
    // No rewards on the card (an older server, or the first run offline): the device streak, no weekly goal, no gift.
    const old = run({ plan, streak: device, streakRule, weeklyRule }).model;
    expect(old.streak).toEqual({ weeks: 5, doneThisWeek: true, gift: null });
    expect(old.weekly).toBeNull();
    // With rewards: the server's count wins (it counts new paid cases only), and the device streak is ignored.
    const server = run({ plan, streak: device, streakRule, weeklyRule, rewards: rewardsOf({ weekly: { cases: 2 }, streak: { weeks: 2, lastWeek: WEEK } }) }).model;
    expect(server.streak).toMatchObject({ weeks: 2, doneThisWeek: true });
    expect(server.weekly).toEqual({ cases: 2, goal: 3, giftCredits: 1, rewarded: false });
  });

  it('shows a streak row for a dentist at 0 weeks once the server count is there (to start one), but not from the device count', () => {
    expect(run({ plan, rewards: rewardsOf() }).model.streak).toEqual({ weeks: 0, doneThisWeek: false, gift: null });
    expect(run({ plan, streak: { weeks: 0, doneThisWeek: false } }).model.streak).toBeNull();
  });

  it('streak and weekly goal switched off by the owner, or celebrations off, are hidden; an old cached config (no rules) keeps the streak and shows no goal', () => {
    const rewards = rewardsOf({ weekly: { cases: 1 }, streak: { weeks: 1, lastWeek: WEEK } });
    expect(run({ plan, rewards, streakRule: { ...streakRule, enabled: false }, weeklyRule: { ...weeklyRule, enabled: false } }).model).toMatchObject({ streak: null, weekly: null });
    expect(run({ plan, rewards, streakRule, weeklyRule, celebrations: false }).model).toMatchObject({ streak: null, weekly: null });
    const cached = run({ plan, rewards }).model;
    expect(cached.streak).toMatchObject({ weeks: 1, gift: null });
    expect(cached.weekly).toBeNull();
  });

  describe('a week that began after the card was signed (offline rollover)', () => {
    const NEXT_WEEK = NOW + 7 * DAY;
    it('shows this week as 0 cases and not done', () => {
      const rewards = rewardsOf({ weekly: { cases: 3, rewarded: true }, streak: { weeks: 2, lastWeek: WEEK } });
      const m = run({ plan, rewards, weeklyRule, streakRule, now: NEXT_WEEK }).model;
      expect(m.weekly).toEqual({ cases: 0, goal: 3, giftCredits: 1, rewarded: false });
      expect(m.streak).toMatchObject({ doneThisWeek: false });
    });

    it('keeps the streak alive only when the last counted week is the week before this one', () => {
      const alive = rewardsOf({ streak: { weeks: 2, lastWeek: WEEK } });
      expect(run({ plan, rewards: alive, now: NEXT_WEEK }).model.streak).toMatchObject({ weeks: 2, doneThisWeek: false });
      const dead = rewardsOf({ streak: { weeks: 2, lastWeek: WEEK - 1 } });
      expect(run({ plan, rewards: dead, now: NEXT_WEEK }).model.streak).toMatchObject({ weeks: 0 });
      // Two weeks later nothing is alive any more.
      expect(run({ plan, rewards: alive, now: NOW + 14 * DAY }).model.streak).toMatchObject({ weeks: 0 });
      // The same week as the card: untouched.
      expect(run({ plan, rewards: alive }).model.streak).toMatchObject({ weeks: 2 });
    });

    it('weekView reads the week from the clock, edge to edge (Saturday 00:00 on the dentist clock starts the new week)', () => {
      const r = rewardsOf({ weekly: { cases: 2 }, streak: { weeks: 1, lastWeek: WEEK } });
      const start = rewardWeekStart(WEEK + 1, userTimeZone());
      expect(weekView(r, start - 1)).toMatchObject({ cases: 2, doneThisWeek: true });
      expect(weekView(r, start)).toMatchObject({ cases: 0, doneThisWeek: false, weeks: 1 });
    });
  });

  describe('the streak gift', () => {
    const view = (over: RewardsOver) => weekView(rewardsOf(over), NOW);
    it('counts only the weeks after the last gift, and says when ONE case this week earns it', () => {
      // 3 weeks in a row ending last week, this week not done: one case completes 4.
      const waiting = streakGiftProgress(view({ streak: { weeks: 3, lastWeek: WEEK - 1 } }), { everyWeeks: 4, giftCredits: 1 });
      expect(waiting).toEqual({ everyWeeks: 4, giftCredits: 1, toGift: 1, earnsNow: true });
      // 3 weeks counted with this one already done: one more WEEK completes 4 (so a case this week is not the answer).
      const done = streakGiftProgress(view({ weekly: { cases: 1 }, streak: { weeks: 3, lastWeek: WEEK } }), { everyWeeks: 4, giftCredits: 1 });
      expect(done).toMatchObject({ toGift: 1, earnsNow: false });
      // A gift was paid two weeks ago: only the weeks after it count.
      const after = streakGiftProgress(view({ weekly: { cases: 1 }, streak: { weeks: 6, lastWeek: WEEK, lastGiftWeek: WEEK - 2 } }), { everyWeeks: 4, giftCredits: 1 });
      expect(after).toMatchObject({ toGift: 2, earnsNow: false });
      // A fresh streak: 4 weeks to go, 3 once this week is done.
      expect(streakGiftProgress(view({}), { everyWeeks: 4, giftCredits: 1 })).toMatchObject({ toGift: 4, earnsNow: false });
      expect(streakGiftProgress(view({ weekly: { cases: 1 }, streak: { weeks: 1, lastWeek: WEEK } }), { everyWeeks: 4, giftCredits: 1 })).toMatchObject({ toGift: 3, earnsNow: false });
    });

    it('is in the model only while the gift is above 0 and on', () => {
      const rewards = rewardsOf({ streak: { weeks: 3, lastWeek: WEEK - 1 } });
      expect(run({ plan, rewards, streakRule }).model.streak!.gift).toMatchObject({ earnsNow: true, giftCredits: 1 });
      expect(run({ plan, rewards, streakRule: { ...streakRule, giftCredits: 0 } }).model.streak!.gift).toBeNull();
      expect(run({ plan, rewards, streakRule: { ...streakRule, enabled: false } }).model.streak).toBeNull();
    });
  });

  it('gifts earned fall back to the card\'s count when the wallet has not been loaded', () => {
    const rewards = rewardsOf({ giftsEarned: 9 });
    expect(run({ plan, rewards }).model.giftsEarned).toBe(9);
    expect(run({ plan, rewards, giftsEarned: 4 }).model.giftsEarned).toBe(4); // the live wallet answer wins
    expect(run({ plan, rewards: rewardsOf({ giftsEarned: 0 }) }).model.giftsEarned).toBeNull();
  });

  it('puts the picker\'s answer in the model', () => {
    const silver: LevelInfo = { id: 'bronze', name: { en: 'Bronze', ar: 'برونزي' }, cases: 22, next: { id: 'silver', name: { en: 'Silver', ar: 'فضي' }, minCases: 25, giftCredits: 2 } };
    expect(run({ plan, level: silver }).model.nextReward).toEqual({ kind: 'level', name: 'Silver', cases: 22, goal: 25, remaining: 3, prize: 2 });
    expect(run({ plan, level: null, celebrations: false }).model.nextReward).toBeNull();
    // The invitation is the last thing the card points at, and only while celebrations are on (off = a quiet box; the chip is in the top row anyway).
    expect(run({ plan, level: null, invite: { credits: 2 }, celebrations: false }).model.nextReward).toBeNull();
    expect(run({ plan, level: null, invite: { credits: 2 }, casesCount: 1200 }).model.nextReward).toEqual({ kind: 'invite', prize: 2 });
    expect(run({ plan, level: null, invite: { credits: 2 }, casesCount: 5 }).model.nextReward).toMatchObject({ kind: 'medal', medal: 10 });
  });
});

describe('isLowBalance (the wide balance card moves Invite up)', () => {
  it('is true for exactly one case left and for none (the number\'s amber states), also with the free trial', () => {
    expect(isLowBalance(run({ plan: { limit: 5, used: 4 }, creditsEnabled: false }).model)).toBe(true);
    expect(isLowBalance(run({ plan: { limit: 5, used: 5 }, creditsEnabled: false }).model)).toBe(true);
    expect(isLowBalance(run({ trial: { limit: 3, used: 2 }, creditsEnabled: false }).model)).toBe(true);
    expect(isLowBalance(run({ trial: { limit: 3, used: 3 }, creditsEnabled: false }).model)).toBe(true);
  });

  it('is false with two or more cases, counting the credits and the extra cases in the total', () => {
    expect(isLowBalance(run({ plan: { limit: 5, used: 3 }, creditsEnabled: false }).model)).toBe(false);
    expect(isLowBalance(run({ plan: { limit: 5, used: 5 }, balance: 1000 }).model)).toBe(false); // 2 credits
    expect(isLowBalance(run({ plan: { limit: 5, used: 5, bonus: 5 } }).model)).toBe(false);
  });

  it('is never true for an unlimited plan', () => {
    expect(isLowBalance(run({ plan: { limit: null, used: 0 } }).model)).toBe(false);
  });
});

describe('the sharer medal in the model (colleagues who joined from the dentist\'s shares)', () => {
  const rewards = (joined?: number): LicenceRewards => ({
    week: rewardWeek(NOW),
    giftsEarned: 0,
    recent: [],
    weekly: { cases: 0, rewarded: false },
    streak: { weeks: 0, lastWeek: null, lastGiftWeek: null },
    ...(joined === undefined ? {} : { shares: { joined } }),
  });

  it('is the count and the tier reached, read from the licence card', () => {
    expect(run({ plan: { limit: 15, used: 1 }, rewards: rewards(0) }).model.shares).toEqual({ joined: 0, reached: 0, tier: null, next: { id: 'bronze', min: 1, remaining: 1 } });
    expect(run({ plan: { limit: 15, used: 1 }, rewards: rewards(7) }).model.shares).toMatchObject({ joined: 7, reached: 2, tier: { id: 'silver' }, next: { id: 'gold', remaining: 8 } });
  });

  it('is null on a licence card without the number (an older server), with no card, and with celebrations off (the box stays quiet)', () => {
    expect(run({ plan: { limit: 15, used: 1 }, rewards: rewards() }).model.shares ?? null).toBeNull();
    expect(run({ plan: { limit: 15, used: 1 } }).model.shares ?? null).toBeNull();
    expect(run({ plan: { limit: 15, used: 1 }, rewards: rewards(9), celebrations: false }).model.shares ?? null).toBeNull();
  });

  it('adds no gift: the next reward and the gifts earned are what they were without it', () => {
    const without = run({ plan: { limit: 15, used: 1 }, rewards: rewards() }).model;
    const withShares = run({ plan: { limit: 15, used: 1 }, rewards: rewards(40) }).model;
    expect(withShares.nextReward).toEqual(without.nextReward);
    expect(withShares.giftsEarned).toBe(without.giftsEarned);
  });
});
