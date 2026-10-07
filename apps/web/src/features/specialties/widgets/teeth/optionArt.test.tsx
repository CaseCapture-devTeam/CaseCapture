import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GENERIC_SHAPES, flattenTree, mergeTrees, type ToothOptionTree } from '@casecapture/shared';
import { BADGE_H, BADGE_W, PRINT_PALETTE, SCREEN_PALETTE, TOOTH_H, TOOTH_W, genericPrims, primsToSvg, toothPrims, type Prim } from './art';
import { BUILTIN_TREE } from './builtinTree';
import { markOf } from './marks';
import { applyStatus, type ToothChartData } from './model';
import { FADED_PRINT, PLAN_PRINT, PLAN_SCREEN, planLegendPrims, planPrims } from './planArt';
import { applyPlanItem, type ToothPlanData } from './planModel';
import { toothPlanSvg } from './planSvg';
import { toothChartSvg } from './printSvg';
import { ToothSvg } from './ToothGrid';
import { $, $$, mount, setupDom, unmount } from '../ui.testkit';

const tree: ToothOptionTree = mergeTrees(BUILTIN_TREE, {
  findings: [
    { id: 'u_badge001', label: { en: 'Erosion', ar: 'تآكل' }, mark: { badge: 'ER', color: 'violet' } },
    { id: 'u_badge002', label: { en: 'Wear', ar: 'تآكل' }, mark: { badge: 'W' } },
    { id: 'u_badge003', label: { en: 'Stain <x>', ar: 'بقعة' }, mark: { badge: 'S&' } },
    { id: 'u_shape001', label: { en: 'Hairline', ar: 'شرخ' }, mark: { shape: 'fractured', color: 'green' } },
    { id: 'u_star0001', label: { en: 'Star', ar: 'نجمة' }, mark: { shape: 'star', color: 'coral' } },
    { id: 'u_bare0001', label: { en: 'No mark', ar: 'بلا علامة' } },
    { id: 'caries', children: [{ id: 'caries.u_own00001', label: { en: 'Arrested', ar: 'متوقف' }, mark: { badge: 'AR' } }] },
  ],
  plan: [
    { id: 'u_pbadge01', label: { en: 'Splint', ar: 'جبيرة' }, mark: { badge: 'SP', color: 'violet' } },
    { id: 'u_pshape01', label: { en: 'Recontour', ar: 'تشكيل' }, mark: { shape: 'whitening', color: 'green' } },
    { id: 'u_pstar001', label: { en: 'Star', ar: 'نجمة' }, mark: { shape: 'star' } },
  ],
});
const ctx = { tree };

const inBox = (p: Prim): boolean => {
  if (p.t === 'rect') return p.x >= 0 && p.y >= 0 && p.x + p.w <= TOOTH_W && p.y + p.h <= TOOTH_H;
  if (p.t === 'circle') return p.cx - p.r >= 0 && p.cx + p.r <= TOOTH_W && p.cy - p.r >= 0 && p.cy + p.r <= TOOTH_H;
  if (p.t === 'badge') return p.cx - BADGE_W / 2 >= 0 && p.cx + BADGE_W / 2 <= TOOTH_W && p.cy - BADGE_H / 2 >= 0 && p.cy + BADGE_H / 2 <= TOOTH_H;
  return true;
};

describe('which mark an option draws', () => {
  it('is its own, else its parent’s, up to its root’s', () => {
    expect(markOf('findings', 'caries')).toEqual({ shape: 'caries', color: 'red' });
    expect(markOf('findings', 'caries.deep')).toEqual({ shape: 'caries', color: 'red' });
    expect(markOf('findings', 'caries.surface.mesial')).toEqual({ shape: 'caries', color: 'red' });
    expect(markOf('plan', 'extraction.surgical.cyst')).toEqual({ shape: 'extraction' });
  });
  it('lets an own mark without a colour take the colour of the option above', () => {
    expect(markOf('findings', 'caries.u_own00001', ctx)).toEqual({ badge: 'AR', color: 'red' });
    expect(markOf('findings', 'u_badge002', ctx)).toEqual({ badge: 'W' });
  });
  it('falls back to a plain dot for an option nobody can describe, and reads the chart’s snapshot for one this device does not know', () => {
    expect(markOf('findings', 'u_bare0001', ctx)).toEqual({ shape: 'dot' });
    expect(markOf('findings', 'u_unknown1')).toEqual({ shape: 'dot' });
    expect(markOf('findings', 'u_unknown1', { labels: { u_unknown1: { en: 'x', ar: 'x', mark: { badge: 'Q', color: 'green' } } } })).toEqual({ badge: 'Q', color: 'green' });
    expect(markOf('findings', 'caries.u_unknown1', { labels: { 'caries.u_unknown1': { en: 'x', ar: 'x', mark: { shape: 'ring' } } } })).toEqual({ shape: 'ring', color: 'red' });
  });
});

