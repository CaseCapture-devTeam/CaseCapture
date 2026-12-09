/**
 * The roots added after the first 13 findings and 21 planned items (the owner's gap list). They carry generic marks (a plain shape or
 * letters), so every picture already draws them: the side view (screen and print), the picture that goes into the slides, and the top
 * view of the mouth map. Old published documents and a dentist's own options must keep working beside them.
 */
import { describe, expect, it } from 'vitest';
import { mergeTrees, parseToothOptionTree, toothOptionTreeSchema, type ContentDoc, type ToothOptionTree } from '@casecapture/shared';
import { standardToothTree } from '@/features/content/merge';
import { PRINT_PALETTE, SCREEN_PALETTE, primsToSvg, legendPrims, toothPrims, type Prim } from './art';
import { BUILTIN_TREE } from './builtinTree';
import { findingsFor, parseToothChart } from './model';
import { toothFootprint } from './mouthMap';
import { occlusalPrims } from './occlusalArt';
import { PLAN_PRINT, PLAN_SCREEN, planLegendPrims, planPrims } from './planArt';
import { parseToothPlan, planItemsFor } from './planModel';
import { toothPlanSvg } from './planSvg';
import { toothChartSvg } from './printSvg';

const NEW_FINDINGS = ['pulp', 'periodontal', 'recession', 'wear', 'discoloured', 'enamelDefect', 'malposition', 'developmental', 'trauma', 'appliance', 'sensitive'];
const NEW_PLAN = ['rootResection', 'splint', 'occlusalAdjust', 'denture', 'exposure', 'lesionSurgery', 'replant', 'fluoride', 'recontour'];
const PLAIN_UPPER = toothPrims('16', [], PRINT_PALETTE).length; // two roots + the crown

