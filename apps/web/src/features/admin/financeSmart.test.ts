import { describe, expect, it } from 'vitest';
import { DAY_MS, DEFAULT_HOSTING_PRICES, emptyUsageCounters, monthServerCostUsd, type FinanceGoalDto, type FinanceSummaryResponse } from '@casecapture/shared';
import { makeFinanceSummary } from './finance/fixture';
import { GOALS, PROPOSALS, SMART_NOW, makeFacts, makeProposal } from './finance/smartFixture';
import { buildAlerts, buildForecast, fullMonths, goalProgress, planDecision, priceDecision, referenceMonth, stayFromRetention, trialDecision, unitEconomics } from './financeSmart';
import { computeCosts } from './usage/usageCost';

const egp = () => makeFinanceSummary({ currency: 'EGP', months: 6 });
const keep = (target: number, byDate: string | null = null): FinanceGoalDto => ({ kind: 'keep_per_100', target, byDate, currency: null, updatedAt: '2026-10-01T00:00:00.000Z' });
const ctx = { pricePerCase: 500, planPrice: 15_000, measuredLeave: null, egpPerUsd: 4850 };

describe('which months are read', () => {
  it('the months that are over: the current month is still filling up, so it is left out', () => {
    expect(fullMonths(egp(), SMART_NOW).map((m) => m.month)).toEqual(['2026-05', '2026-06', '2026-07', '2026-08', '2026-09']);
  });
  it('the reference month is the last full one, and the one before it is its comparison', () => {
    const r = referenceMonth(egp(), SMART_NOW)!;
    expect([r.month.month, r.previous?.month, r.partial]).toEqual(['2026-09', '2026-08', false]);
  });
  it('with only the current month it reads that one and says it is partial; with nothing it says null', () => {
    const only = { ...egp(), months: egp().months.slice(-1) };
    expect(referenceMonth(only, SMART_NOW)).toMatchObject({ partial: true, previous: null });
    expect(referenceMonth({ ...egp(), months: [] }, SMART_NOW)).toBeNull();
  });
  it('a month that cannot be shown (no dollar rate) is never read', () => {
    const usd = makeFinanceSummary({ currency: 'USD', months: 6, rateFrom: '2026-09' });
    expect(fullMonths(usd, SMART_NOW).map((m) => m.month)).toEqual(['2026-09']);
  });
});

describe('how long a paying dentist stays', () => {
  const f = makeFacts();
  it('reads only months whose next two months are over, and gives one over the share who went quiet', () => {
    const s = stayFromRetention(f.retention, SMART_NOW);
    // now is October: January to July are complete (August still has October ahead of it)
    expect(s).toMatchObject({ ok: true, months: 7, payerMonths: 561 });
    expect(s.leaveRate).toBeCloseTo(38 / 561, 6);
    expect(s.stayMonths).toBeCloseTo(561 / 38, 6);
  });
  it('says "not enough months yet" under 3 usable months or 20 payer-months', () => {
    expect(stayFromRetention(f.retention.slice(0, 2), SMART_NOW).ok).toBe(false);
    expect(
      stayFromRetention(
        [1, 2, 3].map((m) => ({ month: `2026-0${m}`, payers: 5, stayed: 4 })),
        SMART_NOW,
      ),
    ).toMatchObject({ ok: false, months: 3, payerMonths: 15 });
    expect(stayFromRetention(f.retention, Date.UTC(2026, 3, 10))).toMatchObject({ ok: false }); // in April only January has its two months over
  });
  it('nobody went quiet: ok, but no length can be given', () => {
    const s = stayFromRetention(
      [1, 2, 3].map((m) => ({ month: `2026-0${m}`, payers: 10, stayed: 10 })),
      SMART_NOW,
    );
    expect(s).toMatchObject({ ok: true, leaveRate: 0, stayMonths: null });
  });
});

