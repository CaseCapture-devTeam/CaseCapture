import { describe, expect, it } from 'vitest';
import { creditsOf, nextChargeSource, type LevelInfo, type LicenceClaims } from '@casecapture/shared';
import { standingFromLicence } from '@/features/billing/logic';
import { effectiveWalletBalance } from '@/features/sync/wallet';
import { EXPORT_MILESTONES } from '@/features/engagement/celebrate';
import { buildHeroModel, creditsScale, medalsFor, MEDALS, nextCreditsHigh, type BarId, type HeroInput } from './heroModel';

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
  creditsHigh?: number;
  negative?: boolean;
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
    planName: 'Pro',
    nextPlan: s.nextPlan ?? null,
    credits,
    negativeBalance: negative,
    creditsEnabled: s.creditsEnabled === undefined ? true : s.creditsEnabled,
    creditsHigh: s.creditsHigh ?? 0,
    level: s.level ?? null,
    levelsOn: s.levelsOn ?? true,
    celebrations: s.celebrations ?? true,
    lang: 'en',
    giftsEarned: s.giftsEarned ?? null,
    streak: s.streak ?? { weeks: 0, doneThisWeek: false },
    casesCount: s.casesCount ?? 0,
  };
  return { model: buildHeroModel(input)!, claims, pending, input };
}

const bar = (m: ReturnType<typeof run>['model'], id: BarId) => m.bars.find((b) => b.id === id);
const ids = (m: ReturnType<typeof run>['model']) => m.bars.map((b) => b.id);

describe('free trial dentists', () => {
  it('trial with cases left and no credits: one bar, the next case uses it', () => {
    const { model } = run({ trial: { limit: 3, used: 1 }, creditsEnabled: false });
    expect(ids(model)).toEqual(['trial']);
    expect(bar(model, 'trial')).toMatchObject({ left: 2, max: 3, pct: 67, tone: 'normal', isNext: true, showOf: true });
    expect(model.total).toBe(2);
    expect(model.next).toBe('trial');
    expect(model.notices).toEqual([]);
  });

  it('trial with credits: free cases first, then the wallet; the total adds them', () => {
    const { model } = run({ trial: { limit: 3, used: 1 }, balance: 6000 });
    expect(ids(model)).toEqual(['trial', 'credits']);
    expect(bar(model, 'credits')).toMatchObject({ left: 12, isNext: false, action: 'recharge', note: 'neverExpire' });
    expect(model.total).toBe(14);
    expect(model.next).toBe('trial');
  });

  it('one free case left is amber and offers the plans', () => {
    const { model } = run({ trial: { limit: 3, used: 2 }, creditsEnabled: false });
    expect(bar(model, 'trial')).toMatchObject({ left: 1, tone: 'low', action: 'plans' });
  });

  it('trial used up with credits: "finished, now using your credits" and the wallet is next', () => {
    const { model } = run({ trial: { limit: 3, used: 3 }, balance: 6000 });
    expect(bar(model, 'trial')).toMatchObject({ left: 0, tone: 'empty', note: 'trialFinished', followOn: 'credits', isNext: false });
    expect(model.next).toBe('credits');
    expect(bar(model, 'credits')!.isNext).toBe(true);
    expect(model.total).toBe(12);
    expect(model.notices).toEqual([]);
  });

  it('trial used up and an empty wallet: nothing covers the next case, with Recharge and See plans', () => {
    const { model } = run({ trial: { limit: 3, used: 3 }, balance: 0 });
    expect(model.next).toBeNull();
    expect(model.total).toBe(0);
    expect(model.notices).toContainEqual({ kind: 'nothingNext', recharge: true });
    expect(bar(model, 'trial')).toMatchObject({ note: 'trialFinished', followOn: null, action: 'plans' });
    expect(bar(model, 'credits')).toMatchObject({ left: 0, tone: 'empty', note: 'creditsEmpty', action: 'recharge' });
    expect(model.bars.some((b) => b.isNext)).toBe(false);
  });
});

