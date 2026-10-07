/**
 * The marks of the planned-treatment chart, as plain data in the same 40 × 64 tooth box as `art.ts` (root at the top, crown at the
 * bottom; a lower tooth is the same drawing flipped by the caller, so a mark never contains text).
 *
 * ONE look says "planned": a dashed outline around the tooth in the plan colour, and inside it a simple shape of its own for each
 * item. Findings (what is in the mouth today) are drawn underneath in neutral grey at a third of their strength, never in colour,
 * so a planned mark can not be mistaken for a finding. Colour is never the only cue: every item has its own shape and a name.
 */
import { PLAN_SHAPES, type GenericShape, type PlanShape } from '@casecapture/shared';
import { PRINT_PALETTE, SCREEN_PALETTE, badgePrim, genericPrims, shapeOf, type Palette, type Prim } from './art';
import { markOf, type MarkContext } from './marks';
import { isUpper } from './numbering';

/** Colours of one rendering of the plan layer. The chart uses theme tokens, the exported picture fixed print colours. */
export interface PlanPalette {
  /** The "planned" colour (outline and marks). */
  plan: string;
  /** The page colour, for cut-outs. */
  paper: string;
  /** The colours an option of the dentist's own may choose instead of the plan colour, by name (the palette of `art.ts`). */
  mark: Record<string, string>;
}
export const PLAN_PRINT: PlanPalette = { plan: '#0780A6', paper: '#FFFFFF', mark: PRINT_PALETTE.mark };
export const PLAN_SCREEN: PlanPalette = { plan: 'var(--accent)', paper: 'var(--surface)', mark: SCREEN_PALETTE.mark };

/** How strong today's findings are drawn under the plan. */
export const FADED_OPACITY = 0.35;

const GREY_PRINT = '#64748B';
const GREY_SCREEN = 'var(--text-3)';

/** The findings palette with every status in one neutral grey (the faded layer carries no colour of its own). */
export function fadedPalette(base: Palette): Palette {
  const grey = base === PRINT_PALETTE ? GREY_PRINT : base === SCREEN_PALETTE ? GREY_SCREEN : base.line;
  return { ...base, status: Object.fromEntries(Object.keys(base.status).map((k) => [k, grey])), mark: Object.fromEntries(Object.keys(base.mark).map((k) => [k, grey])) };
}
export const FADED_PRINT = fadedPalette(PRINT_PALETTE);
export const FADED_SCREEN = fadedPalette(SCREEN_PALETTE);

const HALO = 'M9 1 H31 Q39 1 39 9 V55 Q39 63 31 63 H9 Q1 63 1 55 V9 Q1 1 9 1 Z';
const circlePath = (cx: number, cy: number, r: number) => `M${cx - r} ${cy} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0`;

