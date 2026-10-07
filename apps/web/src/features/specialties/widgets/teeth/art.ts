/**
 * The drawing of one tooth, as plain data. The on-screen chart (React) and the exported picture (an SVG string, later a PNG)
 * both walk the same list, so a status looks the same in the editor, the slide and the web page.
 *
 * Coordinates: every tooth is drawn in a 40 × 64 box with the ROOT at the top and the CROWN at the bottom (an upper tooth).
 * A lower tooth is the same drawing flipped upside down by the caller. The only text in a mark is the letters of a badge, which carries a `flip` flag so it still reads upright on a lower tooth.
 */
import { MARK_COLORS, type FindingShape, type GenericShape } from '@casecapture/shared';
import { esc } from '@/lib/text';
import { TOOTH_STATUSES } from './builtinRoots';
import { markOf, type MarkContext } from './marks';
import { isUpper, toothType, type ToothType } from './numbering';

export const TOOTH_W = 40;
export const TOOTH_H = 64;

export type Prim =
  | { t: 'path'; d: string; fill?: string; stroke?: string; sw?: number; dash?: string; op?: number }
  | { t: 'circle'; cx: number; cy: number; r: number; fill?: string; stroke?: string; sw?: number; op?: number }
  | { t: 'rect'; x: number; y: number; w: number; h: number; rx?: number; fill?: string; stroke?: string; sw?: number; op?: number }
  /** A small pill with one to three letters (an option of the dentist's own). `flip` is set on lower teeth, whose whole drawing is mirrored, so the letters read upright. */
  | { t: 'badge'; text: string; cx: number; cy: number; fill: string; ink: string; flip?: boolean };

/** The font of the letters on a badge in the exported picture. */
export const BADGE_FONT = "Inter, 'Segoe UI', Arial, Helvetica, sans-serif";
/** Where the badges of one tooth sit (centre of the crown first; a second and third stack above and below). */
const BADGE_Y = [46, 34, 58] as const;
export const BADGE_W = 16;
export const BADGE_H = 11;

/** Colours for one rendering. The chart uses theme tokens (`var(--…)`), the exported picture uses fixed print colours. */
export interface Palette {
  paper: string;
  tooth: string;
  root: string;
  line: string;
  /** The colour of each of the 13 built-in findings, by id. */
  status: Record<string, string>;
  /** Every colour a mark can have, by name (`MARK_COLORS`). */
  mark: Record<string, string>;
}

const markColors = (css: (c: (typeof MARK_COLORS)[number]) => string): Record<string, string> => Object.fromEntries(MARK_COLORS.map((c) => [c.id, css(c)]));

const hex = (h: string) => `#${h}`;
export const PRINT_PALETTE: Palette = {
  paper: '#FFFFFF',
  tooth: '#FFFFFF',
  root: '#EEF1F5',
  line: '#7B8794',
  status: Object.fromEntries(TOOTH_STATUSES.map((s) => [s.id, hex(s.print)])),
  mark: markColors((c) => hex(c.print)),
};

export const SCREEN_PALETTE: Palette = {
  paper: 'var(--surface)',
  tooth: 'var(--surface)',
  root: 'var(--surface-2)',
  line: 'var(--border-strong)',
  status: Object.fromEntries(TOOTH_STATUSES.map((s) => [s.id, `var(${s.token})`])),
  mark: markColors((c) => `var(${c.token})`),
};

export interface Shape {
  crown: string;
  roots: string[];
  /** Pulp canal lines for a root-canal-treated tooth, root tip to crown. */
  canals: string[];
}

const SHAPES: Record<ToothType, Shape> = {
  incisor: {
    crown: 'M14 30 L26 30 Q31 38 30 50 Q29.5 59 27 61 L13 61 Q10.5 59 10 50 Q9 38 14 30 Z',
    roots: ['M15 30.5 Q17 12 20 3 Q23 12 25 30.5 Z'],
    canals: ['M20 7 L20 40'],
  },
  canine: {
    crown: 'M13 30 L27 30 Q32 38 31 49 Q30 54 20 63 Q10 54 9 49 Q8 38 13 30 Z',
    roots: ['M14.5 30.5 Q17 10 20 1 Q23 10 25.5 30.5 Z'],
    canals: ['M20 5 L20 42'],
  },
  premolar: {
    crown: 'M12 30 L28 30 Q33 38 32 50 Q31 58 27 59 L23 55 L20 57 L17 55 L13 59 Q9 58 8 50 Q7 38 12 30 Z',
    roots: ['M14 30.5 Q16 12 20 4 Q24 12 26 30.5 Z'],
    canals: ['M20 8 L20 40'],
  },
  molar: {
    crown: 'M8 30 L32 30 Q38 36 37 48 Q36 59 31 59 L27 55 L23 58 L20 55 L17 58 L13 55 L9 59 Q4 59 3 48 Q2 36 8 30 Z',
    roots: ['M8 30.5 Q8 14 12 5 Q16 14 18 30.5 Z', 'M22 30.5 Q24 14 28 5 Q32 14 32 30.5 Z'],
    canals: ['M12.5 9 L13 40', 'M27.5 9 L27 40'],
  },
};