describe('unit economics', () => {
  const e = unitEconomics(egp(), makeFacts(), SMART_NOW)!;
  it('reads September: income per paying dentist, cost per active dentist (with last month), the margin', () => {
    expect(e.month).toBe('2026-09');
    expect(e.incomePerPayer).toEqual({ value: 10_000, payers: 164, income: 1_640_000 });
    expect(e.costPerActive).toMatchObject({ value: 138, previous: 130, server: 31_000, active: 225 });
    expect(e.gross?.per100).toBe(98.1);
  });
  it('lifetime value is income x margin x months; cost to win is marketing / new payers; the ratio and the pay-back follow', () => {
    expect(e.stay.stayMonths).toBeCloseTo(14.763, 3);
    expect(e.ltv?.value).toBe(Math.round(10_000 * 0.981 * (561 / 38)));
    expect(e.cac).toEqual({ value: Math.round(290_000 / 23), previous: Math.round(290_000 / 15), marketing: 290_000, newPayers: 23 });
    expect(e.ratio).toBeCloseTo(e.ltv!.value / e.cac!.value, 0);
    expect(e.payback).toBeCloseTo(e.cac!.value / (10_000 * 0.981), 0);
  });
  it('without enough payment history the stay, lifetime value and ratio are absent, the rest still shows', () => {
    const thin = unitEconomics(egp(), makeFacts({ retention: [] }), SMART_NOW)!;
    expect(thin.stay.ok).toBe(false);
    expect([thin.ltv, thin.ratio]).toEqual([null, null]);
    expect(thin.incomePerPayer).not.toBeNull();
    expect(thin.cac).not.toBeNull();
    expect(thin.payback).not.toBeNull(); // the pay-back needs only the cost to win and the monthly margin
  });
  it('a month with nobody new has no cost to win', () => {
    const s = egp();
    const months = s.months.map((m) => (m.month === '2026-09' ? { ...m, newPayingDentists: 0 } : m));
    expect(unitEconomics({ ...s, months }, makeFacts(), SMART_NOW)!.cac).toBeNull();
  });
  it('is null when there is nothing at all', () => {
    expect(unitEconomics({ ...egp(), months: [] }, makeFacts(), SMART_NOW)).toBeNull();
  });
});

describe('the price decision', () => {
  const s = egp();
  const f = makeFacts();
  it('suggests ONE price for the goal: in whole 50 piasters, above today, that reaches the goal; with the "if 10 in 100 stop" what-if', () => {
    const d = priceDecision(s, f, keep(62), SMART_NOW);
    expect(d.status).toBe('ready');
    expect(d.keepNow).toBeCloseTo(59.4, 1);
    expect(d.suggested!).toBeGreaterThan(500);
    expect(d.suggested! % 50).toBe(0);
    expect(d.keepAfter!).toBeGreaterThanOrEqual(61.9);
    expect(d.keepIfTenLeave!).toBeLessThan(d.keepAfter!);
    expect(d.effect).toMatchObject({ note: 'same_cases' });
    expect(d.effect!.incomeMonthly!).toBeGreaterThan(0);
    expect(d.sums.map((x) => x.id)).toEqual(['income3', 'expenses3', 'walletIncome3', 'feeRate', 'neededIncome', 'factor']);
  });
  it('tells what a case costs to serve when it can be known (server cost of the months over the cases of those months)', () => {
    // server 260 + 310 + 210 pounds = 78,000 piasters over 2,500 + 2,900 + 3,400 cases
    expect(priceDecision(s, f, keep(62), SMART_NOW).costPerCase).toBe(Math.round(78_000 / 8800));
  });
  it('without a goal it says what you keep and suggests nothing; already at the goal: nothing; no wallet money: nothing', () => {
    expect(priceDecision(s, f, null, SMART_NOW)).toMatchObject({ status: 'no_goal', suggested: null });
    expect(priceDecision(s, f, keep(40), SMART_NOW)).toMatchObject({ status: 'already', suggested: null });
    const noWallet = { ...s, months: s.months.map((m) => ({ ...m, income: { ...m.income, topup: 0 } })) };
    expect(priceDecision(noWallet, f, keep(62), SMART_NOW)).toMatchObject({ status: 'few', suggested: null });
  });
  it('a goal the price alone cannot reach is called too big and no price is suggested', () => {
    const d = priceDecision(s, f, keep(95), SMART_NOW);
    expect(d.status).toBe('too_big');
    expect(d.suggested).toBeNull();
  });
  it('under 3 full months it says so', () => {
    expect(priceDecision(makeFinanceSummary({ currency: 'EGP', months: 3 }), f, keep(62), SMART_NOW).status).toBe('few');
  });
});