/** The mark of one built-in planned shape (not the outline), in the colour `pal.plan`. */
function marks(fdi: string, item: PlanShape, pal: Pick<PlanPalette, 'plan' | 'paper'>): Prim[] {
  const c = pal.plan;
  const shape = shapeOf(fdi);
  switch (item) {
    case 'extraction':
      return [{ t: 'path', d: 'M7 10 L33 58 M33 10 L7 58', stroke: c, sw: 3.6, dash: '6 4' }];
    case 'restoration': {
      const d = 'M15 39 H25 Q28 39 28 42 V49 Q28 52 25 52 H15 Q12 52 12 49 V42 Q12 39 15 39 Z';
      return [{ t: 'path', d, fill: c, op: 0.28 }, { t: 'path', d, stroke: c, sw: 2.2, dash: '3 2.5' }];
    }
    case 'rct':
      return shape.canals.map((d): Prim => ({ t: 'path', d, stroke: c, sw: 3, dash: '3 3' }));
    case 'retreatment':
      return [...shape.canals.map((d): Prim => ({ t: 'path', d, stroke: c, sw: 3, dash: '3 3' })), { t: 'path', d: circlePath(20, 47, 6), stroke: c, sw: 2.2 }];
    case 'postCore':
      return [
        { t: 'rect', x: 18, y: 7, w: 4, h: 28, rx: 1.2, fill: c },
        { t: 'rect', x: 11, y: 34, w: 18, h: 8, rx: 2, fill: c, op: 0.4 },
        { t: 'path', d: 'M11 34 H29', stroke: c, sw: 3.4 },
      ];
    case 'crown':
      return [{ t: 'path', d: shape.crown, fill: c, op: 0.22 }, { t: 'path', d: shape.crown, stroke: c, sw: 3, dash: '5 3' }];
    case 'onlay': {
      const d = 'M10 49 H30 V57 Q20 62 10 57 Z';
      return [{ t: 'path', d, fill: c, op: 0.4 }, { t: 'path', d, stroke: c, sw: 2.2, dash: '4 2.5' }];
    }
    case 'veneer': {
      const d = 'M12 33 Q32 46 12 59 Z';
      return [{ t: 'path', d, fill: c, op: 0.28 }, { t: 'path', d, stroke: c, sw: 2.8 }];
    }
    case 'bridgeAbutment':
      return [
        { t: 'path', d: shape.crown, fill: c, op: 0.2 },
        { t: 'path', d: shape.crown, stroke: c, sw: 3.2 },
        { t: 'rect', x: 0, y: 43, w: 6, h: 5, rx: 1, fill: c },
        { t: 'rect', x: 34, y: 43, w: 6, h: 5, rx: 1, fill: c },
      ];
    case 'bridgePontic':
      return [
        { t: 'path', d: shape.crown, stroke: c, sw: 2.4, dash: '4 3' },
        ...['M9 57 L29 37', 'M9 49 L23 35', 'M17 58 L33 42'].map((d): Prim => ({ t: 'path', d, stroke: c, sw: 1.8 })),
        { t: 'rect', x: 0, y: 43, w: 6, h: 5, rx: 1, fill: c },
        { t: 'rect', x: 34, y: 43, w: 6, h: 5, rx: 1, fill: c },
      ];
    case 'implant': {
      const threads = [11, 16, 21, 26].map((y): Prim => ({ t: 'path', d: `M16 ${y} L24 ${y + 2.4}`, stroke: c, sw: 1.4 }));
      return [{ t: 'rect', x: 16, y: 6, w: 8, h: 27, rx: 2, fill: c, op: 0.25 }, { t: 'path', d: 'M16 8 Q16 6 18 6 H22 Q24 6 24 8 V31 Q24 33 22 33 H18 Q16 33 16 31 Z', stroke: c, sw: 2, dash: '3 2' }, ...threads];
    }
    case 'scaling':
      return [{ t: 'path', d: 'M3 32 L9 25 L15 32 L21 25 L27 32 L33 25 L37 32', stroke: c, sw: 2.8 }];
    case 'perioSurgery':
      return [{ t: 'path', d: 'M2 31 Q11 19 20 31 Q29 43 38 31', stroke: c, sw: 3 }, { t: 'path', d: 'M20 31 V12', stroke: c, sw: 2.4, dash: '2.5 3' }];
    case 'orthoMove':
      return [{ t: 'path', d: 'M6 46 H34 M11 40 L5 46 L11 52 M29 40 L35 46 L29 52', stroke: c, sw: 3 }];
    case 'whitening':
      return [{ t: 'path', d: 'M20 35 Q21.5 43.5 30 45 Q21.5 46.5 20 55 Q18.5 46.5 10 45 Q18.5 43.5 20 35 Z', fill: c }];
    case 'sealant':
      return [14, 20, 26].map((x, i): Prim => ({ t: 'circle', cx: x, cy: i === 1 ? 47 : 53, r: 2.6, fill: c }));
    case 'pulpotomy':
      return [{ t: 'circle', cx: 20, cy: 37, r: 6, fill: c, op: 0.3 }, { t: 'path', d: circlePath(20, 37, 6), stroke: c, sw: 2.2, dash: '3 2' }];
    case 'ssc':
      return [
        { t: 'path', d: shape.crown, fill: c, op: 0.3 },
        { t: 'path', d: shape.crown, stroke: c, sw: 3.4, dash: '2 2' },
        { t: 'path', d: 'M9 42 H31 M9 51 H31', stroke: c, sw: 2 },
      ];
    case 'spaceMaintainer':
      return [
        { t: 'path', d: 'M3 38 V52 H37 V38', stroke: c, sw: 3 },
        { t: 'rect', x: 0, y: 34, w: 7, h: 8, rx: 1.5, fill: c },
        { t: 'rect', x: 33, y: 34, w: 7, h: 8, rx: 1.5, fill: c },
      ];
    case 'observe':
      return [{ t: 'path', d: circlePath(20, 46, 9), stroke: c, sw: 2.6, dash: '3 3' }];
    case 'other':
      return [{ t: 'path', d: 'M20 35 L31 46 L20 57 L9 46 Z', stroke: c, sw: 2.4, dash: '4 2.5' }, { t: 'circle', cx: 20, cy: 46, r: 2.2, fill: c }];
  }
}

const PLAN_SHAPE_SET: ReadonlySet<string> = new Set<string>(PLAN_SHAPES);
const GENERIC_SET: ReadonlySet<string> = new Set<GenericShape>(['dot', 'ring', 'square', 'diamond', 'triangle', 'bar', 'hatch', 'star']);

/**
 * The planned look of one tooth: the dashed outline, then the mark of every planned option (ids of the plan tree, in tree order). An
 * option draws the mark it resolves to (its own, else its parent's, up to its root's), so a branch without a mark looks exactly like its
 * root. A mark with a colour of its own draws in that colour; every other mark takes the plan colour.
 */
export function planPrims(fdi: string, items: readonly string[], pal: PlanPalette, ctx?: MarkContext): Prim[] {
  if (!items.length) return [];
  const out: Prim[] = [{ t: 'path', d: HALO, stroke: pal.plan, sw: 1.8, dash: '4 3', op: 0.95 }];
  const seen = new Set<string>();
  let badges = 0;
  for (const id of items) {
    const m = markOf('plan', id, ctx);
    const c = (m.color && pal.mark[m.color]) || pal.plan;
    const key = 'badge' in m ? `badge:${m.badge}|${c}` : `${m.shape}|${c}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if ('badge' in m) {
      out.push(badgePrim(m.badge, badges++, c, pal, isUpper(fdi)));
      continue;
    }
    if (PLAN_SHAPE_SET.has(m.shape)) out.push(...marks(fdi, m.shape as PlanShape, { plan: c, paper: pal.paper }));
    else out.push(...genericPrims((GENERIC_SET.has(m.shape) ? m.shape : 'dot') as GenericShape, c, pal.paper));
  }
  return out;
}

/** A swatch for the legend: a plain incisor with only this option planned. */
export const planLegendPrims = (item: string, pal: PlanPalette, ctx?: MarkContext): Prim[] => planPrims('11', [item], pal, ctx);
