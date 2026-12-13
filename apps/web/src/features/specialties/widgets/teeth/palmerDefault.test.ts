import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultSystem, setChosenSystem, toothText, toothTitle } from './numbering';
import { parseToothChart, storedSystem } from './model';
import { planChartContext } from './planContext';
import { parseToothPlan } from './planModel';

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