/** The outline of a tooth of this type (the planned-treatment marks draw on the same crown and canals). */
export const shapeOf = (fdi: string): Shape => SHAPES[toothType(fdi)];

/** The built-in shapes a findings option can reuse by name. */
const FINDING_SET: ReadonlySet<string> = new Set<FindingShape>(['missing', 'caries', 'restoration', 'rct', 'crown', 'abutment', 'pontic', 'implant', 'impacted', 'extraction', 'mobile', 'fractured', 'other']);
const GENERIC_SET: ReadonlySet<string> = new Set<GenericShape>(['dot', 'ring', 'square', 'diamond', 'triangle', 'bar', 'hatch', 'star']);

const starPath = (cx: number, cy: number, outer: number, inner: number): string => {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const r = i % 2 === 0 ? outer : inner;
    const a = (-90 + i * 36) * (Math.PI / 180);
    return `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
  });
  return `M${pts.join(' L')} Z`;
};
const STAR = starPath(20, 46, 9.5, 4);

/**
 * The eight plain shapes, for an option of the dentist's own: the same drawing in both charts. In the 40 × 64 tooth box, around the
 * middle of the crown.
 */
export function genericPrims(shape: GenericShape, c: string, paper: string): Prim[] {
  switch (shape) {
    case 'dot':
      return [{ t: 'circle', cx: 20, cy: 46, r: 5.5, fill: c, stroke: paper, sw: 1.2 }];
    case 'ring':
      return [{ t: 'circle', cx: 20, cy: 46, r: 7, stroke: c, sw: 2.6 }];
    case 'square':
      return [{ t: 'rect', x: 14, y: 40, w: 12, h: 12, rx: 2, fill: c }];
    case 'diamond':
      return [{ t: 'path', d: 'M20 37 L29.5 46 L20 55 L10.5 46 Z', fill: c }];
    case 'triangle':
      return [{ t: 'path', d: 'M20 37.5 L30 54 L10 54 Z', fill: c }];
    case 'bar':
      return [{ t: 'rect', x: 7, y: 43.5, w: 26, h: 5, rx: 2, fill: c }];
    case 'hatch':
      return ['M9 53 L25 37', 'M14 58 L32 40', 'M21 59 L33 47'].map((d): Prim => ({ t: 'path', d, stroke: c, sw: 2.4 }));
    case 'star':
      return [{ t: 'path', d: STAR, fill: c, stroke: paper, sw: 0.8 }];
  }
}

/** A letters badge on a tooth: the n-th badge of the tooth sits at its own height. `upper` is false for a lower tooth (mirrored by the caller). */
export function badgePrim(text: string, n: number, c: string, pal: Pick<Palette, 'paper'>, upper: boolean): Prim {
  return { t: 'badge', text, cx: 20, cy: BADGE_Y[Math.min(n, BADGE_Y.length - 1)], fill: c, ink: pal.paper, ...(upper ? {} : { flip: true }) };
}

/**
 * Draw one tooth with its options (ids of the findings tree), in the 40 × 64 box described above. Each id draws the mark it resolves to
 * (its own, else its parent's, up to its root's), so a branch without a mark looks exactly like its root. `ctx` carries the tree and the
 * chart's label snapshot; without it the built-in tree is read.
 */
export function toothPrims(fdi: string, statuses: readonly string[], pal: Palette, ctx?: MarkContext): Prim[] {
  const shape = SHAPES[toothType(fdi)];
  const out: Prim[] = [];
  // What each option draws: a built-in shape (kept once, with the colour of the first option that asked for it), plain shapes, badges.
  const built = new Map<string, string>();
  const plain = new Map<string, { shape: GenericShape; c: string }>();
  const badges: { text: string; c: string }[] = [];
  for (const id of statuses) {
    const m = markOf('findings', id, ctx);
    const c = (m.color && pal.mark[m.color]) || pal.status.other;
    if ('badge' in m) {
      if (!badges.some((b) => b.text === m.badge && b.c === c)) badges.push({ text: m.badge, c }); // two options that inherit one badge draw it once
    }
    else if (FINDING_SET.has(m.shape)) {
      if (!built.has(m.shape)) built.set(m.shape, c);
    } else {
      const g = (GENERIC_SET.has(m.shape) ? m.shape : 'dot') as GenericShape;
      plain.set(`${g}|${c}`, { shape: g, c });
    }
  }
  const has = (s: FindingShape) => built.has(s);
  const colour = (s: FindingShape) => built.get(s)!;
  const missing = has('missing');
  const pontic = has('pontic');
  const implant = has('implant');

  // The tooth itself. A missing tooth is only a dashed ghost; a pontic has no root; an implant has a screw instead of a root.
  if (missing) {
    for (const d of [...(pontic || implant ? [] : shape.roots), shape.crown]) out.push({ t: 'path', d, stroke: pal.line, sw: 1.6, dash: '3 3', op: 0.7 });
  } else {
    if (!pontic && !implant) for (const d of shape.roots) out.push({ t: 'path', d, fill: pal.root, stroke: pal.line, sw: 1.4 });
    out.push({ t: 'path', d: shape.crown, fill: pal.tooth, stroke: pal.line, sw: 1.4 });
  }

  if (implant) {
    const c = colour('implant');
    out.push({ t: 'rect', x: 16.5, y: 6, w: 7, h: 25, rx: 1.5, fill: c });
    for (const y of [10, 15, 20, 25]) out.push({ t: 'path', d: `M16.5 ${y} L23.5 ${y + 2.4}`, stroke: pal.paper, sw: 1.3 });
  }
  if (has('rct')) for (const d of shape.canals) out.push({ t: 'path', d, stroke: colour('rct'), sw: 3.2 });
  if (has('restoration')) out.push({ t: 'rect', x: 12.5, y: 39, w: 15, h: 12, rx: 2.5, fill: colour('restoration') });
  if (has('crown') || has('abutment') || pontic) {
    const c = colour(has('crown') ? 'crown' : has('abutment') ? 'abutment' : 'pontic');
    out.push({ t: 'path', d: shape.crown, fill: c, op: 0.28 });
    out.push({ t: 'path', d: shape.crown, stroke: c, sw: 3 });
  }
  if (pontic) for (const d of ['M9 57 L29 37', 'M9 49 L23 35', 'M17 58 L33 42']) out.push({ t: 'path', d, stroke: colour('pontic'), sw: 1.6, op: 0.9 });
  if (has('abutment') || pontic) {
    const c = colour(has('abutment') ? 'abutment' : 'pontic');
    out.push({ t: 'rect', x: 0, y: 43, w: 6, h: 5, rx: 1, fill: c }, { t: 'rect', x: 34, y: 43, w: 6, h: 5, rx: 1, fill: c });
  }
  if (has('caries')) out.push({ t: 'circle', cx: 20, cy: 46, r: 6, fill: colour('caries'), stroke: pal.paper, sw: 1.2 });
  if (has('fractured')) out.push({ t: 'path', d: 'M8 40 L14 47 L20 38 L26 49 L32 41', stroke: colour('fractured'), sw: 3 });
  if (has('impacted')) out.push({ t: 'rect', x: 0, y: 32, w: 40, h: 4, rx: 1.5, fill: colour('impacted') });
  if (has('mobile')) for (const d of ['M6 38 Q1.5 46 6 54', 'M34 38 Q38.5 46 34 54']) out.push({ t: 'path', d, stroke: colour('mobile'), sw: 3 });
  if (has('other')) {
    out.push({ t: 'circle', cx: 20, cy: 46, r: 7.5, stroke: colour('other'), sw: 2.5 });
    out.push({ t: 'circle', cx: 20, cy: 46, r: 2, fill: colour('other') });
  }
  if (has('extraction')) out.push({ t: 'path', d: 'M5 8 L35 60 M35 8 L5 60', stroke: colour('extraction'), sw: 4 });
  for (const g of plain.values()) out.push(...genericPrims(g.shape, g.c, pal.paper));
  badges.forEach((b, n) => out.push(badgePrim(b.text, n, b.c, pal, isUpper(fdi))));
  return out;
}

/** Plain-text SVG of a list of prims (used by the exported picture). Numbers are fixed, colours come from the palette. */
export function primsToSvg(prims: readonly Prim[]): string {
  return prims
    .map((p) => {
      if (p.t === 'badge') {
        const flip = p.flip ? ' scale(1 -1)' : '';
        return `<g transform="translate(${p.cx} ${p.cy})${flip}"><rect x="${-BADGE_W / 2}" y="${-BADGE_H / 2}" width="${BADGE_W}" height="${BADGE_H}" rx="${BADGE_H / 2}" fill="${p.fill}"/><text x="0" y="2.7" text-anchor="middle" font-family="${BADGE_FONT}" font-size="7.5" font-weight="700" fill="${p.ink}">${esc(p.text)}</text></g>`;
      }
      const paint = `fill="${p.fill ?? 'none'}"${p.stroke ? ` stroke="${p.stroke}" stroke-width="${p.sw ?? 1}" stroke-linecap="round" stroke-linejoin="round"` : ''}${p.op !== undefined ? ` opacity="${p.op}"` : ''}`;
      if (p.t === 'path') return `<path d="${p.d}" ${paint}${p.dash ? ` stroke-dasharray="${p.dash}"` : ''}/>`;
      if (p.t === 'circle') return `<circle cx="${p.cx}" cy="${p.cy}" r="${p.r}" ${paint}/>`;
      return `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}"${p.rx ? ` rx="${p.rx}"` : ''} ${paint}/>`;
    })
    .join('');
}

/** A swatch for the legend: a plain incisor-sized crown showing only this option's mark. */
export function legendPrims(status: string, pal: Palette, ctx?: MarkContext): Prim[] {
  return toothPrims('11', [status], pal, ctx);
}
