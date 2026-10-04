import { describe, expect, it } from 'vitest';
import {
  MAX_SEGMENT_CONDITIONS,
  OPS_BY_KIND,
  SEGMENT_FIELDS,
  SEGMENT_FIELD_IDS,
  SEGMENT_OPS,
  conditionProblem,
  countConditions,
  ruleIssues,
  segmentCreateSchema,
  segmentPatchSchema,
  segmentPreviewSchema,
  segmentRuleSchema,
  type SegmentRule,
} from './segments.js';
import { OPPORTUNITY_IDS } from './insights.js';

const ok = (rule: unknown) => segmentRuleSchema.safeParse(rule).success;

describe('segment field table', () => {
  it('has one entry for every id, with the allowed operators of its kind', () => {
    expect(Object.keys(SEGMENT_FIELDS).sort()).toEqual([...SEGMENT_FIELD_IDS].sort());
    expect(SEGMENT_FIELD_IDS).toHaveLength(17);
    expect(OPS_BY_KIND.enum).toEqual(['eq', 'neq', 'in']);
    expect(OPS_BY_KIND.bool).toEqual(['eq', 'neq', 'in']);
    expect(OPS_BY_KIND.number).toEqual(['lt', 'lte', 'gt', 'gte', 'between']);
    for (const id of SEGMENT_FIELD_IDS) {
      const def = SEGMENT_FIELDS[id];
      expect(def.label.en.length, id).toBeGreaterThan(0);
      expect(def.label.ar.length, id).toBeGreaterThan(0);
      expect(def.help.en.length, id).toBeGreaterThan(0);
    }
  });
});

