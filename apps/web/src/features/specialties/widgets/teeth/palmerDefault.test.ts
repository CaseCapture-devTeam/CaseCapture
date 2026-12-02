import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultSystem, setChosenSystem, toothText, toothTitle } from './numbering';
import { parseToothChart, storedSystem } from './model';
import { planChartContext } from './planContext';
import { parseToothPlan } from './planModel';
import { fourOf, mirrorTooth, moreTeeth } from './moreTeeth';
import { mouthRows } from './mouthMap';

describe('Palmer is what a dentist sees unless they chose another system', () => {
  // the test setup stands for the dentist who chose FDI: these tests are about everyone else
  beforeEach(() => setChosenSystem(null));
  afterEach(() => setChosenSystem('FDI'));

  it('nobody chose: Palmer', () => {
    expect(defaultSystem()).toBe('Palmer');
  });
  it('an old chart that wrote "FDI" by itself shows Palmer, a new chart too', () => {
    expect(parseToothChart({ formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '13': { status: ['impacted'] } } }).system).toBe('Palmer');
    expect(parseToothChart(undefined).system).toBe('Palmer');
    expect(storedSystem({ system: 'FDI' })).toBeUndefined();
  });
  it('a chart someone set to Universal keeps it', () => {
    expect(parseToothChart({ formatVersion: 1, system: 'Universal', dentition: 'permanent', teeth: {} }).system).toBe('Universal');
  });
  it('the dentist who chose FDI keeps FDI, in old and new charts', () => {
    setChosenSystem('FDI');
    expect(defaultSystem()).toBe('FDI');
    expect(parseToothChart({ formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: {} }).system).toBe('FDI');
  });
  it('the plan, the steps and the exports read the same system as the chart', () => {
    const widgets = { teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '13': { status: ['impacted'] } } } };
    expect(planChartContext(widgets, parseToothPlan(undefined)).system).toBe('Palmer');
  });
});

describe('a tooth is said once and short', () => {
  it('title of one tooth in Palmer: the quarter and the place', () => {
    expect(toothTitle('13', 'Palmer', 'en')).toBe('Upper right 3');
    expect(toothTitle('53', 'Palmer', 'en')).toBe('Upper right C');
    expect(toothTitle('36', 'Palmer', 'en')).toBe('Lower left 6');
    expect(toothTitle('23', 'Palmer', 'ar')).toBe('أعلى اليسار 3');
  });
  it('the other systems have no words of their own', () => {
    expect(toothTitle('13', 'FDI', 'en')).toBeNull();
    expect(toothTitle('13', 'Universal', 'en')).toBeNull();
  });
  it('lists stay short', () => {
    expect(['13', '23', '63'].map((f) => toothText(f, 'Palmer')).join(', ')).toBe('UR3, UL3, ULC');
  });
});

describe('the chips of the pop-up: the teeth that usually go together', () => {
  const adult = mouthRows('permanent').flat();
  const baby = mouthRows('primary').flat();
  const kinds = (sel: string[], drawn = adult, prev: string | null = null) => moreTeeth(sel, drawn, prev).map((m) => `${m.kind}:${m.add.join(',')}`);

  it('the same tooth across the midline, adult and baby', () => {
    expect(mirrorTooth('13')).toBe('23');
    expect(mirrorTooth('36')).toBe('46');
    expect(mirrorTooth('53')).toBe('63');
    expect(fourOf('14').sort()).toEqual(['14', '24', '34', '44']);
    expect(fourOf('55').sort()).toEqual(['55', '65', '75', '85']);
  });
  it('one tooth: the other side, and all four', () => {
    expect(kinds(['13'])).toEqual(['mirror:23', 'four:23,43,33']);
  });
  it('both canines chosen: only the two lower ones are left to offer', () => {
    expect(kinds(['13', '23'])).toEqual(['four:43,33']);
  });
  it('all four chosen: nothing more to offer', () => {
    expect(kinds(['14', '24', '34', '44'])).toEqual([]);
  });
  it('a run of teeth on one side: the same run on the other side', () => {
    expect(kinds(['14', '15'])).toEqual(['mirror:24,25']);
  });
  it('the tooth the pop-up was on just before can be kept with one tap', () => {
    expect(kinds(['15'], adult, '14')).toEqual(['mirror:25', 'four:25,45,35', 'prev:14']);
  });
  it('the tooth before is not offered twice, nor when it is not drawn', () => {
    expect(kinds(['13'], adult, '23')).toEqual(['mirror:23', 'four:23,43,33']);
    expect(kinds(['13'], adult, '53').some((k) => k.startsWith('prev'))).toBe(false);
  });
  it('baby teeth get baby teeth', () => {
    expect(kinds(['53'], baby)).toEqual(['mirror:63', 'four:63,83,73']);
  });
  it('a whole arch or nothing selected: no chips', () => {
    expect(kinds([])).toEqual([]);
    expect(kinds(adult.slice(0, 16))).toEqual([]);
  });
});
