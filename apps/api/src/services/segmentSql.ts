import { sql, type SQL } from 'drizzle-orm';
import {
  OPPORTUNITY_IDS,
  PLAN_STATES,
  SEGMENT_FIELDS,
  SEGMENT_FIELD_IDS,
  ruleIssues,
  type OpportunityId,
  type SegmentCondition,
  type SegmentFacts,
  type SegmentFieldId,
  type SegmentGroup,
  type SegmentRule,
  type SegmentScalar,
} from '@casecapture/shared';
import { DAY_MS } from '../lib/billingMath.js';
import { OPPORTUNITIES, dentistRowsSql, type OpportunityContext } from './insightOpportunities.js';

/**
 * SEGMENT COMPILERS. A segment rule (packages/shared/src/segments.ts) is turned into a decision for a dentist in TWO ways that
 * must always agree:
 *   - `toSql(rule, ctx)`  a SQL condition over the per-dentist row `d` of the Insights page (`dentistRowsSql(ctx, { segmentFacts: true })`),
 *                         used to COUNT and LIST a segment (console) - one statement for thousands of dentists.
 *   - `matches(rule, facts)` the same decision in JavaScript for ONE dentist's facts, used when that dentist syncs.
 * `segmentSql.test.ts` runs both over a matrix of dentists and rules and requires identical membership.
 *
 * Safety: the SQL text is never built from input. A field name only selects a hand-written expression out of `FIELD_SQL` (an
 * exhaustive table over the whitelisted ids), operators select fixed fragments, and every value from the rule is a BOUND parameter.
 * A rule that does not validate is refused before it gets here (`ruleIssues`); this file checks again and throws.
 *
 * The facts are defined ONCE, in `FIELD_SQL`: it reads the columns of `d`, which are the very definitions the Insights opportunities
 * use ("trial used up", "has a plan", wallet cases, last active...). The facts a sync needs (`factsSql`) are computed by the SAME
 * expressions, so SQL and JavaScript cannot disagree about what a dentist IS, only (and testably) about how a condition compares.
 *
 * Unknown facts (NULL: no governorate answered, no plan running, levels off) never match any condition on them.
 */

const DAY = String(DAY_MS);

/** Field -> SQL expression over `d` (see `dentistRowsSql` with `segmentFacts`). Exhaustive: adding a field id without a row here is a type error. */
export const FIELD_SQL: Record<SegmentFieldId, (ctx: OpportunityContext) => SQL> = {
  // Plan = a subscription is running; trial = no plan and free cases left; none = no plan and none left.
  planState: () => sql.raw(`case when d.has_plan = 1 then 'plan' when d.trial_used < d.trial_limit then 'trial' else 'none' end`),
  trialUsedUp: () => sql.raw('(d.trial_used >= d.trial_limit)'),
  hasPaid: () => sql.raw('d.paid'),
  creditsLeft: () => sql.raw('d.wallet_cases'),
  // Whole days (rounded up) until the last running or queued plan ends; unknown without a plan.
  planEndsInDays: () => sql.raw(`case when d.has_plan = 1 and d.plan_end_at is not null then (d.plan_end_at - d.now_ms + ${DAY_MS - 1}) / ${DAY} end`),
  casesLast30d: () => sql.raw('d.cases_30d'),
  exportedEver: () => sql.raw('d.has_export'),
  // Whole days since the first export on record (case fingerprints); unknown when there is none.
  daysSinceFirstExport: () => sql.raw('case when d.first_export_at is not null then max(0, (d.now_ms - d.first_export_at) / ' + DAY + ') end'),
  // Whole days since the later of sign-in and last sync; counted from sign-up when there was neither.
  daysSinceActive: () => sql.raw(`max(0, (d.now_ms - coalesce(d.last_active_at, d.created_at)) / ${DAY})`),
  daysSinceSignup: () => sql.raw(`max(0, (d.now_ms - d.created_at) / ${DAY})`),
  specialty: () => sql.raw('d.specialty'),
  governorate: () => sql.raw('d.governorate'),
  clinicType: () => sql.raw('d.clinic_type'),
  invitedCount: () => sql.raw('d.invited_count'),
  // The highest loyalty tier reached by the dentist's charged cases; unknown while levels are switched off.
  level: (ctx) => {
    const tiers = [...(ctx.levelTiers ?? [])].sort((a, b) => b.minCases - a.minCases);
    if (tiers.length === 0) return sql`null`;
    return sql`case ${sql.join(
      tiers.map((t) => sql`when d.cases_total >= ${t.minCases} then ${t.id}`),
      sql` `,
    )} end`;
  },
  marketingOptIn: () => sql.raw('d.marketing_opt_in'),
  emailVerified: () => sql.raw('d.email_verified'),
};

// ---------------------------------------------------------------- rule -> SQL

