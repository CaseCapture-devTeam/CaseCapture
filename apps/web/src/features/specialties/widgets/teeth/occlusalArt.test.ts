import { describe, expect, it } from 'vitest';
import { FINDING_SHAPES, GENERIC_SHAPES, PLAN_SHAPES, type ToothOptionTree } from '@casecapture/shared';
import { SCREEN_PALETTE } from './art';
import { isGhost, occlusalPrims, type OccPrim, type OccSize } from './occlusalArt';
import { FADED_SCREEN, PLAN_SCREEN } from './planArt';
import { BUILTIN_TREE } from './builtinTree';
import { toothFootprint } from './mouthMap';

const MOLAR: OccSize = toothFootprint('16');
const INCISOR: OccSize = toothFootprint('11');
const findings = (ids: string[], size = MOLAR, pal = SCREEN_PALETTE, ctx?: Parameters<typeof occlusalPrims>[2]) => occlusalPrims('findings', ids, ctx, pal, size);
const plan = (ids: string[], size = MOLAR, ctx?: Parameters<typeof occlusalPrims>[2]) => occlusalPrims('plan', ids, ctx, PLAN_SCREEN, size);

/** A tree with options of the dentist's own on top of the built-in ones. */
const custom = (side: 'findings' | 'plan', options: ToothOptionTree['findings']): { tree: ToothOptionTree } => ({
  tree: { ...BUILTIN_TREE, [side]: [...BUILTIN_TREE[side], ...options] },
});

