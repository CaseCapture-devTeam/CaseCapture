import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { SEED_CASES, bump, countOptions, loadUsage, readCounts, recordUse, resetUsageCache, seedUsage, topUsed, usageKey } from './usage';

const settle = async () => {
  // let the queued write (and the seed before it) finish
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 5));
};

beforeAll(async () => {
  await openUserDb('tooth-usage-test');
});
afterAll(() => deleteUserDb('tooth-usage-test'));
beforeEach(async () => {
  await db.kv.clear();
  await db.cases.clear();
  resetUsageCache();
});

const caseWith = (widgets: Record<string, unknown>, over: Partial<ReturnType<typeof blankCase>> = {}) => ({ ...blankCase(getSpecialty('endo')), widgets, ...over });

describe('the counters', () => {
  it('reads only well-formed ids with positive whole numbers', () => {
    expect(readCounts({ crown: 3, 'crown.zirconia': 2.7, bad: -1, 'x y': 4, zero: 0, str: '5', nan: Number.NaN })).toEqual({ crown: 3, 'crown.zirconia': 2 });
    expect(readCounts(null)).toEqual({});
    expect(readCounts([1, 2])).toEqual({});
    expect(readCounts('x')).toEqual({});
  });

  it('bump adds one use and leaves the input alone; a bad id changes nothing', () => {
    const a = { crown: 1 };
    const b = bump(a, 'crown');
    expect(b).toEqual({ crown: 2 });
    expect(a).toEqual({ crown: 1 });
    expect(bump(b, 'rct.post')).toEqual({ crown: 2, 'rct.post': 1 });
    expect(bump(b, 'not an id')).toBe(b);
  });

  it('keeps the most used options when it grows past its limit', () => {
    let counts: Record<string, number> = {};
    for (let i = 0; i < 130; i++) counts[`u_${String(i).padStart(4, '0')}`] = i + 1;
    counts = bump(counts, 'u_0000'); // the least used, used again now
    expect(Object.keys(counts).length).toBeLessThanOrEqual(120);
    expect(counts.u_0000).toBeGreaterThan(0); // the one just used stays
    expect(counts.u_0129).toBe(130);
  });

  it('topUsed: most used first, same order every time, leaving out what is shown elsewhere', () => {
    const counts = { crown: 5, rct: 9, 'crown.zirconia': 5, caries: 2, implant: 1 };
    expect(topUsed(counts)).toEqual(['rct', 'crown', 'crown.zirconia', 'caries']);
    expect(topUsed(counts, { skip: new Set(['rct', 'crown']) })).toEqual(['crown.zirconia', 'caries', 'implant']);
    expect(topUsed(counts, { offered: (id) => id !== 'rct', limit: 2 })).toEqual(['crown', 'crown.zirconia']);
    expect(topUsed({})).toEqual([]);
  });
});

describe('counting the cases that already exist', () => {
  it('counts one use per tooth that holds the option, on both sides, through the tolerant parsers', () => {
    const counted = countOptions([
      caseWith({
        teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 16: { status: ['caries.deep'] }, 26: { status: ['caries.deep', 'crown'] } } },
        teethPlan: { formatVersion: 1, teeth: { 16: { plan: ['rct', 'crown.zirconia'] }, 26: { plan: ['rct'] } } },
      }),
      caseWith({ teeth: 'garbage', teethPlan: { teeth: { 99: { plan: ['rct'] }, 11: { plan: 5 } } } }),
      caseWith({}),
    ]);
    expect(counted.findings).toEqual({ 'caries.deep': 2, crown: 1 });
    expect(counted.plan).toEqual({ rct: 2, 'crown.zirconia': 1 });
  });
});

describe('storing', () => {
  it('seeds from the newest cases once, when nothing is stored yet, and never counts a deleted case', async () => {
    await db.cases.bulkAdd([
      caseWith({ teethPlan: { formatVersion: 1, teeth: { 16: { plan: ['rct'] } } } }, { id: 'a', updatedAt: 3 }),
      caseWith({ teethPlan: { formatVersion: 1, teeth: { 16: { plan: ['rct', 'crown'] } } } }, { id: 'b', updatedAt: 2 }),
      caseWith({ teethPlan: { formatVersion: 1, teeth: { 16: { plan: ['extraction'] } } } }, { id: 'c', updatedAt: 1, deletedAt: 9 }),
    ]);
    await seedUsage();
    expect(await kvGet(usageKey('plan'), null)).toEqual({ rct: 2, crown: 1 });
    expect(await kvGet(usageKey('findings'), null)).toEqual({}); // stored, so it is not seeded again
    // a second time changes nothing, even with new cases
    await db.cases.add(caseWith({ teethPlan: { formatVersion: 1, teeth: { 16: { plan: ['implant'] } } } }, { id: 'd', updatedAt: 10 }));
    resetUsageCache();
    await seedUsage();
    expect(await kvGet(usageKey('plan'), null)).toEqual({ rct: 2, crown: 1 });
    expect(await loadUsage('plan')).toEqual({ rct: 2, crown: 1 });
  });

  it('reads at most the newest 200 cases', async () => {
    expect(SEED_CASES).toBe(200);
    const rows = Array.from({ length: 205 }, (_, i) => caseWith({ teethPlan: { formatVersion: 1, teeth: { 16: { plan: [i < 200 ? 'rct' : 'extraction'] } } } }, { id: `c${i}`, updatedAt: 1000 - i }));
    // the 5 oldest are the extractions
    rows.slice(200).forEach((r, i) => (r.updatedAt = i));
    rows.slice(0, 200).forEach((r, i) => (r.updatedAt = 1000 + i));
    await db.cases.bulkAdd(rows);
    await seedUsage();
    expect(await kvGet(usageKey('plan'), null)).toEqual({ rct: 200 });
  });

  it('does not seed when a counter is already stored', async () => {
    await kvSet(usageKey('plan'), { crown: 4 });
    await db.cases.add(caseWith({ teethPlan: { formatVersion: 1, teeth: { 16: { plan: ['rct'] } } } }, { id: 'a' }));
    await seedUsage();
    expect(await loadUsage('plan')).toEqual({ crown: 4 });
    expect(await kvGet(usageKey('findings'), null)).toBeNull();
  });

  it('counts an option when it is applied, per side, and adds to the seeded past', async () => {
    await db.cases.add(caseWith({ teethPlan: { formatVersion: 1, teeth: { 16: { plan: ['rct'] } } } }, { id: 'a' }));
    recordUse('plan', 'rct');
    recordUse('plan', 'crown.zirconia');
    recordUse('findings', 'caries');
    await settle();
    expect(await kvGet(usageKey('plan'), null)).toEqual({ rct: 2, 'crown.zirconia': 1 });
    expect(await kvGet(usageKey('findings'), null)).toEqual({ caries: 1 });
    expect(await loadUsage('plan')).toEqual({ rct: 2, 'crown.zirconia': 1 });
  });

  it('keeps counting on top of what is stored, after a restart', async () => {
    await kvSet(usageKey('plan'), { crown: 4 });
    await kvSet(usageKey('findings'), {});
    recordUse('plan', 'crown');
    await settle();
    expect(await kvGet(usageKey('plan'), null)).toEqual({ crown: 5 });
    resetUsageCache(); // a new session
    recordUse('plan', 'rct');
    await settle();
    expect(await kvGet(usageKey('plan'), null)).toEqual({ crown: 5, rct: 1 });
  });
});