describe('the new findings draw in every picture', () => {
  it('side view, print: more than the plain tooth, no theme tokens, nothing broken, each its own picture', () => {
    const seen = new Set<string>();
    for (const id of NEW_FINDINGS) {
      for (const fdi of ['16', '36', '11']) {
        const prims = toothPrims(fdi, [id], PRINT_PALETTE);
        expect(prims.length, `${id} ${fdi}`).toBeGreaterThan(fdi === '11' ? 2 : PLAIN_UPPER);
        const svg = primsToSvg(prims);
        expect(svg, id).not.toMatch(/NaN|undefined|var\(/);
        if (fdi === '16') seen.add(svg);
      }
      expect(legendPrims(id, PRINT_PALETTE).length, id).toBeGreaterThan(2);
    }
    expect(seen.size).toBe(NEW_FINDINGS.length);
  });

  it('side view, screen: uses the theme tokens of the colour it was given', () => {
    expect(primsToSvg(toothPrims('16', ['pulp'], SCREEN_PALETTE))).toContain('var(--danger)');
    expect(primsToSvg(toothPrims('16', ['sensitive'], SCREEN_PALETTE))).toContain('var(--brand-cyan)');
  });

  it('draws the letters of a badge and a plain shape for the others', () => {
    const badge = (id: string) => toothPrims('16', [id], PRINT_PALETTE).filter((p): p is Extract<Prim, { t: 'badge' }> => p.t === 'badge');
    expect(badge('enamelDefect').map((b) => b.text)).toEqual(['ED']);
    expect(badge('malposition').map((b) => b.text)).toEqual(['MP']);
    expect(badge('developmental').map((b) => b.text)).toEqual(['DV']);
    expect(badge('trauma').map((b) => b.text)).toEqual(['TR']);
    expect(badge('appliance').map((b) => b.text)).toEqual(['AP']);
    expect(badge('sensitive').map((b) => b.text)).toEqual(['S']);
    for (const id of ['pulp', 'periodontal', 'recession', 'wear', 'discoloured']) expect(badge(id), id).toEqual([]);
  });

  it('a branch draws exactly like its root', () => {
    for (const [branch, root] of [['pulp.necrosis', 'pulp'], ['periodontal.furcation.grade2', 'periodontal'], ['trauma.avulsion', 'trauma'], ['wear.erosion', 'wear']] as const) {
      expect(primsToSvg(toothPrims('26', [branch], PRINT_PALETTE))).toBe(primsToSvg(toothPrims('26', [root], PRINT_PALETTE)));
    }
  });

  it('top view of the mouth map: marks on a molar and an incisor, in print and on screen', () => {
    for (const id of NEW_FINDINGS) {
      for (const fdi of ['16', '11']) {
        const size = toothFootprint(fdi);
        expect(occlusalPrims('findings', [id], undefined, PRINT_PALETTE, size).length, `${id} ${fdi}`).toBeGreaterThan(0);
        expect(occlusalPrims('findings', [id], undefined, SCREEN_PALETTE, size).length, `${id} ${fdi} screen`).toBeGreaterThan(0);
      }
    }
  });

  it('the picture for the slides names them and draws them, in English and in Arabic', () => {
    const teeth = Object.fromEntries(NEW_FINDINGS.map((id, i) => [['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23'][i], { status: [id] }]));
    const data = parseToothChart({ system: 'FDI', dentition: 'permanent', teeth });
    for (const lang of ['en', 'ar'] as const) {
      const { svg } = toothChartSvg(data, lang);
      expect(svg).not.toMatch(/NaN|undefined/);
      for (const id of NEW_FINDINGS) {
        const node = BUILTIN_TREE.findings.find((n) => n.id === id)!;
        expect(svg, `${lang} ${id}`).toContain(node.label[lang].replace(/&/g, '&amp;'));
      }
      expect(svg).toContain('>ED<');
      expect(svg).toContain('>TR<');
    }
  });
});

describe('the new planned items draw in every picture', () => {
  it('side view: the dashed outline plus a mark, each its own picture, in the plan colour', () => {
    const seen = new Set<string>();
    for (const id of NEW_PLAN) {
      const prims = planPrims('16', [id], PLAN_PRINT);
      expect(prims.length, id).toBeGreaterThan(1);
      expect(prims[0]).toMatchObject({ t: 'path', dash: expect.any(String) });
      const svg = primsToSvg(prims);
      expect(svg, id).not.toMatch(/NaN|undefined|var\(/);
      seen.add(svg);
      expect(planLegendPrims(id, PLAN_PRINT).length, id).toBeGreaterThan(1);
      expect(primsToSvg(planPrims('46', [id], PLAN_SCREEN)), id).toContain('var(--accent)');
    }
    expect(seen.size).toBe(NEW_PLAN.length);
  });

  it('a branch draws exactly like its root', () => {
    expect(primsToSvg(planPrims('26', ['denture.cast'], PLAN_PRINT))).toBe(primsToSvg(planPrims('26', ['denture'], PLAN_PRINT)));
    expect(primsToSvg(planPrims('26', ['fluoride.sdf'], PLAN_PRINT))).toBe(primsToSvg(planPrims('26', ['fluoride'], PLAN_PRINT)));
  });

  it('top view of the mouth map', () => {
    for (const id of NEW_PLAN) {
      for (const fdi of ['16', '11']) expect(occlusalPrims('plan', [id], undefined, PLAN_PRINT, toothFootprint(fdi)).length, `${id} ${fdi}`).toBeGreaterThan(0);
    }
  });

  it('the picture for the slides names them and draws them, in English and in Arabic', () => {
    const teeth = Object.fromEntries(NEW_PLAN.map((id, i) => [['18', '17', '16', '15', '14', '13', '12', '11', '21'][i], { plan: [id] }]));
    const plan = parseToothPlan({ teeth });
    for (const lang of ['en', 'ar'] as const) {
      const { svg } = toothPlanSvg(plan, undefined, lang, 'FDI', 'permanent');
      expect(svg).not.toMatch(/NaN|undefined/);
      for (const id of NEW_PLAN) {
        const node = BUILTIN_TREE.plan.find((n) => n.id === id)!;
        expect(svg, `${lang} ${id}`).toContain(node.label[lang].replace(/&/g, '&amp;'));
      }
      expect(svg).toContain('>HS<');
      expect(svg).toContain('>RD<');
    }
  });
});

describe('old documents and a dentist’s own options stay valid beside the new roots', () => {
  /** What the Console saved BEFORE the new roots existed: the 13 and 21 roots only, one of them renamed, one hidden, one of the owner's own added. */
  const oldRoots = (side: 'findings' | 'plan') =>
    BUILTIN_TREE[side]
      .filter((n) => !(side === 'findings' ? NEW_FINDINGS : NEW_PLAN).includes(n.id))
      .map((n) => ({ ...n, children: n.children?.filter((c) => !c.id.endsWith('.arrested') && !c.id.endsWith('.lost')) }))
      .map(({ children, ...n }) => ({ ...n, ...(children?.length ? { children } : {}) }));
  const oldDoc = (): ToothOptionTree => {
    const findings = oldRoots('findings').map((n) => (n.id === 'caries' ? { ...n, label: { en: 'Decay', ar: 'نخر' } } : n.id === 'mobile' ? { ...n, retired: true } : n));
    findings.splice(findings.length - 1, 0, { id: 'u_ab12cd34', label: { en: 'My finding', ar: 'نتيجتي' }, mark: { badge: 'MF' } });
    return { v: 1, findings, plan: oldRoots('plan'), firstBySpecialty: { endo: { findings: ['caries', 'rct'], plan: ['rct', 'crown'] } } };
  };

  it('still passes the strict check (only the original built-in roots are demanded)', () => {
    const r = toothOptionTreeSchema.safeParse(oldDoc());
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });

  it('merges over the built-in tree: the owner’s changes stay, the new roots appear, "other" is last', () => {
    const tree = standardToothTree({ toothOptions: oldDoc() } as unknown as ContentDoc, BUILTIN_TREE);
    expect(tree).not.toBe(BUILTIN_TREE);
    const f = tree.findings.map((n) => n.id);
    const p = tree.plan.map((n) => n.id);
    for (const id of NEW_FINDINGS) expect(f, id).toContain(id);
    for (const id of NEW_PLAN) expect(p, id).toContain(id);
    expect(f).toContain('u_ab12cd34');
    expect(f.at(-1)).toBe('other');
    expect(p.at(-1)).toBe('other');
    expect(tree.findings.find((n) => n.id === 'caries')!.label.en).toBe('Decay');
    expect(tree.findings.find((n) => n.id === 'mobile')!.retired).toBe(true);
    // the new roots keep their marks and branches; the first branches added later to an old root are there too
    expect(tree.findings.find((n) => n.id === 'pulp')!.mark).toEqual({ shape: 'triangle', color: 'red' });
    expect(tree.findings.find((n) => n.id === 'pulp')!.children?.length).toBe(10);
    expect(tree.findings.find((n) => n.id === 'caries')!.children?.some((c) => c.id === 'caries.arrested')).toBe(true);
    // the owner's own "first shown" list wins for the side he set; the other specialties use the built-in lists with the new roots
    expect(findingsFor('endo', tree).main).toEqual(['caries', 'rct']);
    expect(findingsFor('perio', tree).main).toContain('periodontal');
    expect(planItemsFor('endo', tree).main).toEqual(['rct', 'crown']);
    expect(planItemsFor('ortho', tree).main).toContain('exposure');
    // the merged tree is itself a valid tree
    expect(toothOptionTreeSchema.safeParse(tree).success).toBe(true);
  });

  it('a dentist’s own overlay (hide one, add one) leaves the new roots in place', () => {
    const tree = mergeTrees(BUILTIN_TREE, {
      findings: [{ id: 'caries', retired: true }, { id: 'u_11112222', label: { en: 'Mine', ar: 'لي' }, mark: { shape: 'ring', color: 'green' } }],
      plan: [{ id: 'fluoride', label: { en: 'Fluoride varnish', ar: 'ورنيش' } }],
    });
    for (const id of NEW_FINDINGS) expect(tree.findings.some((n) => n.id === id), id).toBe(true);
    expect(tree.plan.find((n) => n.id === 'fluoride')!.label.en).toBe('Fluoride varnish');
    expect(tree.plan.find((n) => n.id === 'fluoride')!.mark).toEqual({ badge: 'F' });
    expect(tree.findings.at(-1)!.id).toBe('u_11112222'); // appended, as any option of the dentist's own
  });

  it('a saved case that holds a new root reads back on any tree, and an unknown id never crashes the readers', () => {
    const chart = parseToothChart({ teeth: { 16: { status: ['pulp.necrosis', 'periodontal.furcation.grade3'] }, 26: { status: ['totallyUnknown.word'] } } });
    expect(chart.teeth['16'].status).toEqual(['pulp.necrosis', 'periodontal.furcation.grade3']);
    expect(() => toothPrims('16', ['totallyUnknown.word', 'pulp.necrosis'], PRINT_PALETTE)).not.toThrow();
    expect(() => parseToothOptionTree({ findings: [{ id: 'pulp', label: { en: 'x', ar: 'y' }, mark: { shape: 'nonsense' } }], plan: 5 })).not.toThrow();
    // an old document that lacks the new roots reads fine (tolerant reader)
    const old = parseToothOptionTree(oldDoc());
    expect(old.findings.some((n) => n.id === 'pulp')).toBe(false);
    expect(old.findings.length).toBe(14);
  });
});