describe('the plan decision', () => {
  const s = egp();
  it('looks at the plan the most dentists have: what they really use per case against what the wallet charges, and suggests a price (a multiple of 5 pounds) that keeps the plan the better deal', () => {
    const d = planDecision(s, makeFacts(), SMART_NOW);
    expect(d).toMatchObject({ status: 'ready', casesUsed: 38, perCaseNow: 395, walletPerCase: 500, walletSource: 'paid' });
    expect(d.plan?.code).toBe('monthly');
    expect(d.suggested).toMatchObject({ code: 'monthly', priceMonthly: 17_000, priceYearly: 150_000, casesPerMonth: 40 });
    expect(d.perCaseAfter).toBe(447);
    expect(d.suggested!.priceMonthly % 500).toBe(0);
    expect(d.effect).toMatchObject({ incomeMonthly: 80 * 2000 });
  });
  it('uses the saved price when the wallet has too few cases to say what dentists really pay', () => {
    expect(planDecision(s, makeFacts({ wallet: { cases90: 4, paid90: 4000, dentists90: 2 } }), SMART_NOW).walletSource).toBe('saved');
  });
  it('a plan that is already about right is left alone, and one with too few dentists says so', () => {
    const f = makeFacts();
    expect(planDecision(s, makeFacts({ plans: [{ ...f.plans[0]!, priceMonthly: 17_000 }, f.plans[1]!] }), SMART_NOW).status).toBe('fine');
    expect(planDecision(s, makeFacts({ plans: [{ ...f.plans[0]!, subscribers: 4 }] }), SMART_NOW)).toMatchObject({ status: 'few', suggested: null });
    expect(planDecision(s, makeFacts({ plans: [] }), SMART_NOW)).toMatchObject({ status: 'few', plan: null });
  });
  it('a plan that costs too much for what is used gets a lower suggested price (a cut)', () => {
    const f = makeFacts();
    const d = planDecision(s, makeFacts({ plans: [{ ...f.plans[0]!, priceMonthly: 30_000 }] }), SMART_NOW);
    expect(d.status).toBe('ready');
    expect(d.suggested!.priceMonthly).toBeLessThan(30_000);
    expect(d.effect!.incomeMonthly!).toBeLessThan(0);
  });
});

describe('the free-cases decision', () => {
  const s = egp();
  it('compares dentists who used all their free cases with the rest, and suggests two more only when they pay clearly more', () => {
    const d = trialDecision(s, makeFacts(), SMART_NOW);
    expect(d).toMatchObject({ status: 'ready', current: 3, suggested: 5, accounts: 412, finished: 210 });
    expect(d.finishedPaidPer100).toBe(33.8);
    expect(d.othersPaidPer100).toBe(6.9);
    expect(d.effect).toEqual({ incomeMonthly: null, profitMonthly: -(2 * 140 * 500), note: 'trial_cost' });
  });
  it('when finishers pay about as often as the rest it suggests nothing', () => {
    const d = trialDecision(s, makeFacts({ trial: [{ used: 0, accounts: 90, paid30: 8 }, { used: 2, accounts: 112, paid30: 9 }, { used: 3, accounts: 210, paid30: 20 }] }), SMART_NOW);
    expect(d).toMatchObject({ status: 'no_gain', suggested: null });
  });
  it('too few trial accounts, or too few on one side: "too thin", nothing suggested, and it says how many it saw', () => {
    expect(trialDecision(s, makeFacts({ trial: [{ used: 0, accounts: 30, paid30: 1 }, { used: 3, accounts: 40, paid30: 20 }] }), SMART_NOW)).toMatchObject({ status: 'few', suggested: null, accounts: 70 });
    expect(trialDecision(s, makeFacts({ trial: [{ used: 0, accounts: 395, paid30: 9 }, { used: 3, accounts: 10, paid30: 5 }] }), SMART_NOW).status).toBe('few');
    expect(trialDecision(s, makeFacts({ trial: [] }), SMART_NOW).status).toBe('few');
  });
  it('never goes past 10 free cases, and a free start over 20 cannot be read', () => {
    const ten = makeFacts({ prices: { pricePerCase: 500, trialCases: 10, walletEnabled: true }, trial: [{ used: 0, accounts: 100, paid30: 1 }, { used: 10, accounts: 100, paid30: 60 }] });
    expect(trialDecision(s, ten, SMART_NOW).status).toBe('no_gain');
    expect(trialDecision(s, makeFacts({ prices: { pricePerCase: 500, trialCases: 25, walletEnabled: true } }), SMART_NOW).status).toBe('few');
  });
});

