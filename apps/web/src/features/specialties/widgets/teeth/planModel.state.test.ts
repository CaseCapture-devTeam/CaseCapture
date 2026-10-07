import { describe, expect, it } from 'vitest';
import { hasPlanData, parseToothPlan, clearPlanChart, pruneToothOverrides, setToothOverride, toothOverride, OVERRIDE_MAX, type ToothPlanData } from './planModel';
import { tool } from '../tools/teethPlan.tool';
import { showsPlanChart } from '@/features/cases/editor/PlanChartCard';
import { getSpecialty } from '@/app/stores';

const chart = (over: Record<string, unknown> = {}) => ({ formatVersion: 1, teeth: { '16': { plan: ['crown'] } }, ...over });
const bare = (): ToothPlanData => ({ formatVersion: 1, teeth: {} });

describe('the dentist\'s correction of a tooth (teethPlan._state)', () => {
  it('is read tolerantly: valid teeth, the two values, in chart order, at most 64', () => {
    const p = parseToothPlan(chart({ _state: { '26': 'open', '16': 'done', '99': 'done', '36': 'finished', '46': 5 } }));
    expect(p._state).toEqual({ '16': 'done', '26': 'open' });
    expect(Object.keys(p._state!)).toEqual(['16', '26']);
    const many = Object.fromEntries(['11', '12', '13', '14', '15', '16', '17', '18', '21', '22', '23', '24', '25', '26', '27', '28', '31', '32', '33', '34', '35', '36', '37', '38', '41', '42', '43', '44', '45', '46', '47', '48', '51', '52', '53', '54', '55', '61', '62', '63', '64', '65', '71', '72', '73', '74', '75', '81', '82', '83', '84', '85'].flatMap((f) => [[f, 'done']]));
    expect(Object.keys(parseToothPlan(chart({ _state: many }))._state!).length).toBeLessThanOrEqual(OVERRIDE_MAX);
  });

  it('garbage reads as no correction; nothing stored leaves no key', () => {
    for (const bad of [undefined, null, 'done', ['16'], 7, {}]) expect('_state' in parseToothPlan(chart({ _state: bad }))).toBe(false);
    expect(parseToothPlan(undefined)).toEqual({ formatVersion: 1, teeth: {} });
  });

  it('a tooth with no plan item can hold one, and it survives a re-read', () => {
    const p = setToothOverride(bare(), '16', 'done');
    expect(p).toEqual({ formatVersion: 1, teeth: {}, _state: { '16': 'done' } });
    expect(parseToothPlan(JSON.parse(JSON.stringify(p)))).toEqual(p);
    expect(toothOverride(p, '16')).toBe('done');
    expect(toothOverride(p, '26')).toBeUndefined();
    expect(toothOverride(undefined, '26')).toBeUndefined();
  });

  it('set replaces, null removes, an empty map takes the key away, a bad tooth number changes nothing', () => {
    let p = setToothOverride(bare(), '16', 'done');
    p = setToothOverride(p, '16', 'open');
    p = setToothOverride(p, '26', 'done');
    expect(p._state).toEqual({ '16': 'open', '26': 'done' });
    p = setToothOverride(p, '16', null);
    expect(p._state).toEqual({ '26': 'done' });
    p = setToothOverride(p, '26', null);
    expect('_state' in p).toBe(false);
    expect(setToothOverride(bare(), 'zz', 'done')).toEqual(bare());
    const before = bare();
    setToothOverride(before, '16', 'done');
    expect(before).toEqual(bare()); // the input is not changed
  });

  it('prune keeps the corrections of the given teeth only', () => {
    const p = setToothOverride(setToothOverride(setToothOverride(bare(), '16', 'done'), '26', 'open'), '36', 'done');
    expect(pruneToothOverrides(p, new Set(['16', '36']))._state).toEqual({ '16': 'done', '36': 'done' });
    expect('_state' in pruneToothOverrides(p, new Set())).toBe(false);
    expect(pruneToothOverrides(bare(), new Set(['16']))).toEqual(bare());
  });

  it('"Clear chart" clears the corrections with the teeth (and keeps the rest)', () => {
    const p = parseToothPlan(chart({ _state: { '16': 'done' }, _dismissed: ['x'], future: 1 }));
    const cleared = clearPlanChart(p);
    expect(cleared.teeth).toEqual({});
    expect('_state' in cleared).toBe(false);
    expect(cleared._dismissed).toEqual(['x']);
    expect((cleared as unknown as { future: number }).future).toBe(1);
  });

  it('an unknown top-level key is kept by this version, and `_state` is a top-level key (an older version keeps it as an unknown key)', () => {
    const p = parseToothPlan(chart({ _state: { '16': 'done' }, somethingNew: { a: 1 } }));
    expect(p._state).toEqual({ '16': 'done' });
    expect((p as unknown as Record<string, unknown>).somethingNew).toEqual({ a: 1 });
    // what an older version does with a key it does not know: it keeps it (see parseToothPlan's `...unknown`)
    const { _state: _drop, ...asOld } = p;
    expect(Object.keys(asOld)).toContain('somethingNew');
  });

  it('a chart whose teeth are empty is EMPTY everywhere, even with a correction on it', () => {
    const onlyCorrection = { formatVersion: 1, teeth: {}, _state: { '16': 'done' } };
    expect(hasPlanData(onlyCorrection)).toBe(false);
    expect(tool.def.isFilled(onlyCorrection)).toBe(false);
    expect(tool.def.pages!(onlyCorrection, {} as never)).toEqual([]);
    expect(tool.def.images!(onlyCorrection, 'en', { widgets: {} } as never)).toEqual({});
    // the Plan step shows the chart for a case only when the specialty offers it or it holds real plan data
    const sp = { ...getSpecialty('ortho'), widgets: [] } as Parameters<typeof showsPlanChart>[0];
    expect(showsPlanChart(sp, { teethPlan: onlyCorrection })).toBe(false);
    expect(showsPlanChart(sp, { teethPlan: chart({ _state: { '16': 'done' } }) })).toBe(true);
  });
});