describe('subscribers', () => {
  it('a plan with cases left: plan bar named after the plan, ends date, then credits', () => {
    const { model } = run({ plan: { limit: 15, used: 6, endsInDays: 20 }, balance: 1500 });
    expect(ids(model)).toEqual(['plan', 'credits']);
    expect(bar(model, 'plan')).toMatchObject({ planName: 'Pro', left: 9, max: 15, pct: 60, tone: 'normal', isNext: true, action: null });
    expect(bar(model, 'plan')!.endsAt).toBe(new Date(NOW + 20 * DAY).toISOString());
    expect(model.total).toBe(9 + 3);
  });

  it('exactly one case left is amber and offers Renew', () => {
    const { model } = run({ plan: { limit: 5, used: 4 }, creditsEnabled: false });
    expect(bar(model, 'plan')).toMatchObject({ left: 1, tone: 'low', action: 'renew', isNext: true });
  });

  it('used up with credits: "now using your credits", and the wallet is next (the owner example: 0 of 5 left, 12 credits)', () => {
    const { model } = run({ plan: { limit: 5, used: 5 }, balance: 6000 });
    expect(bar(model, 'plan')).toMatchObject({ left: 0, tone: 'empty', note: 'usedUp', followOn: 'credits', action: 'renew', isNext: false });
    expect(bar(model, 'credits')).toMatchObject({ left: 12, isNext: true });
    expect(model.total).toBe(12);
    expect(model.next).toBe('credits');
  });

  it('used up with nothing else: nothing covers the next case', () => {
    const { model } = run({ plan: { limit: 5, used: 5 }, balance: 0 });
    expect(model.next).toBeNull();
    expect(bar(model, 'plan')).toMatchObject({ note: 'usedUp', followOn: null });
    expect(model.notices[0]).toEqual({ kind: 'nothingNext', recharge: true });
  });

  it('an unlimited plan is a full bar and the total says unlimited, credits still show', () => {
    const { model } = run({ plan: { limit: null, used: 40 }, balance: 1000 });
    expect(bar(model, 'plan')).toMatchObject({ unlimited: true, left: null, max: null, pct: 100, tone: 'normal', note: 'unlimited', isNext: true, showOf: false });
    expect(model.total).toBe('unlimited');
    expect(bar(model, 'credits')).toMatchObject({ left: 2, isNext: false });
  });

  it('a plan ending within a week offers Renew even with cases left', () => {
    expect(bar(run({ plan: { limit: 15, used: 2, endsInDays: 3 }, creditsEnabled: false }).model, 'plan')!.action).toBe('renew');
    expect(bar(run({ plan: { limit: 15, used: 2, endsInDays: 8 }, creditsEnabled: false }).model, 'plan')!.action).toBeNull();
  });

  it('keeps the queued plan notice', () => {
    const { model } = run({ plan: { limit: 15, used: 2 }, creditsEnabled: false, nextPlan: { name: 'Pro Plus', startsAt: '2026-11-01T00:00:00.000Z' } });
    expect(model.notices).toEqual([{ kind: 'nextPlan', name: 'Pro Plus', startsAt: '2026-11-01T00:00:00.000Z' }]);
  });

  it('extra-case pack cases come between the plan and the credits, and only while there are some', () => {
    const withPack = run({ plan: { limit: 5, used: 5, bonus: 3 }, balance: 2500 });
    expect(ids(withPack.model)).toEqual(['plan', 'pack', 'credits']);
    expect(bar(withPack.model, 'plan')).toMatchObject({ followOn: 'pack', isNext: false });
    expect(bar(withPack.model, 'pack')).toMatchObject({ left: 3, max: 3, showOf: false, isNext: true });
    expect(withPack.model.total).toBe(3 + 5);
    expect(withPack.model.next).toBe('pack');
    // The plan still has cases: the pack waits.
    const planFirst = run({ plan: { limit: 5, used: 1, bonus: 3 }, balance: 0 });
    expect(planFirst.model.next).toBe('plan');
    expect(bar(planFirst.model, 'pack')!.isNext).toBe(false);
    // No pack cases: no pack bar. An unlimited plan never reaches them either.
    expect(ids(run({ plan: { limit: 5, used: 1, bonus: 0 } }).model)).not.toContain('pack');
    expect(ids(run({ plan: { limit: null, used: 1, bonus: 4 } }).model)).not.toContain('pack');
  });

  it('cases counted on this device but not yet on the card are taken off the right bar', () => {
    const { model } = run({ plan: { limit: 5, used: 4, bonus: 2 }, balance: 0, pending: 2 });
    expect(bar(model, 'plan')!.left).toBe(0);
    expect(bar(model, 'pack')!.left).toBe(1);
  });
});

