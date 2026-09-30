// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { defaultContentDoc } from '@casecapture/shared';
import { allowsPlan, catalogOptions, defaultsLockedForPlan, isAllPlans, normaliseAccess, orderPlans, planCount, setRow, toggleCell } from './accessLogic';
import { setAccess, setDefaults } from './docOps';

const PLANS = ['trial', 'basic', 'pro'];

describe('toggleCell', () => {
  it('unticking one plan of "all" lists the others', () => {
    expect(toggleCell('all', 'trial', false, PLANS)).toEqual(['basic', 'pro']);
  });
  it('ticking the last missing plan turns the list back into "all"', () => {
    expect(toggleCell(['basic', 'pro'], 'trial', true, PLANS)).toBe('all');
  });
  it('a missing entry counts as everyone', () => {
    expect(toggleCell(undefined, 'pro', false, PLANS)).toEqual(['trial', 'basic']);
    expect(toggleCell(undefined, 'pro', true, PLANS)).toBe('all');
  });
  it('keeps the list in plan order, whatever order the ticks came in', () => {
    let a = toggleCell(['pro'], 'trial', true, PLANS);
    expect(a).toEqual(['trial', 'pro']);
    a = toggleCell(a, 'basic', false, PLANS);
    expect(a).toEqual(['trial', 'pro']);
  });
  it('unticking everything gives an empty list (nobody)', () => {
    let a: ReturnType<typeof toggleCell> = 'all';
    for (const c of PLANS) a = toggleCell(a, c, false, PLANS);
    expect(a).toEqual([]);
  });
  it('does not lose a plan code the matrix no longer lists', () => {
    expect(toggleCell(['old', 'pro'], 'trial', true, PLANS)).toEqual(['trial', 'pro', 'old']);
  });
  it('ticking an already ticked plan changes nothing', () => {
    expect(toggleCell(['pro'], 'pro', true, PLANS)).toEqual(['pro']);
  });
});

describe('access helpers', () => {
  it('normaliseAccess never turns an empty plan list into "all"', () => {
    expect(normaliseAccess([], [])).toEqual([]);
    expect(normaliseAccess(PLANS, PLANS)).toBe('all');
  });
  it('the row switch', () => {
    expect(setRow(true)).toBe('all');
    expect(setRow(false)).toEqual([]);
  });
  it('allowsPlan, isAllPlans and planCount', () => {
    expect(allowsPlan(undefined, 'x')).toBe(true);
    expect(allowsPlan('all', 'x')).toBe(true);
    expect(allowsPlan(['a'], 'a')).toBe(true);
    expect(allowsPlan(['a'], 'b')).toBe(false);
    expect(isAllPlans('all')).toBe(true);
    expect(isAllPlans([])).toBe(false);
    expect(planCount(['basic'], PLANS)).toBe(1);
    expect(planCount('all', PLANS)).toBe(3);
  });
  it('puts the free trial first', () => {
    expect(orderPlans([{ code: 'basic' }, { code: 'trial' }, { code: 'pro' }]).map((p) => p.code)).toEqual(['trial', 'basic', 'pro']);
  });
  it('lists every design of a kind with its name', () => {
    expect(catalogOptions('designs').map((d) => d.id)).toContain('luxe');
    expect(catalogOptions('transitions').some((d) => d.id === '')).toBe(true);
  });
});

describe('defaults locked for the trial', () => {
  it('is empty when everything is open', () => {
    expect(defaultsLockedForPlan(defaultContentDoc(), 'trial')).toEqual([]);
  });
  it('names the defaults the plan may not use', () => {
    let doc = defaultContentDoc();
    doc = setAccess(doc, 'designs', doc.exportDefaults.design, ['pro']);
    doc = setAccess(doc, 'fonts', 'gloock', ['pro']);
    doc = setDefaults(doc, { ifont: 'gloock' });
    expect(defaultsLockedForPlan(doc, 'trial')).toEqual(['design', 'ifont']);
    expect(defaultsLockedForPlan(doc, 'pro')).toEqual([]);
  });
});
