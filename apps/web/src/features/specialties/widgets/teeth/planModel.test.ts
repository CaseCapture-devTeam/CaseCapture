import { describe, expect, it } from 'vitest';
import { BUILT_IN_ORDER } from '@/features/specialties/catalog';
import {
  PLAN_ITEMS,
  PLAN_ITEM_IDS,
  PLAN_ITEMS_BY_SPECIALTY,
  PLAN_NOTE_MAX,
  applyPlanItem,
  clearPlanTooth,
  hasPlanData,
  parseToothPlan,
  planItemsFor,
  plannedTeeth,
  planSummaryLine,
  planTeethText,
  setPlanNote,
  summarizePlan,
  teethWithFinding,
  type ToothPlanData,
} from './planModel';
import { parseToothChart } from './model';

const empty = (): ToothPlanData => ({ formatVersion: 1, teeth: {} });

describe('planned treatment data', () => {
  it('has the fixed item ids, each with a name and a short name in both languages', () => {
    expect(PLAN_ITEM_IDS).toEqual([
      'extraction', 'restoration', 'rct', 'retreatment', 'postCore', 'crown', 'onlay', 'veneer', 'bridgeAbutment', 'bridgePontic', 'implant',
      'scaling', 'perioSurgery', 'orthoMove', 'whitening', 'sealant', 'pulpotomy', 'ssc', 'spaceMaintainer', 'observe',
      'rootResection', 'splint', 'occlusalAdjust', 'denture', 'exposure', 'lesionSurgery', 'replant', 'fluoride', 'recontour', 'other',
    ]);
    expect(PLAN_ITEMS.map((i) => i.id)).toEqual([...PLAN_ITEM_IDS]);
    for (const i of PLAN_ITEMS) expect(i.label.en && i.label.ar && i.short.en && i.short.ar).toBeTruthy();
  });

  it('reads whatever is stored without throwing and keeps what it does not know', () => {
    expect(parseToothPlan(undefined)).toEqual(empty());
    for (const junk of [null, 'x', 4, [], { teeth: 'x' }, { teeth: [] }, { teeth: { 16: 'crown' } }]) expect(() => parseToothPlan(junk)).not.toThrow();
    const d = parseToothPlan({
      extra: { keep: true },
      teeth: { 16: { plan: ['crown', 'rct', 'nonsense', 'crown', 'not an id!'] }, 99: { plan: ['crown'] }, 26: { plan: [] }, 36: { plan: 'implant' }, 46: 5, 11: { plan: ['crown'], note: 'ignored' }, 12: { plan: ['other'], note: `  ${'x'.repeat(80)}  ` } },
      _applied: { crown: 'Crown: 16', nonsense: 'x', rct: 7, 'bad key!': 'y' },
      _dismissed: ['a', 3, 'a', 'b'],
    });
    expect((d as unknown as Record<string, unknown>).extra).toEqual({ keep: true });
    expect(plannedTeeth(d)).toEqual(['16', '12', '11', '36']);
    expect(d.teeth['16'].plan).toEqual(['rct', 'crown', 'nonsense']); // an id the tree does not know is kept, after the known ones
    expect(d.teeth['11'].note).toBeUndefined();
    expect(d.teeth['12'].note).toHaveLength(PLAN_NOTE_MAX);
    expect(d._applied).toEqual({ crown: 'Crown: 16', nonsense: 'x' });
    expect(d._dismissed).toEqual(['a', 'b']);
  });

  it('knows when there is something to show', () => {
    expect(hasPlanData(undefined)).toBe(false);
    expect(hasPlanData({ teeth: { 16: { plan: [] } } })).toBe(false);
    expect(hasPlanData({ teeth: { 16: { plan: ['crown'] } } })).toBe(true);
  });

  it('summarises teeth per item in item order, numbered the way the chart shows them', () => {
    let p = applyPlanItem(empty(), ['28', '18'], 'extraction', true);
    p = applyPlanItem(p, ['16'], 'crown', true);
    p = applyPlanItem(p, ['47'], 'implant', true);
    expect(summarizePlan(p).map(({ item, teeth }) => ({ item, teeth }))).toEqual([{ item: 'extraction', teeth: ['18', '28'] }, { item: 'crown', teeth: ['16'] }, { item: 'implant', teeth: ['47'] }]);
    expect(planSummaryLine(p, 'en', 'FDI')).toBe('Extraction: 18, 28 · Crown: 16 · Implant: 47');
    expect(planSummaryLine(p, 'ar', 'FDI')).toBe('خلع: 18, 28 · تاج: 16 · زرعة: 47');
    const [first] = summarizePlan(p);
    expect(planTeethText(p, first, 'Universal')).toBe('1, 16');
  });

  it('applies and removes one item on several teeth, keeps the others, and never changes its input', () => {
    const start = applyPlanItem(empty(), ['16'], 'rct', true);
    const frozen = JSON.stringify(start);
    const next = applyPlanItem(start, ['16', '17', '99'], 'crown', true);
    expect(JSON.stringify(start)).toBe(frozen);
    expect(next.teeth['16'].plan).toEqual(['rct', 'crown']);
    expect(next.teeth['17'].plan).toEqual(['crown']);
    expect(next.teeth['99']).toBeUndefined();
    const off = applyPlanItem(next, ['16', '17'], 'crown', false);
    expect(off.teeth['16'].plan).toEqual(['rct']);
    expect(off.teeth['17']).toBeUndefined();
  });

  it('keeps the note only while "other" is planned, and clears a tooth', () => {
    let p = applyPlanItem(empty(), ['16'], 'other', true);
    p = setPlanNote(p, '16', 'watch');
    expect(p.teeth['16'].note).toBe('watch');
    expect(planTeethText(p, summarizePlan(p)[0], 'FDI')).toBe('16 (watch)');
    expect(setPlanNote(p, '17', 'x')).toBe(p);
    expect(applyPlanItem(p, ['16'], 'crown', true).teeth['16'].note).toBe('watch');
    expect(applyPlanItem(p, ['16'], 'other', false).teeth['16']).toBeUndefined();
    expect(clearPlanTooth(p, '16').teeth).toEqual({});
  });

  it('keeps _applied and _dismissed through a change', () => {
    const p = { ...empty(), _applied: { crown: 'Crown: 16' }, _dismissed: ['x'] };
    const next = applyPlanItem(p, ['16'], 'crown', true);
    expect(next._applied).toEqual({ crown: 'Crown: 16' });
    expect(next._dismissed).toEqual(['x']);
  });

  it('lists the relevant items of a specialty first and the rest under "More", "Other" last', () => {
    for (const id of [...BUILT_IN_ORDER, 'custom-thing']) {
      const { main, more } = planItemsFor(id);
      expect([...main, ...more].sort()).toEqual([...PLAN_ITEM_IDS].sort());
      expect(more[more.length - 1]).toBe('other');
      expect(main).not.toContain('other');
      expect(main.length).toBeGreaterThan(0);
    }
    expect(planItemsFor('endo').main.slice(0, 3)).toEqual(['rct', 'retreatment', 'postCore']);
    expect(planItemsFor('pedo').main.slice(0, 3)).toEqual(['pulpotomy', 'ssc', 'spaceMaintainer']);
    expect(planItemsFor('implant').main[0]).toBe('implant');
    expect(planItemsFor('ortho').main.slice(0, 2)).toEqual(['extraction', 'orthoMove']);
    expect(Object.keys(PLAN_ITEMS_BY_SPECIALTY).every((id) => BUILT_IN_ORDER.includes(id))).toBe(true);
  });

  it('finds the teeth the findings chart marks with a finding', () => {
    const f = parseToothChart({ teeth: { 18: { status: ['extraction'] }, 28: { status: ['caries', 'extraction'] }, 36: { status: ['crown'] } } });
    expect(teethWithFinding(f, 'extraction')).toEqual(['18', '28']);
    expect(teethWithFinding(undefined, 'extraction')).toEqual([]);
  });
});
