import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  OPPORTUNITY_IDS,
  OPS_BY_KIND,
  SEGMENT_FIELDS,
  SEGMENT_FIELD_IDS,
  ruleIssues,
  type SegmentCondition,
  type SegmentFacts,
  type SegmentFieldId,
  type SegmentRule,
} from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { NOW, seedInsightsFixture, type FixtureIds } from '../test/insightsFixture.js';
import { appSettings, quotaLedger, users } from '../db/schema.js';
import { queryRows } from '../db/atomic.js';
import { readInsightSettings } from './adminInsights.js';
import { OPPORTUNITIES, dentistRowsSql, opportunityMembersSql, type OpportunityContext } from './insightOpportunities.js';
import { builtinFlagsFromRow, countRuleSql, factsFromRow, factsSql, matches, sampleRuleSql, toSql } from './segmentSql.js';
import { randomUUID } from 'node:crypto';

/** A small deterministic random generator (mulberry32), so a failing rule can be reproduced. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SAMPLE_VALUES: Record<SegmentFieldId, (string | number | boolean)[]> = {
  planState: ['trial', 'plan', 'none'],
  trialUsedUp: [true, false],
  hasPaid: [true, false],
  creditsLeft: [0, 1, 2, 5, 100],
  planEndsInDays: [0, 3, 5, 7, 18, 30],
  casesLast30d: [0, 1, 10, 11],
  exportedEver: [true, false],
  daysSinceFirstExport: [0, 3, 7, 30, 120],
  daysSinceActive: [0, 3, 14, 60, 120, 200],
  daysSinceSignup: [0, 3, 10, 30, 90, 150, 400],
  specialty: ['ortho', 'endo', 'perio', 'implant'],
  governorate: ['cairo', 'giza', 'alexandria', 'other'],
  clinicType: ['private', 'center', 'hospital', 'university'],
  invitedCount: [0, 1, 2],
  level: ['bronze', 'silver', 'gold'],
  marketingOptIn: [true, false],
  emailVerified: [true, false],
};

function conditionsFor(field: SegmentFieldId): SegmentCondition[] {
  const def = SEGMENT_FIELDS[field];
  const values = SAMPLE_VALUES[field];
  const out: SegmentCondition[] = [];
  for (const op of OPS_BY_KIND[def.kind]) {
    if (op === 'in') {
      out.push({ field, op, value: [values[0]!] }, { field, op, value: values.slice(0, 2) });
    } else if (op === 'between') {
      const nums = values as number[];
      out.push({ field, op, value: [nums[0]!, nums[1]!] }, { field, op, value: [nums[1]!, nums[nums.length - 1]!] });
    } else {
      for (const value of values) out.push({ field, op, value } as SegmentCondition);
    }
  }
  return out;
}

const ALL_CONDITIONS = SEGMENT_FIELD_IDS.flatMap(conditionsFor);

function randomRules(count: number): SegmentRule[] {
  const random = rng(20261002);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const rules: SegmentRule[] = [];
  for (let i = 0; i < count; i++) {
    const nodes = Array.from({ length: 1 + Math.floor(random() * 4) }, () => {
      if (random() < 0.3) {
        const inner = Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(ALL_CONDITIONS));
        return random() < 0.5 ? { all: inner } : { any: inner };
      }
      return pick(ALL_CONDITIONS);
    });
    rules.push(random() < 0.5 ? { all: nodes } : { any: nodes });
  }
  return rules;
}

describe('segment compilers: SQL and JavaScript agree', () => {
  let ctx: TestContext;
  let ids: FixtureIds;
  let octx: OpportunityContext;
  const facts = new Map<string, SegmentFacts>();
  const factRows = new Map<string, Record<string, unknown>>();

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    ids = await seedInsightsFixture(ctx.db);
    // Loyalty levels small enough for the fixture: silver from 1 charged case, gold from 3.
    await ctx.db.insert(appSettings).values({
      key: 'engagement',
      value: {
        celebrations: true,
        referrals: { enabled: true, inviterCredits: 2, inviteeCredits: 0, monthlyCap: 10, trigger: 'first_export' },
        checklist: true,
        monthlySummary: true,
        levels: {
          enabled: true,
          tiers: [
            { id: 'bronze', name: { en: 'Bronze', ar: 'b' }, minCases: 0, giftCredits: 0 },
            { id: 'silver', name: { en: 'Silver', ar: 's' }, minCases: 1, giftCredits: 0 },
            { id: 'gold', name: { en: 'Gold', ar: 'g' }, minCases: 3, giftCredits: 0 },
          ],
        },
      },
    });
    // People who opted out, did not verify their email, were invited, and answered the profile differently.
    await ctx.db.update(users).set({ marketingOptIn: false }).where(eq(users.id, ids.A));
    await ctx.db.update(users).set({ marketingOptIn: false, emailVerifiedAt: new Date(NOW - 86_400_000) }).where(eq(users.id, ids.F));
    await ctx.db.update(users).set({ emailVerifiedAt: new Date(NOW - 86_400_000) }).where(eq(users.id, ids.G));
    await ctx.db.update(users).set({ referredBy: ids.G }).where(eq(users.id, ids.H));
    await ctx.db.update(users).set({ referredBy: ids.G }).where(eq(users.id, ids.H2));
    await ctx.db.update(users).set({ referredBy: ids.A }).where(eq(users.id, ids.I));
    await ctx.db.update(users).set({ governorate: 'alexandria', clinicType: 'university', mainSpecialty: 'implant' }).where(eq(users.id, ids.G2));
    await ctx.db.update(users).set({ governorate: 'other' }).where(eq(users.id, ids.P));
    // One more charged case for A (silver) - F has two, Q three (gold) from the fixture.
    await ctx.db.insert(quotaLedger).values({ userId: ids.A, caseUuid: randomUUID(), eventId: randomUUID(), source: 'plan', countedAt: new Date(NOW - 5 * 86_400_000) });

    octx = { now: NOW, ...(await readInsightSettings(ctx.db)) };
    const all = await queryRows<{ id: string }>(ctx.db, sql`${dentistRowsSql(octx)} select id from d`);
    for (const { id } of all) {
      const [row] = await queryRows<Record<string, unknown>>(ctx.db, factsSql(id, octx));
      factRows.set(id, row!);
      facts.set(id, factsFromRow(row!));
    }
  });
  afterAll(() => ctx.close());

  const sqlMembers = async (rule: SegmentRule): Promise<string[]> =>
    (await queryRows<{ id: string }>(ctx.db, sql`${dentistRowsSql(octx, { segmentFacts: true })} select d.id as id from d where ${toSql(rule, octx)}`)).map((r) => r.id).sort();
  const jsMembers = (rule: SegmentRule): string[] => [...facts].filter(([, f]) => matches(rule, f)).map(([id]) => id).sort();

  it('computes facts for active dentists only (the suspended dentist and the staff member have none)', () => {
    expect(facts.size).toBe(19);
    expect(facts.has(ids.M)).toBe(false);
    expect(facts.has(ids.S)).toBe(false);
  });

  it('computes the facts the way the Insights definitions say', () => {
    const f = (k: keyof FixtureIds) => facts.get(ids[k])!;
    // F used both free cases (limit 2), never paid, no plan: plan state "none".
    expect(f('F')).toMatchObject({ trialUsedUp: true, hasPaid: false, planState: 'none', creditsLeft: 0, exportedEver: true, planEndsInDays: null });
    // G's plan runs out in 5 days with nothing queued and G paid; G invited H and H2.
    expect(f('G')).toMatchObject({ planState: 'plan', hasPaid: true, planEndsInDays: 5, invitedCount: 2, emailVerified: true });
    // G2's current plan ends in 3 days but a renewal is queued until 4 Nov (33 days).
    expect(f('G2')).toMatchObject({ planState: 'plan', planEndsInDays: 33, governorate: 'alexandria', specialty: 'implant', clinicType: 'university' });
    // A is brand new, exported once in the last 30 days, opted out of marketing, silver (one charged case).
    expect(f('A')).toMatchObject({ marketingOptIn: false, casesLast30d: 1, level: 'silver', specialty: 'ortho', governorate: 'cairo', invitedCount: 1, planState: 'trial', emailVerified: false });
    // H exported 11 different cases in the last 30 days; Q used 3 free cases of 5 (trial) and is gold.
    expect(f('H').casesLast30d).toBe(11);
    expect(f('Q')).toMatchObject({ planState: 'trial', trialUsedUp: false, level: 'gold' });
    // P topped up 5 cases and has no plan.
    expect(f('P')).toMatchObject({ creditsLeft: 5, hasPaid: true, planState: 'none' });
    // Days since the first export on record (case fingerprints): A's first was on 11 Aug, F's on 1 Mar; B never exported (unknown).
    expect(f('A').daysSinceFirstExport).toBe(52);
    expect(f('F').daysSinceFirstExport).toBe(214);
    expect(f('B').daysSinceFirstExport).toBeNull();
    // Days: T is exactly 3 days old; the activity of someone who never signed in counts from sign-up.
    expect(f('T').daysSinceSignup).toBe(3);
    // B signed up 10 days ago and never signed in (its stray app_opened event is older than the account and still counts as "latest activity"
    // only through the same rule Insights uses): the number is whatever that rule gives, never negative.
    expect(f('B').daysSinceActive).toBeGreaterThanOrEqual(0);
    expect(f('E')).toMatchObject({ daysSinceSignup: 1 });
  });

  it('knows the same built-in groups as the Insights definitions', async () => {
    for (const o of OPPORTUNITIES) {
      const viaInsights = (await queryRows<{ id: string }>(ctx.db, opportunityMembersSql(o.id, octx))).map((r) => r.id).sort();
      const viaFlags = [...factRows].filter(([, row]) => builtinFlagsFromRow(row)[o.id]).map(([id]) => id).sort();
      expect(viaFlags, o.id).toEqual(viaInsights);
    }
    expect(OPPORTUNITY_IDS.length).toBe(OPPORTUNITIES.length);
  });

  it('every single condition gives the same members in SQL and in JavaScript', async () => {
    expect(ALL_CONDITIONS.length).toBeGreaterThan(150);
    for (const condition of ALL_CONDITIONS) {
      const rule: SegmentRule = { all: [condition] };
      expect(jsMembers(rule), JSON.stringify(condition)).toEqual(await sqlMembers(rule));
    }
  });

  it('300 random rules (all/any, one level of nesting) give the same members in SQL and in JavaScript', async () => {
    let nonEmpty = 0;
    for (const rule of randomRules(300)) {
      const viaSql = await sqlMembers(rule);
      expect(jsMembers(rule), JSON.stringify(rule)).toEqual(viaSql);
      if (viaSql.length > 0) nonEmpty += 1;
    }
    // Not a vacuous test: plenty of the rules actually select somebody.
    expect(nonEmpty).toBeGreaterThan(60);
  });

  it('unknown facts never match: not Cairo does not include dentists who never answered', async () => {
    const rule: SegmentRule = { all: [{ field: 'governorate', op: 'neq', value: 'cairo' }] };
    const members = await sqlMembers(rule);
    expect(members).not.toContain(ids.E); // E never said where
    expect(members).toContain(ids.C); // C is in Giza
    expect(jsMembers(rule)).toEqual(members);
    // A dentist with no plan has no "plan ends in" days: such a rule only ever finds people with a plan.
    const planRule: SegmentRule = { all: [{ field: 'planEndsInDays', op: 'gte', value: 0 }] };
    expect(await sqlMembers(planRule)).toEqual([ids.G, ids.G2, ids.G3].sort());
  });

  it('the plan-ends rule finds the same dentists as the built-in "plan ends within 7 days" on this data', async () => {
    const viaRule = await sqlMembers({ all: [{ field: 'planEndsInDays', op: 'lte', value: 7 }] });
    const viaInsights = (await queryRows<{ id: string }>(ctx.db, opportunityMembersSql('plan_ends_7d', octx))).map((r) => r.id).sort();
    expect(viaRule).toEqual(viaInsights);
  });

  it('counts with the same condition (the console count)', async () => {
    const rule: SegmentRule = { any: [{ field: 'governorate', op: 'in', value: ['cairo', 'giza'] }, { all: [{ field: 'planState', op: 'eq', value: 'plan' }, { field: 'hasPaid', op: 'eq', value: true }] }] };
    const [row] = await queryRows<{ n: number }>(ctx.db, countRuleSql(rule, octx));
    expect(Number(row!.n)).toBe((await sqlMembers(rule)).length);
    expect(jsMembers(rule).length).toBe(Number(row!.n));
  });

  it('never puts a value into the SQL text: values are bound parameters', () => {
    const dialect = new SQLiteSyncDialect();
    const rule: SegmentRule = { all: [{ field: 'governorate', op: 'in', value: ['cairo', 'giza'] }, { field: 'specialty', op: 'eq', value: 'ortho' }, { field: 'creditsLeft', op: 'between', value: [2, 9] }] };
    const query = dialect.sqlToQuery(toSql(rule, octx));
    expect(query.params).toEqual(expect.arrayContaining(['cairo', 'giza', 'ortho', 2, 9]));
    for (const text of ['cairo', 'giza', 'ortho']) expect(query.sql).not.toContain(text);
  });

  it('even the largest allowed rule stays far below the 100 bound parameters Cloudflare D1 allows per statement', () => {
    const dialect = new SQLiteSyncDialect();
    const governorates = [...SEGMENT_FIELDS.governorate.values!];
    const rule: SegmentRule = {
      all: [
        { field: 'governorate', op: 'in', value: governorates },
        ...Array.from({ length: 11 }, (_, i) => ({ field: 'creditsLeft' as const, op: 'gte' as const, value: i })),
      ],
    };
    expect(ruleIssues(rule)).toEqual([]);
    const withTiers: OpportunityContext = { ...octx, levelTiers: [{ id: 'bronze', minCases: 0 }, { id: 'silver', minCases: 25 }, { id: 'gold', minCases: 100 }] };
    const sizes = {
      count: dialect.sqlToQuery(countRuleSql(rule, withTiers)).params.length,
      sample: dialect.sqlToQuery(sampleRuleSql(rule, withTiers, 20)).params.length,
      facts: dialect.sqlToQuery(factsSql('a-user-id', withTiers)).params.length,
    };
    for (const [name, n] of Object.entries(sizes)) expect(n, name).toBeLessThanOrEqual(90);
  });

  it('refuses a rule that does not validate, before it can reach SQL', () => {
    const bad = [
      { all: [{ field: 'users.password_hash', op: 'eq', value: 'x' }] },
      { all: [{ field: 'governorate', op: 'like', value: '%' }] },
      { all: [{ field: 'governorate', op: 'eq', value: "cairo' or '1'='1" }] },
      { all: [{ field: 'creditsLeft', op: 'lt', value: '1; drop table users' }] },
      { all: [] },
      { all: [{ field: 'planState', op: 'eq', value: 'plan', extra: 1 }] },
    ];
    for (const rule of bad) {
      expect(() => toSql(rule as unknown as SegmentRule, octx)).toThrow();
      expect(() => matches(rule as unknown as SegmentRule, facts.get(ids.A)!)).toThrow();
    }
  });
});