describe('segment rule validation', () => {
  it('accepts all/any rules with one level of nesting', () => {
    expect(ok({ all: [{ field: 'planState', op: 'eq', value: 'trial' }] })).toBe(true);
    expect(ok({ any: [{ field: 'creditsLeft', op: 'lte', value: 1 }, { field: 'governorate', op: 'in', value: ['cairo', 'giza'] }] })).toBe(true);
    expect(
      ok({
        all: [
          { field: 'hasPaid', op: 'eq', value: false },
          { any: [{ field: 'daysSinceActive', op: 'between', value: [7, 30] }, { field: 'specialty', op: 'eq', value: 'ortho' }] },
        ],
      }),
    ).toBe(true);
    expect(countConditions({ all: [{ field: 'hasPaid', op: 'eq', value: false }, { any: [{ field: 'level', op: 'eq', value: 'gold' }, { field: 'level', op: 'eq', value: 'silver' }] }] })).toBe(3);
  });

  it('rejects unknown fields and operators, wrong value types and out-of-range values, with a code', () => {
    const issues = (rule: unknown) => ruleIssues(rule).map((i) => i.code);
    expect(issues({ all: [{ field: 'passwordHash', op: 'eq', value: 'x' }] })).toEqual(['field_invalid']);
    expect(issues({ all: [{ field: 'users.email', op: 'eq', value: 'x' }] })).toEqual(['field_invalid']);
    expect(issues({ all: [{ field: 'governorate', op: 'like', value: 'c%' }] })).toEqual(['op_invalid']);
    expect(issues({ all: [{ field: 'governorate', op: 'lt', value: 'cairo' }] })).toEqual(['op_invalid']); // enums are not ordered
    expect(issues({ all: [{ field: 'creditsLeft', op: 'eq', value: 3 }] })).toEqual(['op_invalid']); // numbers: lt lte gt gte between only
    expect(issues({ all: [{ field: 'governorate', op: 'eq', value: 'atlantis' }] })).toEqual(['value_invalid']);
    expect(issues({ all: [{ field: 'governorate', op: 'eq', value: 5 }] })).toEqual(['value_invalid']);
    expect(issues({ all: [{ field: 'trialUsedUp', op: 'eq', value: 'yes' }] })).toEqual(['value_invalid']);
    expect(issues({ all: [{ field: 'creditsLeft', op: 'gt', value: -1 }] })).toEqual(['value_invalid']);
    expect(issues({ all: [{ field: 'creditsLeft', op: 'gt', value: 1.5 }] })).toEqual(['value_invalid']);
    expect(issues({ all: [{ field: 'creditsLeft', op: 'gt', value: 1e12 }] })).toEqual(['value_invalid']);
    expect(issues({ all: [{ field: 'creditsLeft', op: 'gt', value: '1' }] })).toEqual(['value_invalid']);
    expect(issues({ all: [{ field: 'creditsLeft', op: 'between', value: [5, 1] }] })).toEqual(['value_invalid']);
    expect(issues({ all: [{ field: 'creditsLeft', op: 'between', value: [1] }] })).toEqual(['value_invalid']);
    expect(issues({ all: [{ field: 'governorate', op: 'in', value: [] }] })).toEqual(['value_invalid']);
    expect(issues({ all: [{ field: 'governorate', op: 'in', value: ['cairo', 'cairo'] }] })).toEqual(['value_invalid']);
    expect(issues({ all: [{ field: 'governorate', op: 'in', value: 'cairo' }] })).toEqual(['value_invalid']);
    expect(issues({ all: [{ field: 'specialty', op: 'eq', value: 'Ortho; drop table users' }] })).toEqual(['value_invalid']);
    expect(issues({ all: [{ field: 'level', op: 'eq', value: 'emerald' }] })).toEqual(['value_invalid']);
    expect(issues({ all: [{ field: 'level', op: 'eq', value: 'platinum' }] })).toEqual([]);
    expect(issues({ all: [{ field: 'planState', op: 'eq', value: 'plan', extra: true }] })).toEqual(['condition_invalid']);
    expect(issues({ all: [{ field: 'planState', op: 'eq' }] })).toEqual(['condition_invalid']);
  });

  it('rejects empty, over-long, doubly nested and oddly shaped rules', () => {
    const cond = { field: 'trialUsedUp', op: 'eq', value: true };
    expect(ok({ all: [] })).toBe(false);
    expect(ok({ all: Array.from({ length: MAX_SEGMENT_CONDITIONS }, () => cond) })).toBe(true);
    expect(ok({ all: Array.from({ length: MAX_SEGMENT_CONDITIONS + 1 }, () => cond) })).toBe(false);
    // 12 in total counts conditions inside groups too
    expect(ok({ all: [{ any: Array.from({ length: 7 }, () => cond) }, { any: Array.from({ length: 6 }, () => cond) }] })).toBe(false);
    expect(ok({ all: [{ any: Array.from({ length: 6 }, () => cond) }, { any: Array.from({ length: 6 }, () => cond) }] })).toBe(true);
    expect(ok({ all: [{ any: [{ all: [cond] }] }] })).toBe(false); // a group holds conditions only
    expect(ok({ all: [cond], any: [cond] })).toBe(false);
    expect(ok({ all: [{ any: [] }] })).toBe(false);
    expect(ok({ not: [cond] })).toBe(false);
    for (const junk of [null, undefined, 1, 'all', [], [cond], {}, { all: 'x' }, { all: null }, { all: {} }]) expect(ok(junk)).toBe(false);
  });

  it('rejects dangerous keys and values as plain unknowns', () => {
    expect(ok(JSON.parse('{"__proto__": [], "all": []}'))).toBe(false);
    expect(ok(JSON.parse('{"all": [{"__proto__": {}, "field": "trialUsedUp", "op": "eq", "value": true}]}'))).toBe(false);
    expect(ok({ all: [{ field: 'constructor', op: 'eq', value: true }] })).toBe(false);
    expect(ok({ all: [{ field: 'toString', op: 'eq', value: true }] })).toBe(false);
  });

  it('fuzz: random garbage and random mutations of a valid rule never pass unless they are really valid', () => {
    let seed = 12345;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    const junkValues: unknown[] = [null, undefined, true, false, 0, -1, 1.5, 1e21, NaN, '', 'x', "x'; drop table users;--", '__proto__', [], [1], ['a'], {}, { all: [] }, Symbol.iterator.toString()];
    const randomValue = (): unknown => pick(junkValues);
    const validCondition = (): unknown => {
      const field = pick(SEGMENT_FIELD_IDS);
      const def = SEGMENT_FIELDS[field];
      const op = pick(OPS_BY_KIND[def.kind]);
      const one = def.kind === 'bool' ? random() < 0.5 : def.kind === 'number' ? Math.floor(random() * 50) : pick(def.values ?? ['ortho', 'endo']);
      return { field, op, value: op === 'in' ? [one] : op === 'between' ? [0, 60] : one };
    };
    const randomCondition = (): unknown => (random() < 0.6 ? validCondition() : junkCondition());
    const junkCondition = (): unknown => ({
      field: random() < 0.6 ? pick(SEGMENT_FIELD_IDS) : randomValue(),
      op: random() < 0.6 ? pick(SEGMENT_OPS) : randomValue(),
      value: random() < 0.5 ? randomValue() : [randomValue(), randomValue()],
    });
    let valid = 0;
    for (let i = 0; i < 3000; i++) {
      const nodes = Array.from({ length: 1 + Math.floor(random() * 14) }, () => (random() < 0.2 ? { [pick(['all', 'any', 'or'])]: Array.from({ length: Math.floor(random() * 4) }, randomCondition) } : randomCondition()));
      const rule = { [pick(['all', 'any', 'and'])]: nodes };
      const parsed = segmentRuleSchema.safeParse(rule);
      // whatever passes must really be valid by the strict checks, and fit the limits
      if (parsed.success) {
        valid += 1;
        expect(ruleIssues(rule)).toEqual([]);
        expect(countConditions(rule as unknown as SegmentRule)).toBeLessThanOrEqual(MAX_SEGMENT_CONDITIONS);
      } else {
        expect(parsed.error.issues.length).toBeGreaterThan(0);
      }
    }
    // the fuzzer is not blind: some of its rules are valid
    expect(valid).toBeGreaterThan(0);
  });

  it('every operator of every field accepts a sample value of its own type and refuses a value of another type', () => {
    for (const id of SEGMENT_FIELD_IDS) {
      const def = SEGMENT_FIELDS[id];
      const good = def.kind === 'bool' ? true : def.kind === 'number' ? 1 : (def.values?.[0] ?? 'ortho');
      const bad = def.kind === 'number' ? 'one' : 12345;
      for (const op of OPS_BY_KIND[def.kind]) {
        const value = (v: unknown) => (op === 'in' ? [v] : op === 'between' ? [v, v] : v);
        expect(conditionProblem({ field: id, op, value: value(good) }), `${id} ${op}`).toBeNull();
        expect(conditionProblem({ field: id, op, value: value(bad) }), `${id} ${op}`).not.toBeNull();
      }
      for (const op of SEGMENT_OPS.filter((o) => !OPS_BY_KIND[def.kind].includes(o))) expect(conditionProblem({ field: id, op, value: good }), `${id} ${op}`).toBe('op_invalid');
    }
  });
});