describe('credits', () => {
  it('the owner switch off hides the bar when the wallet is empty, but a balance that can still be spent stays visible without a Recharge button', () => {
    expect(ids(run({ plan: { limit: 5, used: 1 }, creditsEnabled: false, balance: 0 }).model)).toEqual(['plan']);
    const spendable = run({ plan: { limit: 5, used: 5 }, creditsEnabled: false, balance: 1500 }).model;
    expect(bar(spendable, 'credits')).toMatchObject({ left: 3, action: null, isNext: true });
    // With credits off the nothing-covers notice has no Recharge.
    const nothing = run({ plan: { limit: 5, used: 5 }, creditsEnabled: false, balance: 0 }).model;
    expect(nothing.notices).toEqual([{ kind: 'nothingNext', recharge: false }]);
  });

  it('an old licence card without a wallet shows the plan only', () => {
    const { model } = run({ plan: { limit: 5, used: 2 }, creditsEnabled: null });
    expect(ids(model)).toEqual(['plan']);
    expect(model.total).toBe(3);
  });

  it('a negative balance counts as no credits and says so', () => {
    const { model } = run({ plan: { limit: 5, used: 5 }, balance: -700 });
    expect(bar(model, 'credits')).toMatchObject({ left: 0, tone: 'empty' });
    expect(model.notices.map((n) => n.kind)).toEqual(['nothingNext', 'negative']);
    expect(model.total).toBe(0);
  });

  it('exactly one credit is amber', () => {
    expect(bar(run({ plan: { limit: 5, used: 5 }, balance: 500 }).model, 'credits')).toMatchObject({ left: 1, tone: 'low' });
  });

  it('the bar is drawn against the most credits held since the wallet was last empty', () => {
    expect(bar(run({ plan: { limit: 5, used: 5 }, balance: 6000, creditsHigh: 20 }).model, 'credits')).toMatchObject({ left: 12, max: 20, pct: 60 });
    // No mark yet (a fresh device): full, never more than full.
    expect(bar(run({ plan: { limit: 5, used: 5 }, balance: 6000, creditsHigh: 0 }).model, 'credits')).toMatchObject({ max: 12, pct: 100 });
    expect(bar(run({ plan: { limit: 5, used: 5 }, balance: 6000, creditsHigh: 4 }).model, 'credits')).toMatchObject({ max: 12, pct: 100 });
  });
});

describe('credits scale helper', () => {
  it('rises with the balance, never goes down while there are credits, and starts again from zero when empty', () => {
    expect(nextCreditsHigh(0, 20)).toBe(20);
    expect(nextCreditsHigh(20, 12)).toBe(20);
    expect(nextCreditsHigh(20, 25)).toBe(25);
    expect(nextCreditsHigh(20, 0)).toBe(0);
    expect(nextCreditsHigh(20, -3)).toBe(0);
    expect(nextCreditsHigh(0, 0)).toBe(0);
    // Recharge after empty: the new balance is the new mark.
    expect(nextCreditsHigh(nextCreditsHigh(20, 0), 8)).toBe(8);
  });
  it('turns a balance and a mark into a width', () => {
    expect(creditsScale(12, 20)).toEqual({ max: 20, pct: 60 });
    expect(creditsScale(12, 0)).toEqual({ max: 12, pct: 100 });
    expect(creditsScale(0, 0)).toEqual({ max: 1, pct: 0 });
    expect(creditsScale(30, 20)).toEqual({ max: 30, pct: 100 });
  });
});

