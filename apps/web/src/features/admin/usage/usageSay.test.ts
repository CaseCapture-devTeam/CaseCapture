// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { emptyUsageCounters, type UsageSummary } from '@casecapture/shared';
import { USAGE_SAY_IDS, conclude, type SayInput, type UsageConclusion } from './usageSay';
import { computeCosts } from './usageCost';
import { dentistViews } from './usageLogic';
import { USAGE_THRESHOLDS as T } from './usageThresholds';
import { makeDentists, makePrices, makeSummary } from './fixture';

function input(over: { summary?: UsageSummary; dentists?: SayInput['dentists']; growthBytesPerDay?: number | null; prices?: SayInput['prices'] } = {}): SayInput {
  const summary = over.summary ?? makeSummary();
  const prices = over.prices ?? makePrices();
  const costs = computeCosts(summary, prices);
  return {
    summary,
    costs,
    prices,
    dentists: over.dentists === undefined ? dentistViews(makeDentists().dentists, costs.factor, prices) : over.dentists,
    growthBytesPerDay: over.growthBytesPerDay ?? null,
  };
}
const ids = (list: UsageConclusion[]) => list.map((c) => c.id);
const find = (list: UsageConclusion[], id: string) => list.find((c) => c.id === id);

describe('what the numbers say', () => {
  it('the fixture gives seven lines: things to fix first, then what is fine', () => {
    const list = conclude(input());
    expect(ids(list)).toEqual(['heavy-feature-live', 'few-dentists', 'kv-writes-library', 'heavy-dentists', 'files-share', 'pricing-safe', 'hosting-stay']);
    expect(list.map((c) => c.tone)).toEqual(['fix', 'fix', 'fix', 'fix', 'keep', 'keep', 'keep']);
    expect(list.length).toBeLessThanOrEqual(T.maxConclusions);
  });

  it('writes nothing when nothing was counted', () => {
    expect(conclude(input({ summary: makeSummary({ totals: emptyUsageCounters() }) }))).toEqual([]);
    expect(conclude(input({ summary: makeSummary({ meterCost: { flushes: 0, d1Writes: 0, rowsWritten: 0, rowsStored: 0, firstDay: '2026-10-20' } }) }))).toEqual([]);
  });

  it('every sentence it can write is on the list the words are checked against', () => {
    const all = [
      ...conclude(input()),
      ...conclude(input({ growthBytesPerDay: 5_000_000 })),
      ...conclude(input({ prices: makePrices({ managed: { monthlyUsd: 5 } }) })),
    ];
    for (const c of all) expect(USAGE_SAY_IDS).toContain(c.id);
  });

  describe('a feature group makes most of the requests (>= 50 %, at least 1,000 requests)', () => {
    it('live: 62 %, the real-time line will cut it; another group gets the general sentence', () => {
      const live = find(conclude(input()), 'heavy-feature-live')!;
      expect(live.params).toMatchObject({ feature: 'live', percent: 62 });
      expect(live.action).toEqual({ kind: 'none' });
      const s = makeSummary();
      const features = s.features.map((f) => (f.feature === 'live' ? { ...f, current: { ...f.current, requests: 500_000 } } : f.feature === 'shared_cases' ? { ...f, current: { ...f.current, requests: 7_200_000 } } : f));
      expect(find(conclude(input({ summary: { ...s, features } })), 'heavy-feature')!.params.feature).toBe('shared_cases');
    });
    it('stays quiet just under the line (49 %) and when there are too few requests', () => {
      const s = makeSummary();
      const under = { ...s, features: s.features.map((f) => (f.feature === 'live' ? { ...f, current: { ...f.current, requests: 4_900_000 } } : f)), totals: { ...s.totals, requests: 10_000_000 } };
      expect(ids(conclude(input({ summary: under })))).not.toContain('heavy-feature-live');
      const tiny = { ...s, totals: { ...emptyUsageCounters(), requests: 900 }, features: s.features.map((f) => ({ ...f, current: f.feature === 'live' ? { ...emptyUsageCounters(), requests: 800 } : emptyUsageCounters() })) };
      expect(ids(conclude(input({ summary: tiny })))).not.toContain('heavy-feature-live');
    });
  });

  describe('a few dentists make a large share of the cost (3 dentists, >= 40 %, at least 6 active)', () => {
    it('47 % here, and its button opens the table filtered to them', () => {
      const c = find(conclude(input()), 'few-dentists')!;
      expect(c.params).toMatchObject({ count: 3, percent: 47 });
      expect(c.action).toEqual({ kind: 'dentists', focus: 'top-cost' });
    });
    it('is skipped while the table has not loaded, and with fewer than six active dentists', () => {
      expect(ids(conclude(input({ dentists: null })))).not.toContain('few-dentists');
      expect(ids(conclude(input({ dentists: dentistViews(makeDentists(5).dentists, 1, makePrices()) })))).not.toContain('few-dentists');
    });
  });

  describe('the files held against the free file store (10 GB)', () => {
    const withBytes = (teamBytes: number) => {
      const s = makeSummary();
      return { ...s, storage: { ...s.storage, totals: { ...s.storage.totals, teamBytes } } };
    };
    it('without a history: under half is fine (keep, no button), from half it is a fix with a Settings button', () => {
      expect(find(conclude(input()), 'files-share')).toMatchObject({ tone: 'keep', action: { kind: 'none' }, params: { percent: 20 } });
      const half = find(conclude(input({ summary: withBytes(4_960_000_000) })), 'files-watch')!; // 4.96 + 0.2 (the others) = 5.16 GB
      expect(half).toMatchObject({ tone: 'fix' });
      expect(half.action).toMatchObject({ kind: 'link', to: '/admin/settings' });
    });
    it('with a growth rate it says in how many months the free store ends', () => {
      // 2.0 GB held, 10 free, growing 0.5 GB a month: 8 / 0.5 = 16 months -> a thing to watch
      const slow = find(conclude(input({ growthBytesPerDay: 500_000_000 / 30 })), 'files-ends')!;
      expect(slow).toMatchObject({ tone: 'grow', params: { months: 16, count: 16 } });
      // 2 GB a month: 4 months -> a fix
      const fast = find(conclude(input({ growthBytesPerDay: 2_000_000_000 / 30 })), 'files-ends')!;
      expect(fast).toMatchObject({ tone: 'fix', params: { months: 4 } });
    });
    it('says it is full from 10 GB, and says nothing before the first daily count', () => {
      expect(find(conclude(input({ summary: withBytes(10_000_000_000) })), 'files-full')).toMatchObject({ tone: 'fix' });
      const none = makeSummary();
      expect(ids(conclude(input({ summary: { ...none, storage: { ...none.storage, day: null } } })))).not.toContain('files-share');
    });
  });

  describe("file-store writes dominate the file store's cost (>= 70 %)", () => {
    it('83 % here, led by the library: the library sync', () => {
      expect(find(conclude(input()), 'kv-writes-library')!.params).toMatchObject({ percent: 83, feature: 'library' });
    });
    it('names another group when that one writes most; quiet when reads are the bigger part or the cost is trivial', () => {
      const s = makeSummary();
      const features = s.features.map((f) => (f.feature === 'library' ? { ...f, current: { ...f.current, kvWrites: 0 } } : f.feature === 'patient_pages' ? { ...f, current: { ...f.current, kvWrites: 900_000 } } : f));
      expect(find(conclude(input({ summary: { ...s, features } })), 'kv-writes')!.params.feature).toBe('patient_pages');
      const readHeavy = { ...s, totals: { ...s.totals, kvReads: 20_000_000 } }; // reads 10.00 against writes 5.00 -> 33 %
      expect(ids(conclude(input({ summary: readHeavy })))).not.toContain('kv-writes-library');
      const trivial = { ...s, totals: { ...s.totals, kvWrites: 10_000, kvReads: 1_000 } };
      expect(ids(conclude(input({ summary: trivial })))).not.toContain('kv-writes-library');
    });
  });

  describe('what one active dentist costs a month (safe <= 0.50, high >= 2.00)', () => {
    const at = (active: number, over: Partial<UsageSummary> = {}) => conclude(input({ summary: makeSummary({ activeDentists: active, ...over }) })).find((c) => c.id.startsWith('pricing'))!;
    it('0.08 is safe (keep)', () => expect(at(240)).toMatchObject({ id: 'pricing-safe', tone: 'keep' }));
    it('between the two is worth watching (19.13 / 20 = 0.96)', () => expect(at(20)).toMatchObject({ id: 'pricing-watch', tone: 'grow' }));
    it('from 2.00 it is a problem, but only with at least 10 active dentists (fewer, and the base dominates)', () => {
      const dear = { totals: { ...makeSummary().totals, rowsWritten: 50_000_000 } }; // 19.13 -> 64.13 a month
      expect(at(10, dear)).toMatchObject({ id: 'pricing-high', tone: 'fix' }); // 6.41 each
      expect(at(9, dear)).toMatchObject({ id: 'pricing-watch', tone: 'grow' });
    });
  });

  describe('which hosting', () => {
    it('stay on Cloudflare while no other costs at least half less; its button goes to the comparison', () => {
      expect(find(conclude(input()), 'hosting-stay')).toMatchObject({ tone: 'keep', action: { kind: 'hosting' } });
    });
    it('names the cheaper one when it saves at least half', () => {
      const c = find(conclude(input({ prices: makePrices({ server: { monthlyEur: 8, includedTb: 20 } }) })), 'hosting-cheaper')!;
      expect(c).toMatchObject({ tone: 'grow', params: { hosting: 'server', price: 8 } });
      expect(c.params.cloudflareUsd).toBeCloseTo(19.13, 6);
    });
  });

  describe('dentists far above the typical one (20 x the median, at least 500 requests)', () => {
    it('3 of them here; its button opens the table filtered to them', () => {
      expect(find(conclude(input()), 'heavy-dentists')).toMatchObject({ tone: 'fix', params: { count: 3, times: 20 }, action: { kind: 'dentists', focus: 'heavy' } });
    });
    it('none when everybody is alike', () => {
      const even = makeDentists().dentists.map((d) => ({ ...d, counters: { ...d.counters, requests: 60_000 } }));
      expect(ids(conclude(input({ dentists: dentistViews(even, 1, makePrices()) })))).not.toContain('heavy-dentists');
    });
  });

  it('never shows more than seven lines, fixes before watches before keeps', () => {
    const list = conclude(input({ growthBytesPerDay: 2_000_000_000 / 30 }));
    const rank = { fix: 0, grow: 1, keep: 2 } as const;
    const ranks = list.map((c) => rank[c.tone]);
    expect(ranks).toEqual([...ranks].sort());
    expect(list.length).toBeLessThanOrEqual(7);
  });
});