function assertValid(rule: unknown): asserts rule is SegmentRule {
  const issues = ruleIssues(rule);
  if (issues.length > 0) throw new Error(`Invalid segment rule: ${issues[0]!.code}`);
}

/** Bound value of a rule value (booleans are stored as 0/1). */
const bound = (field: SegmentFieldId, v: SegmentScalar): string | number => (SEGMENT_FIELDS[field].kind === 'bool' ? (v ? 1 : 0) : (v as string | number));

function conditionSql(c: SegmentCondition, ctx: OpportunityContext): SQL {
  if (!Object.hasOwn(FIELD_SQL, c.field)) throw new Error('Unknown segment field');
  const expr = sql`(${FIELD_SQL[c.field](ctx)})`;
  switch (c.op) {
    case 'eq':
      return sql`${expr} = ${bound(c.field, c.value as SegmentScalar)}`;
    case 'neq':
      return sql`${expr} <> ${bound(c.field, c.value as SegmentScalar)}`;
    case 'in':
      return sql`${expr} in (${sql.join(
        (c.value as SegmentScalar[]).map((v) => sql`${bound(c.field, v)}`),
        sql`, `,
      )})`;
    case 'lt':
      return sql`${expr} < ${c.value as number}`;
    case 'lte':
      return sql`${expr} <= ${c.value as number}`;
    case 'gt':
      return sql`${expr} > ${c.value as number}`;
    case 'gte':
      return sql`${expr} >= ${c.value as number}`;
    case 'between': {
      const [lo, hi] = c.value as [number, number];
      return sql`${expr} between ${lo} and ${hi}`;
    }
  }
  throw new Error('Unknown segment operator');
}

const isGroup = (n: SegmentCondition | SegmentGroup): n is SegmentGroup => 'all' in n || 'any' in n;

function listOf(node: { all: (SegmentCondition | SegmentGroup)[] } | { any: (SegmentCondition | SegmentGroup)[] }): { op: 'and' | 'or'; items: (SegmentCondition | SegmentGroup)[] } {
  return 'all' in node ? { op: 'and', items: node.all } : { op: 'or', items: node.any };
}

function nodeSql(node: SegmentCondition | SegmentGroup, ctx: OpportunityContext): SQL {
  if (!isGroup(node)) return conditionSql(node, ctx);
  const { op, items } = listOf(node);
  return sql`(${sql.join(
    items.map((i) => nodeSql(i, ctx)),
    op === 'and' ? sql` and ` : sql` or `,
  )})`;
}

/** The SQL condition (over `d`) for a rule. Values are bound parameters. Throws on a rule that does not validate. */
export function toSql(rule: SegmentRule, ctx: OpportunityContext): SQL {
  assertValid(rule);
  return nodeSql(rule as unknown as SegmentGroup, ctx);
}

// ---------------------------------------------------------------- rule -> JavaScript

function conditionMatches(c: SegmentCondition, facts: SegmentFacts): boolean {
  const fact = facts[c.field] as SegmentScalar | null | undefined;
  if (fact === null || fact === undefined) return false;
  const v = c.value;
  switch (c.op) {
    case 'eq':
      return fact === v;
    case 'neq':
      return fact !== v;
    case 'in':
      return (v as SegmentScalar[]).includes(fact);
    case 'lt':
      return (fact as number) < (v as number);
    case 'lte':
      return (fact as number) <= (v as number);
    case 'gt':
      return (fact as number) > (v as number);
    case 'gte':
      return (fact as number) >= (v as number);
    case 'between': {
      const [lo, hi] = v as [number, number];
      return (fact as number) >= lo && (fact as number) <= hi;
    }
  }
  return false;
}

function nodeMatches(node: SegmentCondition | SegmentGroup, facts: SegmentFacts): boolean {
  if (!isGroup(node)) return conditionMatches(node, facts);
  const { op, items } = listOf(node);
  return op === 'and' ? items.every((i) => nodeMatches(i, facts)) : items.some((i) => nodeMatches(i, facts));
}

/** Does a dentist with these facts belong to the segment? Same answer as `toSql` for the same dentist. */
export function matches(rule: SegmentRule, facts: SegmentFacts): boolean {
  assertValid(rule);
  return nodeMatches(rule as unknown as SegmentGroup, facts);
}

// ---------------------------------------------------------------- facts of one dentist (a sync)

const FACT_PREFIX = 'f_';
const BUILTIN_PREFIX = 'b_';

/**
 * ONE statement: the facts of one active dentist (every segment field, computed by the `FIELD_SQL` expressions) and a 0/1 flag per
 * built-in group (the Insights definitions). No row = the account is not an active dentist (suspended or staff).
 */