describe('the forecast', () => {
  const s = egp();
  it('projects 12 months from the first of this month, from the last full months, with a range around the profit', () => {
    const f = buildForecast(s, SMART_NOW, null, ctx);
    expect(f.ok).toBe(true);
    if (!f.ok) return;
    expect(f.rows).toHaveLength(12);
    expect(f.rows[0]!.month).toBe('2026-10');
    expect(f.rows[11]!.month).toBe('2027-09');
    for (const r of f.rows) {
      expect(r.low).toBeLessThanOrEqual(r.profit);
      expect(r.high).toBeGreaterThanOrEqual(r.profit);
      expect(r.profit).toBeCloseTo(r.income - r.expenses, 6);
    }
    expect(f.assumptions.basedOnMonths).toBe(5);
    expect(f.assumptions.leaveSource).toBe('trend');
    expect(f.turns).toBe('already'); // this made-up business already makes a profit
    expect(f.totals.profitTotal).toBe(Math.round(f.rows.reduce((a, r) => a + r.profit, 0)));
  });
  it('uses the measured leave rate when there is one', () => {
    const f = buildForecast(s, SMART_NOW, null, { ...ctx, measuredLeave: 0.07 });
    expect(f.ok && f.assumptions).toMatchObject({ leaveSource: 'measured', leavePer100: 7 });
  });
  it('a scenario price scales the wallet share of income only, a plan price the plan share; new payers and extra costs move the lines', () => {
    const none = { pricePerCase: null, planPrice: null, newPayingPerMonth: null, extraMonthlyCosts: null };
    const base = buildForecast(s, SMART_NOW, null, ctx);
    const dearer = buildForecast(s, SMART_NOW, { ...none, pricePerCase: 1000 }, ctx);
    const plan = buildForecast(s, SMART_NOW, { ...none, planPrice: 30_000 }, ctx);
    const more = buildForecast(s, SMART_NOW, { ...none, newPayingPerMonth: 60 }, ctx);
    const costly = buildForecast(s, SMART_NOW, { ...none, extraMonthlyCosts: 1_100_000 }, ctx);
    if (!base.ok || !dearer.ok || !plan.ok || !more.ok || !costly.ok) throw new Error('forecast not ok');
    expect(dearer.rows[0]!.income).toBeGreaterThan(base.rows[0]!.income);
    expect(plan.rows[0]!.income).toBeGreaterThan(dearer.rows[0]!.income);
    expect(more.rows[11]!.paying).toBeGreaterThan(base.rows[11]!.paying);
    expect(costly.rows[0]!.expenses - base.rows[0]!.expenses).toBeCloseTo(1_100_000, 3);
    expect(costly.assumptions.extraMonthly).toBe(1_100_000);
  });
  it('says null when profit never turns positive within the 12 months', () => {
    const loss = { ...s, months: s.months.map((m) => ({ ...m, expenses: [{ categoryId: 'tools-1', amount: m.incomeTotal * 3 }], expensesTotal: m.incomeTotal * 3, profit: -m.incomeTotal * 2 })) };
    const f = buildForecast(loss, SMART_NOW, null, ctx);
    expect(f.ok && f.turns).toBeNull();
  });
  it('says "not enough months yet" under 3 full months, and "none" with nothing; dollars convert the scenario costs at the rate', () => {
    expect(buildForecast(makeFinanceSummary({ currency: 'EGP', months: 3 }), SMART_NOW, null, ctx)).toEqual({ ok: false, reason: 'few', months: 2 });
    expect(buildForecast({ ...s, months: [] }, SMART_NOW, null, ctx)).toEqual({ ok: false, reason: 'none', months: 0 });
    const usd = makeFinanceSummary({ currency: 'USD', months: 6, rateFrom: '2026-05' });
    const f = buildForecast(usd, SMART_NOW, { pricePerCase: null, planPrice: null, newPayingPerMonth: null, extraMonthlyCosts: 485_000 }, ctx);
    expect(f.ok && f.assumptions.extraMonthly).toBe(10_000); // 4,850 EGP at 48.50 = 100 USD
  });
});

