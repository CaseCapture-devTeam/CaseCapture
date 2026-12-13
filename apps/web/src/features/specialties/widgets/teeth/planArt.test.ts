import { describe, expect, it } from 'vitest';
import { PRINT_PALETTE, SCREEN_PALETTE, TOOTH_H, TOOTH_W, primsToSvg, toothPrims, type Prim } from './art';
import { FADED_PRINT, FADED_SCREEN, PLAN_PRINT, PLAN_SCREEN, planLegendPrims, planPrims } from './planArt';
import { PLAN_ITEM_IDS, applyPlanItem, parseToothPlan, type ToothPlanData } from './planModel';
import { parseToothChart } from './model';
import { PERMANENT_FDI } from './numbering';
import { dentitionFor, toothPlanSvg } from './planSvg';
import { toothChartSvg } from './printSvg';

const inBox = (p: Prim): boolean => {
  if (p.t === 'rect') return p.x >= 0 && p.y >= 0 && p.x + p.w <= TOOTH_W && p.y + p.h <= TOOTH_H;
  if (p.t === 'circle') return p.cx - p.r >= 0 && p.cx + p.r <= TOOTH_W && p.cy - p.r >= 0 && p.cy + p.r <= TOOTH_H;
  return true;
};

describe('planned marks', () => {
  it('draw nothing for a tooth without a planned item, and an outline plus a mark for one with', () => {
    expect(planPrims('16', [], PLAN_PRINT)).toEqual([]);
    for (const item of PLAN_ITEM_IDS) {
      const prims = planPrims('16', [item], PLAN_PRINT);
      expect(prims.length, item).toBeGreaterThan(1);
      expect(prims[0]).toMatchObject({ t: 'path', dash: expect.any(String) }); // the dashed outline says "planned"
      expect(prims.every(inBox), item).toBe(true);
    }
  });

  it('give every item its own shape, so colour is never the only cue', () => {
    const shapes = PLAN_ITEM_IDS.map((i) => primsToSvg(planPrims('16', [i], PLAN_PRINT)));
    expect(new Set(shapes).size).toBe(PLAN_ITEM_IDS.length);
    const legend = PLAN_ITEM_IDS.map((i) => primsToSvg(planLegendPrims(i, PLAN_PRINT)));
    expect(new Set(legend).size).toBe(PLAN_ITEM_IDS.length);
  });

  it('use theme tokens on screen and fixed colours in print', () => {
    expect(primsToSvg(planPrims('46', ['crown', 'rct'], PLAN_PRINT))).not.toContain('var(');
    expect(JSON.stringify(planPrims('46', ['crown'], PLAN_SCREEN))).toContain('var(--accent)');
  });

  it('draw the findings in one neutral grey, never in a status colour', () => {
    const grey = new Set(Object.values(FADED_PRINT.status));
    expect(grey.size).toBe(1);
    expect(Object.values(FADED_SCREEN.status).every((c) => c === 'var(--text-3)')).toBe(true);
    const faded = primsToSvg(toothPrims('16', ['caries', 'crown', 'rct'], FADED_PRINT));
    for (const c of Object.values(PRINT_PALETTE.status)) if (!grey.has(c)) expect(faded).not.toContain(c);
    expect(SCREEN_PALETTE.status.caries).not.toBe(FADED_SCREEN.status.caries);
  });
});

describe('toothPlanSvg', () => {
  const findings = parseToothChart({ system: 'FDI', dentition: 'permanent', teeth: { 18: { status: ['extraction', 'caries'] }, 36: { status: ['missing'] }, 16: { status: ['rct'] } } });
  let plan: ToothPlanData = parseToothPlan(undefined);
  plan = applyPlanItem(plan, ['18', '28'], 'extraction', true);
  plan = applyPlanItem(plan, ['16'], 'crown', true);
  plan = applyPlanItem(plan, ['36'], 'implant', true);

  it('is one self-contained picture with the findings faded under the planned marks and a legend of what is used', () => {
    const p = toothPlanSvg(plan, findings, 'en', 'FDI', 'permanent');
    expect(p.svg.startsWith('<svg')).toBe(true);
    expect(p.svg).not.toContain('var(');
    expect(p.svg).toContain('opacity="0.35"');
    expect(p.svg).toContain('stroke-dasharray');
    for (const w of ['Extraction', 'Crown', 'Implant', 'Grey: today’s findings']) expect(p.svg).toContain(w);
    expect(p.svg).not.toContain('Root canal');
    expect(p.w).toBeGreaterThan(p.h);
  });

  it('is in Arabic when asked and needs no findings chart', () => {
    const ar = toothPlanSvg(plan, findings, 'ar', 'FDI', 'permanent');
    for (const w of ['خلع', 'تاج', 'زرعة', 'رمادي']) expect(ar.svg).toContain(w);
    const alone = toothPlanSvg(plan, undefined, 'en', 'Universal', 'permanent');
    expect(alone.svg).not.toContain('Grey');
    expect(alone.svg).toContain('>1<'); // Universal numbering: 18 is tooth 1
  });

  it('never leaves a planned tooth out of the picture', () => {
    expect(dentitionFor('permanent', applyPlanItem(parseToothPlan(undefined), ['55'], 'ssc', true))).toBe('mixed');
    expect(dentitionFor('permanent', parseToothPlan(undefined))).toBe('permanent');
    expect(dentitionFor('primary', parseToothPlan(undefined))).toBe('primary');
    const primary = applyPlanItem(parseToothPlan(undefined), ['55', '65'], 'ssc', true);
    expect(dentitionFor('primary', primary)).toBe('primary');
    expect(toothPlanSvg(primary, undefined, 'en', 'FDI', 'permanent').svg).toContain('>55<');
  });

  it('draws the same geometry as the findings picture', () => {
    const a = toothChartSvg(findings, 'en');
    const b = toothPlanSvg(parseToothPlan(undefined), findings, 'en', 'FDI', 'permanent');
    expect(b.w).toBe(a.w);
  });

  it('is stable: snapshots of a rich plan in both languages and of every item', async () => {
    await expect(toothPlanSvg(plan, findings, 'en', 'FDI', 'permanent').svg).toMatchFileSnapshot('./__snapshots__/toothPlan.rich.en.svg');
    await expect(toothPlanSvg(plan, findings, 'ar', 'Palmer', 'mixed').svg).toMatchFileSnapshot('./__snapshots__/toothPlan.rich.ar.svg');
    // the 21 items of the first release: this snapshot was taken with them, so it must not change when roots are added (see newRoots.test.ts for those)
    const FIRST_21 = PLAN_ITEM_IDS.filter((i) => !['rootResection', 'splint', 'occlusalAdjust', 'denture', 'exposure', 'lesionSurgery', 'replant', 'fluoride', 'recontour'].includes(i));
    expect(FIRST_21).toHaveLength(21);
    const everything = FIRST_21.reduce((p, item, i) => applyPlanItem(p, [PERMANENT_FDI[i]], item, true), parseToothPlan(undefined));
    await expect(toothPlanSvg(everything, undefined, 'en', 'FDI', 'permanent').svg).toMatchFileSnapshot('./__snapshots__/toothPlan.allItems.svg');
  });
});
