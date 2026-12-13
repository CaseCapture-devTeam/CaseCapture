// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DEFAULT_HOSTING_PRICES, emptyUsageCounters } from '@casecapture/shared';
import { computeCosts, costAt, costParts, dentistMonthlyCost, hostingFigures, monthFactor, observedDays, recommendedHosting, storageCost, variableCost } from './usageCost';
import { makeDentistRow, makePrices, makeSummary } from './fixture';

const cf = DEFAULT_HOSTING_PRICES.cloudflare;
const near = (a: number | null, b: number, digits = 6) => expect(a).toBeCloseTo(b, digits);

describe('the cost formula (hand-computed fixture)', () => {
  it('prices each kind of work: 10 M requests, 2 M reads, 1 M writes, 100 M rows read, 5 M rows written', () => {
    const parts = costParts(makeSummary().totals, cf);
    near(parts.requests, 3.0); // 10 x 0.30
    near(parts.kvReads, 1.0); // 2 x 0.50
    near(parts.kvWrites, 5.0); // 1 x 5.00
    near(parts.d1Reads, 0.1); // 100 x 0.001
    near(parts.d1Writes, 5.0); // 5 x 1.00
    near(variableCost(makeSummary().totals, cf), 14.1);
  });

  it('bills a deleted file like a written one', () => {
    near(variableCost({ ...emptyUsageCounters(), kvWrites: 500_000, kvDeletes: 500_000 }, cf), 5.0);
  });

  it('prices the files held per GB (2 GB x 0.015)', () => {
    near(storageCost(2_000_000_000, cf), 0.03);
  });

  it('adds the base: 5 + 14.10 + 0.03 = 19.13 a month, about 0.0797 per active dentist', () => {
    const costs = computeCosts(makeSummary(), makePrices());
    expect(costs.observedDays).toBe(30);
    near(costs.variableMonthly, 14.1);
    near(costs.storageMonthly, 0.03);
    near(costs.totalMonthly, 19.13);
    near(costs.perActiveDentist, 19.13 / 240);
    near(costs.variablePerDentist, 14.1 / 240);
  });

  it("uses the owner's prices, not the built-in ones", () => {
    const prices = makePrices({ cloudflare: { ...cf, requestsPerM: 1, baseUsd: 0 } });
    near(computeCosts(makeSummary(), prices).totalMonthly, 10 + 1 + 5 + 0.1 + 5 + 0.03);
  });

  it('shares the work between the feature groups (they add up to everything), biggest first', () => {
    const costs = computeCosts(makeSummary(), makePrices());
    expect(costs.byFeature.map((f) => f.feature)).toEqual(['library', 'shared_cases', 'live', 'account', 'patient_pages', 'console']);
    near(costs.byFeature[0]!.monthly, 4.05);
    near(costs.byFeature[1]!.monthly, 3.78);
    near(costs.byFeature.reduce((s, f) => s + f.monthly, 0), 14.1);
    near(costs.byFeature.reduce((s, f) => s + f.share, 0), 1);
    const live = costs.byFeature.find((f) => f.feature === 'live')!;
    near(live.requestShare, 0.62);
  });

  it('scales to a 30-day month from the days the meter really counted, and only the work (not the base)', () => {
    // the meter started on 5 October: 8 days counted of the 30 asked for -> x 3.75
    const s = makeSummary({ meterCost: { flushes: 1, d1Writes: 1, rowsWritten: 1, rowsStored: 1, firstDay: '2026-10-05' } });
    const costs = computeCosts(s, makePrices());
    expect(costs.observedDays).toBe(8);
    near(monthFactor(8), 3.75);
    near(costs.variableMonthly, 14.1 * 3.75);
    near(costs.baseMonthly, 5);
  });

  it('compares with the period before using only the days the meter counted there (12 days: 2.82 x 30/12 = 7.05)', () => {
    const costs = computeCosts(makeSummary(), makePrices());
    expect(costs.previousObservedDays).toBe(12);
    near(costs.previousVariableMonthly, 7.05);
    near(costs.previousVariablePerDentist, 7.05 / 150);
  });

  it('has no previous figure when the meter did not exist yet, and nothing to price when it counted nothing', () => {
    const s = makeSummary({ meterCost: { flushes: 1, d1Writes: 1, rowsWritten: 1, rowsStored: 1, firstDay: '2026-10-12' } });
    const costs = computeCosts(s, makePrices());
    expect(costs.previousObservedDays).toBe(0);
    expect(costs.previousVariableMonthly).toBe(0);
    expect(observedDays({ from: '2026-10-01', to: '2026-10-03' }, '2026-10-09')).toBe(0);
    expect(monthFactor(0)).toBe(0);
  });

  it('has no cost per dentist with nobody active', () => {
    const costs = computeCosts(makeSummary({ activeDentists: 0 }), makePrices());
    expect(costs.perActiveDentist).toBeNull();
    expect(costAt(costs, 1000)).toBeNull();
  });

  it('prices one dentist: the work of that dentist plus the files they hold', () => {
    const row = makeDentistRow(0); // 2 M requests, 20 M rows read, 1 M rows written, 400 K reads, 200 K writes, 310 MB
    near(dentistMonthlyCost(row.counters, row.storage, 1, makePrices()), 0.6 + 0.2 + 1.0 + 0.02 + 1.0 + 0.31 * 0.015);
  });
});

describe('the three kinds of hosting', () => {
  it('Cloudflare scales: the base stays, work and files grow with the dentists (19.13 now, 5 + 14.13 x 1000/240 at 1,000)', () => {
    const costs = computeCosts(makeSummary(), makePrices());
    const [cloud, server, managed] = hostingFigures(costs, makePrices());
    near(cloud!.now, 19.13);
    near(cloud!.at1000, 5 + (14.13 / 240) * 1000);
    near(cloud!.at5000, 5 + (14.13 / 240) * 5000);
    expect([server!.currency, server!.now, server!.fixed]).toEqual(['EUR', 10, true]);
    expect([managed!.currency, managed!.now, managed!.fixed]).toEqual(['USD', 25, true]);
  });

  it('stays on Cloudflare unless another costs at least half less (moving takes weeks)', () => {
    const costs = computeCosts(makeSummary(), makePrices());
    expect(recommendedHosting(hostingFigures(costs, makePrices()))).toBe('cloudflare'); // 19.13 vs 10 EUR: not half
    const cheap = makePrices({ server: { monthlyEur: 9, includedTb: 20 } });
    expect(recommendedHosting(hostingFigures(costs, cheap))).toBe('server'); // 9 <= 9.565
    expect(recommendedHosting(hostingFigures(costs, makePrices({ managed: { monthlyUsd: 5 } })))).toBe('managed');
  });

  it('gives no recommendation with no usage', () => {
    const costs = computeCosts(makeSummary({ activeDentists: 0 }), makePrices());
    expect(recommendedHosting(hostingFigures(costs, makePrices()))).toBeNull();
  });
});