describe('goal progress', () => {
  const s = egp();
  const find = (kind: string) => GOALS.find((g) => g.kind === kind)!;
  it('paying dentists: now (last full month), the share reached, and where today’s pace leads on the goal day', () => {
    const g = goalProgress(find('paying_dentists'), s, SMART_NOW);
    expect(g).toMatchObject({ now: 164, target: 250, pct: 66, month: '2026-09' });
    // paying grew 92, 110, 126, 141, 164 (the last four months: 110 to 164 = 18 a month); 3 months to the end of December
    expect(g.projected).toBe(164 + 54);
    expect(g.status).toBe('behind');
    expect(g.extraPerMonth).toBe(Math.ceil((250 - g.projected!) / 3));
  });
  it('keep of every 100 already above the goal is reached', () => {
    const g = goalProgress(find('keep_per_100'), s, SMART_NOW);
    expect(g.now).toBeGreaterThan(50);
    expect(g.status).toBe('reached');
    expect(g.pct).toBe(100);
  });
  it('a goal without a date shows progress only; fewer than 3 full months say so instead of guessing', () => {
    expect(goalProgress({ ...find('paying_dentists'), byDate: null }, s, SMART_NOW).status).toBe('no_date');
    expect(goalProgress(find('paying_dentists'), makeFinanceSummary({ currency: 'EGP', months: 3 }), SMART_NOW)).toMatchObject({ status: 'few', projected: null });
  });
  it('a profit goal in pounds is compared in dollars at the rate, and without any rate it says so', () => {
    const profit: FinanceGoalDto = { kind: 'profit_month', target: 500_000, byDate: null, currency: 'EGP', updatedAt: 'x' };
    const usd = makeFinanceSummary({ currency: 'USD', months: 6, rateFrom: '2026-05' });
    expect(goalProgress(profit, usd, SMART_NOW).target).toBe(Math.round((500_000 * 100) / 4850));
    const noRate = makeFinanceSummary({ currency: 'USD', months: 6, rateFrom: null });
    expect(goalProgress(profit, noRate, SMART_NOW).status).toBe('few'); // no month can be shown in dollars at all
  });
  it('a goal already met is "reached" at 100 per cent whatever the pace', () => {
    expect(goalProgress({ kind: 'paying_dentists', target: 100, byDate: '2027-01-01', currency: null, updatedAt: 'x' }, s, SMART_NOW)).toMatchObject({ status: 'reached', pct: 100 });
  });
});

