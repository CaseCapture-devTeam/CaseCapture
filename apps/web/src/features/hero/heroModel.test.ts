import { describe, expect, it } from 'vitest';
import { creditsOf, nextChargeSource, type LevelInfo, type LicenceClaims } from '@casecapture/shared';
import { standingFromLicence } from '@/features/billing/logic';
import { effectiveWalletBalance } from '@/features/sync/wallet';
import { EXPORT_MILESTONES } from '@/features/engagement/celebrate';
import { buildHeroModel, medalsFor, MEDALS, type HeroInput, type SourceId } from './heroModel';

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