describe('a branch without a mark of its own', () => {
  it('draws exactly like its root, for every branch of the built-in findings (every tooth type, both arches)', () => {
    for (const { id, rootId, depth } of flattenTree(BUILTIN_TREE.findings)) {
      if (depth === 1) continue;
      for (const fdi of ['11', '13', '14', '16', '36', '43']) {
        expect(toothPrims(fdi, [id], PRINT_PALETTE), `${id} on ${fdi}`).toEqual(toothPrims(fdi, [rootId], PRINT_PALETTE));
        expect(toothPrims(fdi, [id], SCREEN_PALETTE)).toEqual(toothPrims(fdi, [rootId], SCREEN_PALETTE));
      }
    }
  });
  it('draws exactly like its root, for every branch of the built-in plan', () => {
    for (const { id, rootId, depth } of flattenTree(BUILTIN_TREE.plan)) {
      if (depth === 1) continue;
      for (const fdi of ['11', '16', '46']) expect(planPrims(fdi, [id], PLAN_PRINT), `${id} on ${fdi}`).toEqual(planPrims(fdi, [rootId], PLAN_PRINT));
    }
  });
  it('changes no exported picture: a chart of branches prints the same marks as the same chart of roots', () => {
    const chart = (ids: string[][]): ToothChartData => ({ formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 16: { status: ids[0] }, 36: { status: ids[1] } } });
    const roots = toothChartSvg(chart([['caries'], ['rct', 'crown']]), 'en').svg;
    const branches = toothChartSvg(chart([['caries.deep'], ['rct.post', 'crown.zirconia']]), 'en').svg;
    // the legend names differ ("Caries · deep"), the teeth are drawn the same
    const arches = (svg: string) => svg.slice(svg.indexOf('<line'), svg.indexOf('scale(0.5)'));
    expect(arches(branches)).toBe(arches(roots));
    expect(branches).toContain('Caries · deep');
  });
});

