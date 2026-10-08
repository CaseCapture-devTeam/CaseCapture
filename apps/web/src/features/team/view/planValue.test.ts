import { describe, expect, it } from 'vitest';
import { splitPlanValue } from './planValue';

describe('splitPlanValue', () => {
  it('splits "Veneer: 15, 14, 13" into a name and one chip per tooth', () => {
    expect(splitPlanValue('Veneer: 15, 14, 13')).toEqual({ name: 'Veneer', teeth: ['15', '14', '13'] });
    expect(splitPlanValue('Extraction (surgical): 18,28')).toEqual({ name: 'Extraction (surgical)', teeth: ['18', '28'] });
  });

  it('reads Arabic commas and primary-tooth letters', () => {
    expect(splitPlanValue('تاج: 16، 26')).toEqual({ name: 'تاج', teeth: ['16', '26'] });
    expect(splitPlanValue('Pulpotomy: A, B')).toEqual({ name: 'Pulpotomy', teeth: ['A', 'B'] });
  });

  it('keeps any other text as it is', () => {
    expect(splitPlanValue('Whitening')).toEqual({ name: 'Whitening', teeth: [] });
    expect(splitPlanValue('Review in: two weeks')).toEqual({ name: 'Review in: two weeks', teeth: [] });
    expect(splitPlanValue('Crown: 16 (cleft)')).toEqual({ name: 'Crown: 16 (cleft)', teeth: [] });
    expect(splitPlanValue('Crown:')).toEqual({ name: 'Crown:', teeth: [] });
    expect(splitPlanValue(': 16')).toEqual({ name: ': 16', teeth: [] });
    expect(splitPlanValue('  ')).toEqual({ name: '', teeth: [] });
  });

  it('never throws on what it is not given', () => {
    expect(splitPlanValue(undefined as unknown as string)).toEqual({ name: '', teeth: [] });
    expect(splitPlanValue(5 as unknown as string)).toEqual({ name: '', teeth: [] });
  });
});