export function factsSql(userId: string, ctx: OpportunityContext): SQL {
  const factColumns = SEGMENT_FIELD_IDS.map((f) => sql`(${FIELD_SQL[f](ctx)}) as ${sql.raw(FACT_PREFIX + f)}`);
  const builtinColumns = OPPORTUNITIES.map((o) => sql`(${sql.raw(o.when)}) as ${sql.raw(BUILTIN_PREFIX + o.id)}`);
  return sql`${dentistRowsSql(ctx, { userId, segmentFacts: true })} select d.id as id, ${sql.join([...factColumns, ...builtinColumns], sql`, `)} from d`;
}

const asBool = (v: unknown): boolean => Number(v) === 1;
const asNumber = (v: unknown): number => Number(v ?? 0);
const asTextOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/** The row of `factsSql` as typed facts (SQLite gives 0/1 for booleans and null for unknown). */
export function factsFromRow(row: Record<string, unknown>): SegmentFacts {
  const f = (name: SegmentFieldId) => row[FACT_PREFIX + name];
  const planState = String(f('planState'));
  return {
    planState: (PLAN_STATES as readonly string[]).includes(planState) ? (planState as SegmentFacts['planState']) : 'none',
    trialUsedUp: asBool(f('trialUsedUp')),
    hasPaid: asBool(f('hasPaid')),
    creditsLeft: asNumber(f('creditsLeft')),
    planEndsInDays: f('planEndsInDays') === null || f('planEndsInDays') === undefined ? null : Number(f('planEndsInDays')),
    casesLast30d: asNumber(f('casesLast30d')),
    exportedEver: asBool(f('exportedEver')),
    daysSinceFirstExport: f('daysSinceFirstExport') === null || f('daysSinceFirstExport') === undefined ? null : Number(f('daysSinceFirstExport')),
    daysSinceActive: asNumber(f('daysSinceActive')),
    daysSinceSignup: asNumber(f('daysSinceSignup')),
    specialty: asTextOrNull(f('specialty')),
    governorate: asTextOrNull(f('governorate')),
    clinicType: asTextOrNull(f('clinicType')),
    invitedCount: asNumber(f('invitedCount')),
    level: asTextOrNull(f('level')),
    marketingOptIn: asBool(f('marketingOptIn')),
    emailVerified: asBool(f('emailVerified')),
  };
}

/** Which built-in groups the dentist of a `factsSql` row belongs to. */
export function builtinFlagsFromRow(row: Record<string, unknown>): Record<OpportunityId, boolean> {
  const out = {} as Record<OpportunityId, boolean>;
  for (const id of OPPORTUNITY_IDS) out[id] = asBool(row[BUILTIN_PREFIX + id]);
  return out;
}

// ---------------------------------------------------------------- counting and listing

/** One statement: how many active dentists match the rule. */
export function countRuleSql(rule: SegmentRule, ctx: OpportunityContext): SQL {
  return sql`${dentistRowsSql(ctx, { segmentFacts: true })} select count(*) as n from d where ${toSql(rule, ctx)}`;
}

/** One statement: the first `limit` matching dentists, oldest account first (names only: the console shows them as a sanity check). */
export function sampleRuleSql(rule: SegmentRule, ctx: OpportunityContext, limit: number): SQL {
  return sql`${dentistRowsSql(ctx, { segmentFacts: true })} select d.id as id, (select u.name from users u where u.id = d.id) as name from d where ${toSql(rule, ctx)} order by d.created_at, d.id limit ${limit}`;
}

/** One statement: the active dentists of a built-in group. */
export function builtinSampleSql(id: OpportunityId, ctx: OpportunityContext, limit: number): SQL {
  const def = OPPORTUNITIES.find((o) => o.id === id);
  if (!def) throw new Error(`Unknown opportunity: ${id}`);
  return sql`${dentistRowsSql(ctx)} select d.id as id, (select u.name from users u where u.id = d.id) as name from d where ${sql.raw(def.when)} order by d.created_at, d.id limit ${limit}`;
}

/** The SQL condition (over `d`) for "this dentist is in the segment": a built-in group's Insights definition, or a saved rule. */
export function membershipSql(segment: { builtinId: string | null; rule: SegmentRule }, ctx: OpportunityContext): SQL {
  if (segment.builtinId) {
    const def = OPPORTUNITIES.find((o) => o.id === segment.builtinId);
    if (!def) throw new Error(`Unknown opportunity: ${segment.builtinId}`);
    return sql.raw(def.when);
  }
  return toSql(segment.rule, ctx);
}

/** One statement: how many dentists are in a built-in group. */
export function builtinCountSql(id: OpportunityId, ctx: OpportunityContext): SQL {
  const def = OPPORTUNITIES.find((o) => o.id === id);
  if (!def) throw new Error(`Unknown opportunity: ${id}`);
  return sql`${dentistRowsSql(ctx)} select count(*) as n from d where ${sql.raw(def.when)}`;
}