describe('options with a mark of their own', () => {
  it('reuse a built-in shape by name, in their own colour', () => {
    const prims = toothPrims('16', ['u_shape001'], PRINT_PALETTE, ctx);
    const same = toothPrims('16', ['fractured'], PRINT_PALETTE);
    const zig = prims.find((p) => p.t === 'path' && p.d.startsWith('M8 40'));
    expect(zig).toMatchObject({ stroke: '#047857' });
    expect(prims.length).toBe(same.length);
    expect(primsToSvg(prims)).not.toBe(primsToSvg(same)); // green, not ink
  });

  it('draw every generic shape inside the tooth box, each its own picture, in the colour asked', () => {
    const svgs = GENERIC_SHAPES.map((g) => primsToSvg(genericPrims(g, '#123456', '#FFFFFF')));
    expect(new Set(svgs).size).toBe(GENERIC_SHAPES.length);
    for (const g of GENERIC_SHAPES) {
      const prims = genericPrims(g, '#123456', '#FFFFFF');
      expect(prims.length, g).toBeGreaterThan(0);
      expect(prims.every(inBox), g).toBe(true);
      expect(primsToSvg(prims), g).toContain('#123456');
    }
    expect(primsToSvg(toothPrims('16', ['u_star0001'], PRINT_PALETTE, ctx))).toContain('#D4372C');
  });

  it('draw a letters badge: a pill with the text, in the palette colour, inside the box', () => {
    const upper = toothPrims('16', ['u_badge001'], PRINT_PALETTE, ctx);
    const badge = upper.find((p): p is Extract<Prim, { t: 'badge' }> => p.t === 'badge')!;
    expect(badge).toMatchObject({ text: 'ER', fill: '#6D5BD0', ink: '#FFFFFF', cx: 20, cy: 46 });
    expect(badge.flip).toBeUndefined();
    expect(upper.every(inBox)).toBe(true);
    const svg = primsToSvg([badge]);
    expect(svg).toContain('>ER</text>');
    expect(svg).toContain('font-size="7.5"');
    expect(svg).not.toContain('scale(1 -1)');
  });

  it('keep a badge upright on a lower tooth, whose whole drawing is mirrored', () => {
    const lower = toothPrims('36', ['u_badge001'], PRINT_PALETTE, ctx).find((p): p is Extract<Prim, { t: 'badge' }> => p.t === 'badge')!;
    expect(lower.flip).toBe(true);
    expect(primsToSvg([lower])).toContain('scale(1 -1)');
    // in the printed chart the mirrored tooth group and the badge's own mirror cancel out
    const chart: ToothChartData = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 36: { status: ['u_badge001'] }, 16: { status: ['u_badge001'] } } };
    const svg = toothChartSvg(chart, 'en', tree).svg;
    expect((svg.match(/scale\(1 -1\)/g) ?? []).length).toBeGreaterThan(16); // 16 mirrored lower teeth (one is a badge: two mirrors)
    expect(svg).toContain('>ER</text>');
    expect(svg).toContain('Erosion'); // the legend names it
  });

  it('stack up to three badges on one tooth at different heights and escape the letters', () => {
    const prims = toothPrims('16', ['u_badge001', 'u_badge002', 'u_badge003', 'caries.u_own00001'], PRINT_PALETTE, ctx);
    const ys = prims.filter((p) => p.t === 'badge').map((p) => (p as { cy: number }).cy);
    expect(ys).toEqual([46, 34, 58, 58]); // the fourth shares the last spot rather than leaving the tooth
    expect(primsToSvg(prims)).toContain('S&amp;');
    expect(prims.every(inBox)).toBe(true);
  });

  it('give a badge that has no colour the colour of its root, and never leave the screen palette without a token', () => {
    const screen = toothPrims('16', ['caries.u_own00001'], SCREEN_PALETTE, ctx).find((p) => p.t === 'badge') as Extract<Prim, { t: 'badge' }>;
    expect(screen.fill).toBe('var(--danger)');
    expect(screen.ink).toBe('var(--surface)');
  });

  it('turn grey under a plan, whatever colour they chose', () => {
    const faded = toothPrims('16', ['u_badge001', 'u_shape001'], FADED_PRINT, ctx);
    const colours = new Set(faded.flatMap((p) => (p.t === 'badge' ? [p.fill] : p.t === 'path' && p.stroke ? [p.stroke] : [])));
    expect(colours.has('#6D5BD0')).toBe(false);
    expect(colours.has('#047857')).toBe(false);
  });

  it('are named by their label in the legend of the printed chart, and a branch by its path', () => {
    let d: ToothChartData = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: {} };
    d = applyStatus(d, ['16'], 'caries.deep', true, tree);
    d = applyStatus(d, ['26'], 'u_star0001', true, tree);
    const svg = toothChartSvg(d, 'en', tree).svg;
    expect(svg).toContain('Caries · deep');
    expect(svg).toContain('>Star<');
    expect(toothChartSvg(d, 'ar', tree).svg).toContain('تسوس · عميق');
  });
});

describe('the plan drawing', () => {
  it('draws an own mark with the colour it chose, the others in the plan colour', () => {
    expect(primsToSvg(planPrims('16', ['u_pshape01'], PLAN_PRINT, ctx))).toContain('#047857');
    expect(primsToSvg(planPrims('16', ['u_pshape01'], PLAN_PRINT, ctx))).toContain('stroke="#0780A6"'); // the "planned" outline stays
    expect(primsToSvg(planPrims('16', ['u_pstar001'], PLAN_PRINT, ctx))).toContain('#0780A6');
    expect(JSON.stringify(planPrims('16', ['u_pstar001'], PLAN_SCREEN, ctx))).toContain('var(--accent)');
    expect(JSON.stringify(planPrims('16', ['u_pshape01'], PLAN_SCREEN, ctx))).toContain('var(--ok)');
  });
  it('draws a badge upright on a lower tooth too, and a legend swatch for it', () => {
    const badge = planPrims('46', ['u_pbadge01'], PLAN_PRINT, ctx).find((p) => p.t === 'badge') as Extract<Prim, { t: 'badge' }>;
    expect(badge).toMatchObject({ text: 'SP', fill: '#6D5BD0', flip: true });
    expect((planPrims('16', ['u_pbadge01'], PLAN_PRINT, ctx).find((p) => p.t === 'badge') as { flip?: boolean }).flip).toBeUndefined();
    expect(planLegendPrims('u_pbadge01', PLAN_PRINT, ctx).some((p) => p.t === 'badge')).toBe(true);
  });
  it('prints the planned chart with the path in the legend and the badge on the tooth', () => {
    let plan: ToothPlanData = { formatVersion: 1, teeth: {} };
    plan = applyPlanItem(plan, ['18'], 'extraction.surgical.cyst', true, tree);
    plan = applyPlanItem(plan, ['36'], 'u_pbadge01', true, tree);
    const svg = toothPlanSvg(plan, undefined, 'en', 'FDI', 'permanent', tree).svg;
    expect(svg).toContain('Extraction · surgical · with cyst removal');
    expect(svg).toContain('>SP</text>');
    expect(svg).toContain('Splint');
    expect(svg).not.toContain('var(');
  });
});