describe('the next case uses the same bar as nextChargeSource', () => {
  // The server calls the pack bar's source "bonus" and the credits' "wallet".
  const toBar = (s: string | null): BarId | null => (s === 'bonus' ? 'pack' : s === 'wallet' ? 'credits' : (s as BarId | null));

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
      const expected = toBar(nextChargeSource(claims, pending, NOW).source);
      expect(model.next, JSON.stringify(s)).toBe(expected);
      expect(model.bars.filter((b) => b.isNext).map((b) => b.id), JSON.stringify(s)).toEqual(expected ? [expected] : []);
      expect(model.notices.some((n) => n.kind === 'nothingNext'), JSON.stringify(s)).toBe(expected === null);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('the total is the sum of what every bar has left', () => {
    for (const s of [
      { trial: { limit: 3, used: 1 }, balance: 1000 },
      { plan: { limit: 10, used: 3, bonus: 4 }, balance: 1500 },
      { plan: { limit: 10, used: 10, bonus: 4 }, balance: 0 },
    ] satisfies Scenario[]) {
      const { model } = run(s);
      expect(model.total).toBe(model.bars.reduce((n, b) => n + (b.left ?? 0), 0));
    }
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
    expect(run({ plan: { limit: 5, used: 1 }, level: gold, levelsOn: false }).model.badges!.every((m) => m.reached)).toBe(true);
  });

  it('medalsFor marks the latest reached medal and how far the rest are', () => {
    expect(medalsFor(0).map((m) => m.reached)).toEqual([false, false, false, false, false]);
    expect(medalsFor(0).some((m) => m.latest)).toBe(false);
    const m = medalsFor(8);
    expect(m.find((x) => x.latest)!.n).toBe(1);
    expect(m.find((x) => x.n === 10)).toMatchObject({ reached: false, remaining: 2 });
    expect(medalsFor(25).find((x) => x.latest)!.n).toBe(25);
    expect(medalsFor(250).map((x) => x.latest)).toEqual([false, false, false, false, true]);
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
    expect(on.streak).toEqual({ weeks: 3, doneThisWeek: false });
    expect(run({ plan: { limit: 5, used: 1 }, streak: { weeks: 0, doneThisWeek: false } }).model.streak).toBeNull();
  });

  it('gift cases earned are a number of their own for the rewards box; none or unknown is null', () => {
    expect(run({ plan: { limit: 5, used: 1 }, giftsEarned: 4 }).model.giftsEarned).toBe(4);
    expect(run({ plan: { limit: 5, used: 1 }, giftsEarned: 0 }).model.giftsEarned).toBeNull();
    expect(run({ plan: { limit: 5, used: 1 }, giftsEarned: null }).model.giftsEarned).toBeNull();
    expect(run({ plan: { limit: 5, used: 1 }, giftsEarned: 4 }).model.bars.every((b) => !('gifts' in b))).toBe(true);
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

  it('ending soon is a reason to Renew only when nothing is queued: the notice says when the next plan starts instead', () => {
    const open = run({ plan: { limit: 15, used: 2, endsInDays: 3 }, creditsEnabled: false }).model;
    expect(bar(open, 'plan')).toMatchObject({ action: 'renew', primary: true });
    expect(open.notices).toEqual([]);

    const waiting = run({ plan: { limit: 15, used: 2, endsInDays: 3 }, creditsEnabled: false, nextPlan: queued }).model;
    expect(bar(waiting, 'plan')).toMatchObject({ action: null, primary: false });
    expect(waiting.notices).toEqual([{ kind: 'nextPlan', name: 'Pro Plus', startsAt: queued.startsAt }]);
  });

  it('every other case is unchanged by a queued plan: one case left and used up still offer Renew', () => {
    const one = run({ plan: { limit: 5, used: 4 }, creditsEnabled: false, nextPlan: queued }).model;
    expect(bar(one, 'plan')).toMatchObject({ left: 1, action: 'renew', primary: false });
    const none = run({ plan: { limit: 5, used: 5 }, balance: 6000, nextPlan: queued }).model;
    expect(bar(none, 'plan')).toMatchObject({ left: 0, action: 'renew', primary: true });
    // Far from the end, nothing is offered with or without a queue.
    expect(bar(run({ plan: { limit: 15, used: 2, endsInDays: 20 }, creditsEnabled: false, nextPlan: queued }).model, 'plan')!.action).toBeNull();
    expect(bar(run({ plan: { limit: 15, used: 2, endsInDays: 20 }, creditsEnabled: false }).model, 'plan')!.action).toBeNull();
  });

  it('the seven-day line: day 7 still offers Renew, day 8 does not, and a queued plan removes it on day 7', () => {
    const at = (days: number, nextPlan: Scenario['nextPlan'] = null) => bar(run({ plan: { limit: 15, used: 2, endsInDays: days }, creditsEnabled: false, nextPlan }).model, 'plan')!.action;
    expect(at(7)).toBe('renew');
    expect(at(8)).toBeNull();
    expect(at(7, queued)).toBeNull();
  });
});

describe('at most one filled pill', () => {
  const primaries = (m: ReturnType<typeof run>['model']) => m.bars.filter((b) => b.primary).map((b) => b.id);

  it('the owner example: the plan row is used up and the wallet covers it: Renew is the filled pill, Recharge is quiet', () => {
    const { model } = run({ plan: { limit: 5, used: 5 }, balance: 6000 });
    expect(primaries(model)).toEqual(['plan']);
    expect(bar(model, 'credits')).toMatchObject({ action: 'recharge', primary: false });
  });

  it('nothing covers the next case and credits are on: Recharge is the filled pill', () => {
    const { model } = run({ plan: { limit: 5, used: 5 }, balance: 0 });
    expect(primaries(model)).toEqual(['credits']);
    expect(bar(model, 'plan')).toMatchObject({ action: 'renew', primary: false });
    const trial = run({ trial: { limit: 3, used: 3 }, balance: 0 }).model;
    expect(primaries(trial)).toEqual(['credits']);
  });

  it("nothing covers it and credits are off: the plan's Renew, or the free cases' See plans, is the filled pill", () => {
    expect(primaries(run({ plan: { limit: 5, used: 5 }, balance: 0, creditsEnabled: false }).model)).toEqual(['plan']);
    expect(primaries(run({ trial: { limit: 3, used: 3 }, balance: 0, creditsEnabled: false }).model)).toEqual(['trial']);
  });

  it('a quiet box has none: plenty left, or only an optional action', () => {
    expect(primaries(run({ plan: { limit: 15, used: 2 }, balance: 1500 }).model)).toEqual([]);
    expect(primaries(run({ trial: { limit: 3, used: 2 }, creditsEnabled: false }).model)).toEqual([]); // one free case left: See plans, quiet
    expect(bar(run({ trial: { limit: 3, used: 2 }, creditsEnabled: false }).model, 'trial')).toMatchObject({ action: 'plans', primary: false });
    expect(primaries(run({ plan: { limit: 5, used: 1 }, balance: 6000 }).model)).toEqual([]); // Recharge is there, but nothing is urgent
  });

  it('across the whole matrix: never more than one, never on a bar without an action', () => {
    const scenarios: Scenario[] = [];
    for (const used of [0, 1, 2, 3]) for (const balance of [0, 500, 6000]) for (const creditsEnabled of [true, false]) scenarios.push({ trial: { limit: 3, used }, balance, creditsEnabled });
    for (const limit of [null, 1, 5, 15])
      for (const used of [0, 4, 5, 9])
        for (const bonus of [0, 2])
          for (const balance of [0, 500, 6000])
            for (const endsInDays of [2, 7, 8, 20])
              for (const creditsEnabled of [true, false])
                for (const nextPlan of [null, { name: 'Pro Plus', startsAt: new Date(NOW + 5 * DAY).toISOString() }])
                  scenarios.push({ plan: { limit, used, bonus, endsInDays }, balance, creditsEnabled, nextPlan });
    let filledTotal = 0;
    for (const s of scenarios) {
      const { model } = run(s);
      const filled = model.bars.filter((b) => b.primary);
      expect(filled.length, JSON.stringify(s)).toBeLessThanOrEqual(1);
      for (const b of model.bars) if (b.primary) expect(b.action, JSON.stringify(s)).not.toBeNull();
      // Nothing covers the next case with credits on: the filled pill is Recharge.
      if (model.next === null && model.bars.some((b) => b.id === 'credits' && b.action === 'recharge')) expect(filled.map((b) => b.id), JSON.stringify(s)).toEqual(['credits']);
      // A used-up plan that the wallet or extra cases cover: the filled pill is the plan's Renew.
      const plan = bar(model, 'plan');
      if (plan && plan.left === 0 && plan.action === 'renew' && model.next !== null) expect(filled.map((b) => b.id), JSON.stringify(s)).toEqual(['plan']);
      filledTotal += filled.length;
    }
    expect(scenarios.length).toBeGreaterThan(1000);
    expect(filledTotal).toBeGreaterThan(100);
  });
});
