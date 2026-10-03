/**
 * The drawing of one tooth, as plain data. The on-screen chart (React) and the exported picture (an SVG string, later a PNG)
 * both walk the same list, so a status looks the same in the editor, the slide and the web page.
 *
 * Coordinates: every tooth is drawn in a 40 × 64 box with the ROOT at the top and the CROWN at the bottom (an upper tooth).
 * A lower tooth is the same drawing flipped upside down by the caller. Marks never contain text, so flipping is safe.
 */
import { TOOTH_STATUSES, type ToothStatusId } from './model';
import { toothType, type ToothType } from './numbering';

export const TOOTH_W = 40;
export const TOOTH_H = 64;

export type Prim =
  | { t: 'path'; d: string; fill?: string; stroke?: string; sw?: number; dash?: string; op?: number }
  | { t: 'circle'; cx: number; cy: number; r: number; fill?: string; stroke?: string; sw?: number; op?: number }
  | { t: 'rect'; x: number; y: number; w: number; h: number; rx?: number; fill?: string; stroke?: string; sw?: number; op?: number };

/** Colours for one rendering. The chart uses theme tokens (`var(--…)`), the exported picture uses fixed print colours. */
export interface Palette {
  paper: string;
  tooth: string;
  root: string;
  line: string;
  status: Record<ToothStatusId, string>;
}

const hex = (h: string) => `#${h}`;
export const PRINT_PALETTE: Palette = {
  paper: '#FFFFFF',
  tooth: '#FFFFFF',
  root: '#EEF1F5',
  line: '#7B8794',
  status: Object.fromEntries(TOOTH_STATUSES.map((s) => [s.id, hex(s.print)])) as Palette['status'],
};

export const SCREEN_PALETTE: Palette = {
  paper: 'var(--surface)',
  tooth: 'var(--surface)',
  root: 'var(--surface-2)',
  line: 'var(--border-strong)',
  status: Object.fromEntries(TOOTH_STATUSES.map((s) => [s.id, `var(${s.token})`])) as Palette['status'],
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

/** Draw one tooth with its statuses, in the 40 × 64 box described above. */
export function toothPrims(fdi: string, statuses: readonly ToothStatusId[], pal: Palette): Prim[] {
  const shape = SHAPES[toothType(fdi)];
  const has = (s: ToothStatusId) => statuses.includes(s);
  const out: Prim[] = [];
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
    const c = pal.status.implant;
    out.push({ t: 'rect', x: 16.5, y: 6, w: 7, h: 25, rx: 1.5, fill: c });
    for (const y of [10, 15, 20, 25]) out.push({ t: 'path', d: `M16.5 ${y} L23.5 ${y + 2.4}`, stroke: pal.paper, sw: 1.3 });
  }
  if (has('rct')) for (const d of shape.canals) out.push({ t: 'path', d, stroke: pal.status.rct, sw: 3.2 });
  if (has('restoration')) out.push({ t: 'rect', x: 12.5, y: 39, w: 15, h: 12, rx: 2.5, fill: pal.status.restoration });
  if (has('crown') || has('abutment') || pontic) {
    const c = pal.status[has('crown') ? 'crown' : has('abutment') ? 'abutment' : 'pontic'];
    out.push({ t: 'path', d: shape.crown, fill: c, op: 0.28 });
    out.push({ t: 'path', d: shape.crown, stroke: c, sw: 3 });
  }
  if (pontic) for (const d of ['M9 57 L29 37', 'M9 49 L23 35', 'M17 58 L33 42']) out.push({ t: 'path', d, stroke: pal.status.pontic, sw: 1.6, op: 0.9 });
  if (has('abutment') || pontic) {
    const c = pal.status[has('abutment') ? 'abutment' : 'pontic'];
    out.push({ t: 'rect', x: 0, y: 43, w: 6, h: 5, rx: 1, fill: c }, { t: 'rect', x: 34, y: 43, w: 6, h: 5, rx: 1, fill: c });
  }
  if (has('caries')) out.push({ t: 'circle', cx: 20, cy: 46, r: 6, fill: pal.status.caries, stroke: pal.paper, sw: 1.2 });
  if (has('fractured')) out.push({ t: 'path', d: 'M8 40 L14 47 L20 38 L26 49 L32 41', stroke: pal.status.fractured, sw: 3 });
  if (has('impacted')) out.push({ t: 'rect', x: 0, y: 32, w: 40, h: 4, rx: 1.5, fill: pal.status.impacted });
  if (has('mobile')) for (const d of ['M6 38 Q1.5 46 6 54', 'M34 38 Q38.5 46 34 54']) out.push({ t: 'path', d, stroke: pal.status.mobile, sw: 3 });
  if (has('other')) {
    out.push({ t: 'circle', cx: 20, cy: 46, r: 7.5, stroke: pal.status.other, sw: 2.5 });
    out.push({ t: 'circle', cx: 20, cy: 46, r: 2, fill: pal.status.other });
  }
  if (has('extraction')) out.push({ t: 'path', d: 'M5 8 L35 60 M35 8 L5 60', stroke: pal.status.extraction, sw: 4 });
  return out;
}

/** Plain-text SVG of a list of prims (used by the exported picture). Numbers are fixed, colours come from the palette. */
export function primsToSvg(prims: readonly Prim[]): string {
  return prims
    .map((p) => {
      const paint = `fill="${p.fill ?? 'none'}"${p.stroke ? ` stroke="${p.stroke}" stroke-width="${p.sw ?? 1}" stroke-linecap="round" stroke-linejoin="round"` : ''}${p.op !== undefined ? ` opacity="${p.op}"` : ''}`;
      if (p.t === 'path') return `<path d="${p.d}" ${paint}${p.dash ? ` stroke-dasharray="${p.dash}"` : ''}/>`;
      if (p.t === 'circle') return `<circle cx="${p.cx}" cy="${p.cy}" r="${p.r}" ${paint}/>`;
      return `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}"${p.rx ? ` rx="${p.rx}"` : ''} ${paint}/>`;
    })
    .join('');
}

/** A swatch for the legend: a plain incisor-sized crown showing only this status' mark. */
export function legendPrims(status: ToothStatusId, pal: Palette): Prim[] {
  return toothPrims('11', [status], pal);
}