describe('two options that resolve to the same mark', () => {
  const pair = mergeTrees(BUILTIN_TREE, {
    findings: [{ id: 'u_root0001', label: { en: 'Wear', ar: 'تآكل' }, mark: { badge: 'WR', color: 'violet' }, children: [{ id: 'u_root0001.u_a0000001', label: { en: 'Light', ar: 'خفيف' } }, { id: 'u_root0001.u_b0000001', label: { en: 'Heavy', ar: 'شديد' } }] }],
    plan: [{ id: 'u_proot001', label: { en: 'Splint', ar: 'جبيرة' }, mark: { badge: 'SP' }, children: [{ id: 'u_proot001.u_a0000001', label: { en: 'Soft', ar: 'لين' } }, { id: 'u_proot001.u_b0000001', label: { en: 'Hard', ar: 'صلب' } }] }],
  });
  it('are drawn ONCE on the tooth (a built-in shape, a badge, in the findings and in the plan)', () => {
    expect(toothPrims('16', ['caries.surface.mesial', 'caries.surface.distal'], PRINT_PALETTE)).toEqual(toothPrims('16', ['caries'], PRINT_PALETTE));
    expect(toothPrims('16', ['crown.pfm', 'crown.zirconia', 'rct.post'], PRINT_PALETTE)).toEqual(toothPrims('16', ['crown', 'rct'], PRINT_PALETTE));
    const badges = (ids: string[]) => toothPrims('16', ids, PRINT_PALETTE, { tree: pair }).filter((p) => p.t === 'badge');
    expect(badges(['u_root0001.u_a0000001', 'u_root0001.u_b0000001'])).toHaveLength(1);
    expect(planPrims('16', ['extraction.simple', 'extraction.rootTip'], PLAN_PRINT)).toEqual(planPrims('16', ['extraction'], PLAN_PRINT));
    expect(planPrims('16', ['u_proot001.u_a0000001', 'u_proot001.u_b0000001'], PLAN_PRINT, { tree: pair }).filter((p) => p.t === 'badge')).toHaveLength(1);
  });
  it('still get their own line in the legend, and the printed teeth carry the mark once', () => {
    let d: ToothChartData = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: {} };
    d = applyStatus(d, ['16'], 'caries.surface.mesial', true);
    d = applyStatus(d, ['16'], 'caries.surface.distal', true);
    const svg = toothChartSvg(d, 'en').svg;
    expect(svg).toContain('Caries · by surface · mesial');
    expect(svg).toContain('Caries · by surface · distal');
    const one = toothChartSvg(applyStatus({ formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: {} }, ['16'], 'caries', true), 'en').svg;
    const arches = (s: string) => s.slice(s.indexOf('<line'), s.indexOf('scale(0.5)'));
    expect(arches(svg)).toBe(arches(one));
  });
});

describe('on screen', () => {
  beforeAll(() => setupDom());
  afterEach(() => unmount());
  it('ToothSvg draws a badge as text, mirrored back on a lower tooth, and redraws when the tree changes', () => {
    mount(
      <>
        <div data-up>
          <ToothSvg fdi="16" statuses={['u_badge001']} marks={ctx} />
        </div>
        <div data-low>
          <ToothSvg fdi="36" statuses={['u_badge001']} marks={ctx} />
        </div>
      </>,
    );
    expect($('[data-up] text')!.textContent).toBe('ER');
    expect($('[data-up] text')!.parentElement!.getAttribute('transform')).toBe('translate(20 46)');
    expect($('[data-low] text')!.parentElement!.getAttribute('transform')).toBe('translate(20 46) scale(1 -1)');
    expect($$('[data-low] g').length).toBeGreaterThan(1);
  });
});