const kinds = (prims: OccPrim[]) => prims.map((p) => p.t);
const colours = (prims: OccPrim[]) => new Set(prims.flatMap((p) => ('fill' in p && p.fill ? [p.fill] : []).concat('stroke' in p && p.stroke ? [p.stroke] : [])));
const json = (prims: OccPrim[]) => JSON.stringify(prims);
/** Every number in the primitives is finite and the shapes have a size. */
function sane(prims: OccPrim[]) {
  for (const p of prims) {
    for (const v of Object.values(p)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    if (p.t === 'circle') expect(p.r).toBeGreaterThan(0);
    if (p.t === 'rect') {
      expect(p.w).toBeGreaterThan(0);
      expect(p.h).toBeGreaterThan(0);
    }
    if (p.t === 'path') expect(p.d).toMatch(/^M/);
  }
}

describe('occlusalPrims: the built-in marks', () => {
  it('draws nothing for a tooth that holds nothing', () => {
    expect(findings([])).toEqual([]);
    expect(plan([])).toEqual([]);
  });

  it.each(FINDING_SHAPES)('gives the finding "%s" a symbol of its own, in its colour, on every kind of tooth', (id) => {
    for (const size of [MOLAR, INCISOR, toothFootprint('55'), toothFootprint('13')]) {
      const prims = findings([id], size);
      expect(prims.length).toBeGreaterThan(0);
      sane(prims);
      expect([...colours(prims)].some((c) => c.startsWith('var(--'))).toBe(true);
    }
  });

  it.each(PLAN_SHAPES)('gives the planned item "%s" a symbol of its own, in the plan colour, on every kind of tooth', (id) => {
    for (const size of [MOLAR, INCISOR, toothFootprint('55'), toothFootprint('13')]) {
      const prims = plan([id], size);
      expect(prims.length).toBeGreaterThan(0);
      sane(prims);
      expect([...colours(prims)].every((c) => c === PLAN_SCREEN.plan || c === PLAN_SCREEN.paper)).toBe(true);
    }
  });

  it('draws every built-in finding differently from every other', () => {
    const seen = new Map<string, string>();
    for (const id of FINDING_SHAPES) {
      const key = json(findings([id]));
      expect(seen.get(key), `${id} looks like ${seen.get(key)}`).toBeUndefined();
      seen.set(key, id);
    }
    expect(seen.size).toBe(FINDING_SHAPES.length);
  });

  it('draws every built-in planned item differently from every other, and from every finding', () => {
    const seen = new Map<string, string>();
    for (const id of PLAN_SHAPES) {
      const key = json(plan([id]));
      expect(seen.get(key), `${id} looks like ${seen.get(key)}`).toBeUndefined();
      seen.set(key, id);
    }
    expect(seen.size).toBe(PLAN_SHAPES.length);
    for (const id of FINDING_SHAPES) expect(seen.has(json(findings([id])))).toBe(false);
  });

  it('draws the symbols the dentists were promised', () => {
    // a missing tooth is a ghost: its own outline is dashed and replaced
    const missing = findings(['missing']);
    expect(isGhost(missing)).toBe(true);
    expect(missing.every((p) => p.t === 'outline' && !!p.dash && p.fill === undefined)).toBe(true);
    // an extraction is a cross over the tooth (two crossing lines in one path); a planned one is dashed
    for (const prims of [findings(['extraction']), plan(['extraction'])]) {
      const x = prims.find((p) => p.t === 'path')!;
      expect(x.t === 'path' && (x.d.match(/M/g) ?? []).length).toBe(2);
    }
    expect(plan(['extraction']).some((p) => p.t === 'path' && !!p.dash)).toBe(true);
    expect(findings(['extraction']).some((p) => p.t === 'path' && !!p.dash)).toBe(false);
    // an implant is a ring with a dot inside
    expect(kinds(findings(['implant'])).filter((t) => t === 'circle').length).toBeGreaterThanOrEqual(2);
    // a crown is a thick ring just inside the outline; steel crowns are dotted
    const crown = findings(['crown']);
    expect(crown.some((p) => p.t === 'outline' && p.scale < 1 && !!p.stroke)).toBe(true);
    expect(plan(['ssc']).some((p) => p.t === 'outline' && p.scale < 1 && (p.dash ?? '').startsWith('0.1'))).toBe(true);
    // an abutment has bars towards both neighbours, a pontic is a ghost with a bar through it
    expect(findings(['abutment']).filter((p) => p.t === 'rect').length).toBe(2);
    const pontic = findings(['pontic']);
    expect(isGhost(pontic)).toBe(true);
    expect(pontic.filter((p) => p.t === 'rect').length).toBe(1);
    // a restoration is a filled rounded square, the root canal a dot, caries a spot away from the middle
    expect(findings(['restoration']).find((p) => p.t === 'rect')).toMatchObject({ fill: SCREEN_PALETTE.mark.cyan });
    expect(findings(['rct'])).toHaveLength(1);
    const spot = findings(['caries'])[0]!;
    expect(spot.t === 'circle' && Math.hypot(spot.cx, spot.cy)).toBeGreaterThan(1);
    // retreatment is a dot with a ring
    expect(kinds(plan(['retreatment']))).toEqual(['circle', 'circle']);
    // mobile: one arc on each side
    expect(findings(['mobile']).filter((p) => p.t === 'path')).toHaveLength(2);
    // the veneer and the scaling marks sit on the OUTWARD side (y > 0), the perio line goes from there inwards
    for (const id of ['veneer', 'scaling', 'perioSurgery']) {
      const d = plan([id]).filter((p): p is Extract<OccPrim, { t: 'path' }> => p.t === 'path')[0]!;
      const ys = [...d.d.matchAll(/(-?\d+\.?\d*) (-?\d+\.?\d*)/g)].map((m) => Number(m[2]));
      expect(Math.max(...ys), id).toBeGreaterThan(0);
    }
  });

  it('uses the colour of the built-in finding and falls back for a mark without one', () => {
    expect(colours(findings(['caries']))).toContain(SCREEN_PALETTE.mark.red);
    expect(colours(findings(['rct']))).toContain(SCREEN_PALETTE.mark.violet);
    expect(colours(findings(['missing']))).toContain(SCREEN_PALETTE.mark.grey);
  });
});

describe('occlusalPrims: the plain shapes, badges and options of the dentist’s own', () => {
  const ownGeneric = (shape: string, color?: string) => custom('findings', [{ id: 'z1', label: { en: 'Mine', ar: 'لي' }, mark: { shape, ...(color ? { color } : {}) } } as never]);

  it.each(GENERIC_SHAPES)('draws the plain shape "%s" flat, in the colour of the option (findings) or the plan colour (plan)', (shape) => {
    const f = findings(['z1'], MOLAR, SCREEN_PALETTE, ownGeneric(shape, 'violet'));
    expect(f.length).toBeGreaterThan(0);
    sane(f);
    expect(colours(f)).toContain(SCREEN_PALETTE.mark.violet);
    const treePlan = custom('plan', [{ id: 'z1', label: { en: 'Mine', ar: 'لي' }, mark: { shape } } as never]);
    const p = plan(['z1'], MOLAR, treePlan);
    expect(p.length).toBeGreaterThan(0);
    expect(colours(p)).toContain(PLAN_SCREEN.plan);
  });

  it('draws the eight plain shapes differently from each other', () => {
    const set = new Set(GENERIC_SHAPES.map((s) => json(findings(['z1'], MOLAR, SCREEN_PALETTE, ownGeneric(s)))));
    expect(set.size).toBe(8);
  });

  it('draws the hatch as three diagonal lines', () => {
    expect(findings(['z1'], MOLAR, SCREEN_PALETTE, ownGeneric('hatch')).filter((p) => p.t === 'path')).toHaveLength(3);
  });

  it('draws a badge as its letters on an upright pill, centred on an anchor point', () => {
    const tree = custom('findings', [{ id: 'z1', label: { en: 'Mine', ar: 'لي' }, mark: { badge: 'AB', color: 'amber' } } as never]);
    const prims = findings(['z1'], MOLAR, SCREEN_PALETTE, tree);
    expect(prims).toHaveLength(1);
    const b = prims[0]!;
    expect(b).toMatchObject({ t: 'badge', text: 'AB', fill: SCREEN_PALETTE.mark.amber, x: 0, y: 0 });
    expect(b.t === 'badge' && b.w).toBeGreaterThan(b.t === 'badge' ? b.size : 0);
  });

  it('lets a child option without a mark of its own draw exactly like its root', () => {
    const tree = custom('findings', []);
    const root = BUILTIN_TREE.findings.find((o) => o.id === 'caries')!;
    const kid = { id: 'caries.deep', label: { en: 'Deep', ar: 'عميق' } };
    const withKid = { tree: { ...tree.tree, findings: tree.tree.findings.map((o) => (o.id === 'caries' ? { ...root, children: [kid] } : o)) } };
    expect(json(findings(['caries.deep'], MOLAR, SCREEN_PALETTE, withKid))).toBe(json(findings(['caries'])));
  });

  it('gives an option of the dentist’s own its own colour, and a child that sets none keeps its parent’s', () => {
    const tree = custom('findings', [
      { id: 'z1', label: { en: 'Mine', ar: 'لي' }, mark: { shape: 'caries', color: 'green' }, children: [{ id: 'z1.a', label: { en: 'Kid', ar: 'ط' } }] } as never,
    ]);
    expect(colours(findings(['z1'], MOLAR, SCREEN_PALETTE, tree))).toContain(SCREEN_PALETTE.mark.green);
    expect(colours(findings(['z1.a'], MOLAR, SCREEN_PALETTE, tree))).toContain(SCREEN_PALETTE.mark.green);
    expect(json(findings(['z1'], MOLAR, SCREEN_PALETTE, tree))).not.toBe(json(findings(['caries'])));
  });

  it('draws an unknown id as a plain dot, like the side view', () => {
    const prims = findings(['nope']);
    expect(kinds(prims)).toEqual(['circle']);
  });
});

describe('occlusalPrims: faded findings and several options on one tooth', () => {
  it('draws findings in the faded palette with no colour of their own', () => {
    const prims = findings(['caries', 'rct'], MOLAR, FADED_SCREEN);
    expect([...colours(prims)].filter((c) => c !== FADED_SCREEN.paper)).toEqual([FADED_SCREEN.mark.grey]);
  });

  it('layers up to three options, rings first, the middle symbols side by side, a cross last', () => {
    const prims = findings(['extraction', 'caries', 'crown']);
    // crown ring (outlines) → caries (centre) → extraction cross
    expect(kinds(prims)).toEqual(['outline', 'outline', 'circle', 'path']);
    const two = findings(['caries', 'restoration']);
    const [a, b] = [two[0]!, two[1]!];
    expect(a.t === 'circle' && b.t === 'rect').toBe(true);
    // two symbols share the middle: they sit apart and are smaller than one alone
    const alone = findings(['caries'])[0]!;
    expect(a.t === 'circle' && alone.t === 'circle' && a.r).toBeLessThan(alone.t === 'circle' ? alone.r : 0);
    expect(a.t === 'circle' && a.cx).toBeLessThan(0);
    expect(b.t === 'rect' && b.x + b.w / 2).toBeGreaterThan(0);
  });

  it('draws the same marks once when two options resolve to the same mark', () => {
    expect(json(findings(['caries', 'caries']))).toBe(json(findings(['caries'])));
  });

  it('shows the first two options and a small "+n" when there are more than three', () => {
    const ids = ['caries', 'restoration', 'rct', 'implant', 'mobile'];
    const prims = findings(ids);
    const text = prims.filter((p) => p.t === 'text');
    expect(text).toHaveLength(1);
    expect(text[0]).toMatchObject({ text: '+3' });
    // the first two are drawn (caries, restoration), the others are not
    expect(json(prims)).toContain(SCREEN_PALETTE.mark.red);
    expect(prims.some((p) => p.t === 'circle' && p.stroke === SCREEN_PALETTE.mark.slate)).toBe(false);
    expect(findings(ids.slice(0, 3)).some((p) => p.t === 'text')).toBe(false);
    expect(plan(['rct', 'crown', 'onlay', 'veneer']).filter((p) => p.t === 'text')[0]).toMatchObject({ text: '+2' });
  });

  it('keeps every number inside a sensible range for the smallest tooth', () => {
    const tiny = toothFootprint('85');
    for (const id of [...FINDING_SHAPES]) for (const p of findings([id], tiny)) if (p.t === 'circle') expect(Math.abs(p.cx) + p.r).toBeLessThan(tiny.w);
  });
});