describe('how many values one rule may carry', () => {
  it('at most 40 in total (they all become bound SQL parameters, and D1 allows 100 per statement)', () => {
    const many = { field: 'governorate', op: 'in', value: [...SEGMENT_FIELDS.governorate.values!] } as const; // 28 values
    const levels = { field: 'level', op: 'in', value: ['bronze', 'silver', 'gold'] } as const;
    const more = (n: number) => Array.from({ length: n }, (_, i) => ({ field: 'creditsLeft', op: 'gte', value: i }));
    expect(ruleIssues({ all: [many, ...more(11)] })).toEqual([]); // 28 + 11 = 39
    expect(ruleIssues({ all: [many, levels, ...more(9)] })).toEqual([]); // 28 + 3 + 9 = 40
    expect(ruleIssues({ all: [many, levels, ...more(10)] }).map((i) => i.code)).toEqual(['too_many_values']); // 41
    // a range counts two, inside a group too
    expect(ruleIssues({ all: [many, { any: [{ field: 'creditsLeft', op: 'between', value: [1, 5] }, ...more(10)] }] }).map((i) => i.code)).toEqual([]); // 28 + 2 + 10 = 40
    expect(ruleIssues({ all: [many, { any: [{ field: 'creditsLeft', op: 'between', value: [1, 5] }, { field: 'invitedCount', op: 'between', value: [1, 5] }, ...more(9)] }] }).map((i) => i.code)).toEqual(['too_many_values']); // 28 + 4 + 9 = 41 (and 12 conditions)
  });
});

describe('segment request bodies', () => {
  const rule = { all: [{ field: 'planState', op: 'eq', value: 'trial' }] };

  it('create needs a name and a valid rule, and refuses extra keys', () => {
    expect(segmentCreateSchema.safeParse({ name: 'Trial', rule }).success).toBe(true);
    expect(segmentCreateSchema.safeParse({ name: '  ', rule }).success).toBe(false);
    expect(segmentCreateSchema.safeParse({ name: 'x'.repeat(81), rule }).success).toBe(false);
    expect(segmentCreateSchema.safeParse({ name: 'Trial', rule: { all: [] } }).success).toBe(false);
    expect(segmentCreateSchema.safeParse({ name: 'Trial', rule, builtinId: 'quiet_14d' }).success).toBe(false);
    expect(segmentCreateSchema.safeParse({ rule }).success).toBe(false);
  });

  it('patch needs at least one field; preview takes a rule, a built-in id or a saved segment', () => {
    expect(segmentPatchSchema.safeParse({}).success).toBe(false);
    expect(segmentPatchSchema.safeParse({ description: null }).success).toBe(true);
    expect(segmentPatchSchema.safeParse({ rule }).success).toBe(true);
    expect(segmentPreviewSchema.safeParse({ rule }).success).toBe(true);
    for (const id of OPPORTUNITY_IDS) expect(segmentPreviewSchema.safeParse({ builtinId: id }).success).toBe(true);
    expect(segmentPreviewSchema.safeParse({ builtinId: 'nope' }).success).toBe(false);
    expect(segmentPreviewSchema.safeParse({ segmentId: '5e6d0c00-0000-4000-8000-000000000001' }).success).toBe(true);
    expect(segmentPreviewSchema.safeParse({}).success).toBe(false);
  });
});