describe('alerts', () => {
  const base = egp();
  const patch = (month: string, fn: (m: FinanceSummaryResponse['months'][number]) => FinanceSummaryResponse['months'][number]) => ({ ...base, months: base.months.map((m) => (m.month === month ? fn(m) : m)) });
  it('the made-up business has nothing to look at', () => {
    expect(buildAlerts(base, [], SMART_NOW)).toEqual([]);
  });
  it('server cost per active dentist up more than 15 per cent against the month before', () => {
    const s = patch('2026-09', (m) => ({ ...m, expenses: m.expenses.map((e) => (e.categoryId === 'server' ? { ...e, amount: e.amount * 2 } : e)) }));
    const a = buildAlerts(s, [], SMART_NOW).find((x) => x.id === 'cost_per_active')!;
    expect(a).toMatchObject({ target: 'usage', from: 130, to: 276, month: '2026-09' });
    expect(a.change).toBeCloseTo(276 / 130 - 1, 1);
    expect(a.extra).toEqual({ fromExtra: 26_000, toExtra: 62_000, fromCount: 200, toCount: 225 });
  });
  it('a rise of 15 per cent or less is not an alert', () => {
    // August: 26,000 / 200 = 130 a dentist; September at 14 per cent more: 148.2 a dentist x 225 dentists
    const s = patch('2026-09', (m) => ({ ...m, expenses: m.expenses.map((e) => (e.categoryId === 'server' ? { ...e, amount: Math.round(148.2 * 225) } : e)) }));
    expect(buildAlerts(s, [], SMART_NOW).find((x) => x.id === 'cost_per_active')).toBeUndefined();
  });
  it('cost to win a dentist up more than 15 per cent', () => {
    const s = patch('2026-09', (m) => ({ ...m, newPayingDentists: 10 }));
    const a = buildAlerts(s, [], SMART_NOW).find((x) => x.id === 'cost_to_win')!;
    expect(a).toMatchObject({ target: 'marketing', from: Math.round(290_000 / 15), to: 29_000 });
  });
  it('income falling two months in a row (full months only)', () => {
    const s = { ...base, months: base.months.map((m) => (m.month === '2026-09' ? { ...m, incomeTotal: 1_000_000 } : m.month === '2026-08' ? { ...m, incomeTotal: 1_200_000 } : m.month === '2026-07' ? { ...m, incomeTotal: 1_500_000 } : m)) };
    expect(buildAlerts(s, [], SMART_NOW).find((x) => x.id === 'income_falling')).toMatchObject({ target: 'income', series: [1_500_000, 1_200_000, 1_000_000] });
    // a fall in the month still open does not count
    expect(buildAlerts(patch('2026-10', (m) => ({ ...m, incomeTotal: 1 })), [], SMART_NOW).some((x) => x.id === 'income_falling')).toBe(false);
  });
  it('a scheduled rise that starts within 2 days (and only that)', () => {
    const at = (ms: number) => new Date(SMART_NOW + ms).toISOString();
    const soon = makeProposal({ id: 'a', status: 'scheduled', startsAt: at(2 * DAY_MS) });
    const later = makeProposal({ id: 'b', status: 'scheduled', startsAt: at(3 * DAY_MS) });
    const cut = makeProposal({ id: 'c', status: 'scheduled', direction: 'cut', startsAt: at(DAY_MS) });
    const waiting = makeProposal({ id: 'd', status: 'proposed' });
    const past = makeProposal({ id: 'e', status: 'scheduled', startsAt: at(-DAY_MS) });
    expect(buildAlerts(base, [soon, later, cut, waiting, past], SMART_NOW).filter((x) => x.id === 'rise_soon').map((x) => x.proposalId)).toEqual(['a']);
    // the fixture's scheduled rise starts in 5 days: not yet
    expect(buildAlerts(base, PROPOSALS, SMART_NOW).filter((x) => x.id === 'rise_soon')).toEqual([]);
  });
});

describe('the server cost the daily job writes is the one the Usage page shows', () => {
  it('the same counters and prices give the same monthly cost in both places', () => {
    const counters = { ...emptyUsageCounters(), requests: 3_000_000, kvReads: 1_200_000, kvWrites: 800_000, kvDeletes: 50_000, rowsRead: 90_000_000, rowsWritten: 2_500_000 };
    const storage = { teamBytes: 5_000_000_000, pagesBytes: 0, shareBytes: 0, logoBytes: 0, libraryBytes: 0 };
    const summary = {
      days: 30,
      period: { from: '2026-09-01', to: '2026-09-30' },
      previousPeriod: { from: '2026-08-02', to: '2026-08-31' },
      totals: counters,
      previousTotals: emptyUsageCounters(),
      features: [],
      perDay: [],
      activeDentists: 100,
      previousActiveDentists: 90,
      storage: { day: '2026-09-30', totals: storage, dentistsHolding: 10 },
      meterCost: { flushes: 0, d1Writes: 0, rowsWritten: 0, rowsStored: 0, firstDay: '2026-09-01' },
      aiReader: { reads: 0, costMicroUsd: 0 },
      storageRunway: { ok: false },
    } as unknown as Parameters<typeof computeCosts>[0];
    const page = computeCosts(summary, DEFAULT_HOSTING_PRICES).totalMonthly;
    // 30 days observed of a 30-day month: both scale by 1
    const job = monthServerCostUsd({ counters, meterFirstDay: '2026-09-01', month: '2026-09', today: '2026-09-30', storageBytes: storage.teamBytes, prices: DEFAULT_HOSTING_PRICES, monthDays: 30 });
    expect(job).toBeCloseTo(page, 9);
    // half the month observed: both scale by 2
    const halfPage = computeCosts({ ...summary, period: { from: '2026-09-01', to: '2026-09-15' }, meterCost: { ...summary.meterCost, firstDay: '2026-09-01' } }, DEFAULT_HOSTING_PRICES).totalMonthly;
    const halfJob = monthServerCostUsd({ counters, meterFirstDay: '2026-09-01', month: '2026-09', today: '2026-09-15', storageBytes: storage.teamBytes, prices: DEFAULT_HOSTING_PRICES, monthDays: 30 });
    expect(halfJob).toBeCloseTo(halfPage, 9);
  });
});
