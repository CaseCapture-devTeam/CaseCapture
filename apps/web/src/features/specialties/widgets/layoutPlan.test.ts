import { describe, expect, it } from 'vitest';
import { planUnits } from './layoutPlan';
import type { Field } from './schema';
import { ORTHO_SECTIONS } from './tools/orthoAnalysis.tool';

const num = (key: string, layout?: Field['layout']): Field => ({ kind: 'number', key, label: { en: key, ar: key }, min: 0, max: 10, ...(layout ? { layout } : {}) });
const keys = (fields: Field[]) => fields.map((f) => f.key);

describe('planUnits: which fields sit together', () => {
  it('leaves fields with no hint as single units, in order', () => {
    const u = planUnits([num('a'), num('b'), num('c')]);
    expect(u.map((x) => x.kind)).toEqual(['single', 'single', 'single']);
    expect(u.map((x) => keys(x.fields))).toEqual([['a'], ['b'], ['c']]);
  });
  it('joins neighbours with the same pair id, and never splits them', () => {
    const u = planUnits([num('x'), num('r', { pair: 'p' }), num('l', { pair: 'p' }), num('y')]);
    expect(u.map((x) => [x.kind, keys(x.fields)])).toEqual([
      ['single', ['x']],
      ['pair', ['r', 'l']],
      ['single', ['y']],
    ]);
  });
  it('does not join two different pairs, or the same id when something else sits between', () => {
    const u = planUnits([num('a', { pair: 'p' }), num('b', { pair: 'q' }), num('c', { pair: 'q' }), num('d'), num('e', { pair: 'q' })]);
    expect(u.map((x) => keys(x.fields))).toEqual([['a'], ['b', 'c'], ['d'], ['e']]);
  });
  it('puts a field that belongs with another one in that unit (midline shift and shifted to)', () => {
    const u = planUnits([num('mid'), num('side', { with: 'mid' }), num('next')]);
    expect(u.map((x) => [x.kind, keys(x.fields)])).toEqual([
      ['pair', ['mid', 'side']],
      ['single', ['next']],
    ]);
  });
  it('a partner that is hidden leaves a plain field, not an empty panel', () => {
    expect(planUnits([num('r', { pair: 'p' })]).map((x) => x.kind)).toEqual(['single']);
    expect(planUnits([num('side', { with: 'gone' })]).map((x) => x.kind)).toEqual(['single']);
  });
  it('never drops or reorders a field', () => {
    const f = [num('a', { pair: 'p' }), num('b', { pair: 'p' }), num('c', { with: 'b' }), num('d'), num('e', { full: true })];
    expect(planUnits(f).flatMap((u) => keys(u.fields))).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('the orthodontic analysis pairs what reads as one unit', () => {
  const unitsOf = (section: string) => planUnits(ORTHO_SECTIONS.find((s) => s.id === section)!.fields as readonly Field[]).map((u) => keys(u.fields));
  it('right / left molars and canines', () => {
    expect(unitsOf('sagittal')).toEqual([
      ['molarR', 'molarL'],
      ['canineR', 'canineL'],
    ]);
  });
  it('upper / lower crowding, and each midline with its side', () => {
    expect(unitsOf('space')).toEqual([
      ['crowdingU', 'crowdingL'],
      ['midlineU', 'midlineUSide'],
      ['midlineL', 'midlineLSide'],
    ]);
  });
  it('the two Bolton ratios', () => {
    expect(unitsOf('transverse')).toEqual([['crossbite'], ['boltonAnterior', 'boltonOverall'], ['habits']]);
  });
});
