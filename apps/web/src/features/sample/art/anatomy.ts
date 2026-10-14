/**
 * Tooth anatomy by FDI number: classes, real crown sizes in millimetres, crown outlines (buccal view), and a model of the dental arch
 * that places every tooth in space (position along the arch and the way it faces). The frontal, lateral and occlusal drawings all read
 * this one model, so a tooth is always in the same place and has the same shape in every picture.
 */
import { clamp, smooth, type Pt } from './common';
import type { Dentition } from './types';

export type ToothClass = 'I1' | 'I2' | 'C' | 'P1' | 'P2' | 'M1' | 'M2' | 'M3' | 'pI1' | 'pI2' | 'pC' | 'pM1' | 'pM2';

export interface Fdi {
  fdi: string;
  quad: number;
  num: number;
  primary: boolean;
  upper: boolean;
  /** Patient's right side (drawn on the viewer's left in the frontal view). */
  right: boolean;
  cls: ToothClass;
}

export function parseFdi(fdi: string): Fdi | null {
  if (!/^[1-8][1-8]$/.test(fdi)) return null;
  const quad = Number(fdi[0]);
  const num = Number(fdi[1]);
  const primary = quad >= 5;
  if (primary && num > 5) return null;
  const q = primary ? quad - 4 : quad;
  const upper = q === 1 || q === 2;
  const right = q === 1 || q === 4;
  const perm: ToothClass[] = ['I1', 'I2', 'C', 'P1', 'P2', 'M1', 'M2', 'M3'];
  const prim: ToothClass[] = ['pI1', 'pI2', 'pC', 'pM1', 'pM2'];
  const cls = (primary ? prim : perm)[num - 1];
  return cls ? { fdi, quad, num, primary, upper, right, cls } : null;
}

export interface Dim {
  /** Mesio-distal crown width, mm. */
  w: number;
  /** Crown height, mm. */
  h: number;
  /** Root length, mm. */
  root: number;
  /** Number of roots. */
  roots: number;
}

const UP: Record<ToothClass, Dim> = {
  I1: { w: 8.5, h: 10.5, root: 13, roots: 1 },
  I2: { w: 6.5, h: 9, root: 13, roots: 1 },
  C: { w: 7.5, h: 10, root: 17, roots: 1 },
  P1: { w: 7, h: 8.5, root: 14, roots: 2 },
  P2: { w: 6.5, h: 8, root: 14, roots: 1 },
  M1: { w: 10, h: 7.5, root: 12, roots: 3 },
  M2: { w: 9, h: 7, root: 11, roots: 3 },
  M3: { w: 8.5, h: 6.5, root: 10, roots: 3 },
  pI1: { w: 6.5, h: 6, root: 10, roots: 1 },
  pI2: { w: 5.2, h: 5.6, root: 10, roots: 1 },
  pC: { w: 7, h: 6.5, root: 12, roots: 1 },
  pM1: { w: 7, h: 5.2, root: 9, roots: 3 },
  pM2: { w: 8.5, h: 5.5, root: 9, roots: 3 },
};
const LO: Record<ToothClass, Dim> = {
  I1: { w: 5.4, h: 9, root: 12, roots: 1 },
  I2: { w: 5.9, h: 9.5, root: 13, roots: 1 },
  C: { w: 7, h: 11, root: 16, roots: 1 },
  P1: { w: 7, h: 8.5, root: 14, roots: 1 },
  P2: { w: 7, h: 8, root: 14.5, roots: 1 },
  M1: { w: 11, h: 7.5, root: 14, roots: 2 },
  M2: { w: 10.5, h: 7, root: 13, roots: 2 },
  M3: { w: 10, h: 6.5, root: 11, roots: 2 },
  pI1: { w: 4.2, h: 5, root: 9, roots: 1 },
  pI2: { w: 4.1, h: 5.2, root: 9, roots: 1 },
  pC: { w: 5, h: 6, root: 11, roots: 1 },
  pM1: { w: 7.5, h: 6, root: 9, roots: 2 },
  pM2: { w: 9.5, h: 5.5, root: 9, roots: 2 },
};
export const dimOf = (f: Fdi): Dim => (f.upper ? UP : LO)[f.cls];

export const isAnterior = (c: ToothClass): boolean => c === 'I1' || c === 'I2' || c === 'C' || c === 'pI1' || c === 'pI2' || c === 'pC';
export const isIncisor = (c: ToothClass): boolean => c === 'I1' || c === 'I2' || c === 'pI1' || c === 'pI2';
export const isMolar = (c: ToothClass): boolean => c === 'M1' || c === 'M2' || c === 'M3' || c === 'pM1' || c === 'pM2';
export const isPremolar = (c: ToothClass): boolean => c === 'P1' || c === 'P2';

// ---------------------------------------------------------------- which teeth a mouth has

/** All FDI numbers of one quadrant in a dentition, from the midline backwards. */
export function quadTeeth(quad: number, dentition: Dentition, withThird: boolean): string[] {
  const out: string[] = [];
  const addPerm = (q: number, upTo: number) => {
    for (let i = 1; i <= upTo; i++) out.push(`${q}${i}`);
  };
  const addPrim = (q: number) => {
    for (let i = 1; i <= 5; i++) out.push(`${q + 4}${i}`);
  };
  if (dentition === 'primary') addPrim(quad);
  else if (dentition === 'permanent') addPerm(quad, withThird ? 8 : 7);
  else {
    // Mixed (about 6-12): permanent incisors and first molar, primary canine and molars.
    out.push(`${quad}1`, `${quad}2`, `${quad + 4}3`, `${quad + 4}4`, `${quad + 4}5`, `${quad}6`);
  }
  return out;
}

/** Order around the arch: patient's right-back to left-back for the upper arch (viewer's left to right). */
export function archOrder(upper: boolean, dentition: Dentition, hasThird: (fdi: string) => boolean): string[] {
  const qr = upper ? 1 : 4;
  const ql = upper ? 2 : 3;
  const third = (q: number) => hasThird(`${q}8`);
  const r = quadTeeth(qr, dentition, third(qr)).reverse();
  const l = quadTeeth(ql, dentition, third(ql));
  return [...r, ...l];
}

// ---------------------------------------------------------------- crown outlines (buccal view)

/** Unit crown outline: x from -0.5 to 0.5, y from the cervical end (0, slightly negative: under the gum) to the incisal edge (1). */
function incisorPts(cls: ToothClass, upper: boolean): Pt[] {
  // Lower incisors are narrow and almost rectangular; the upper lateral has a rounder distal corner.
  const lateral = cls === 'I2' || cls === 'pI2';
  const lowerNarrow = !upper;
  const cw = lowerNarrow ? 0.3 : 0.3;
  const mY = lateral ? 0.8 : 0.84;
  const dY = lateral ? 0.62 : 0.68;
  const sideM = lowerNarrow ? 0.5 : 0.5;
  return [
    [-cw, -0.1],
    [-cw - 0.01, 0],
    [-0.38, 0.14],
    [-0.46, 0.38],
    [-sideM, mY - 0.18],
    [-sideM + 0.005, mY],
    [-0.485, 0.955],
    [-0.4, 0.995],
    [-0.28, 1],
    [-0.1, 1.002],
    [0.1, 1.002],
    [0.26, 1],
    [lateral ? 0.37 : 0.39, 0.99],
    [lateral ? 0.46 : 0.465, 0.94],
    [0.495, dY + 0.25],
    [0.5, dY],
    [0.47, dY - 0.2],
    [0.4, 0.2],
    [0.32, 0.06],
    [cw, 0],
    [cw - 0.02, -0.1],
    [0, -0.13],
  ];
}

function canineOutline(upper: boolean): Pt[] {
  const tipX = upper ? 0.04 : 0.02;
  return [
    [-0.25, -0.1],
    [-0.3, 0],
    [-0.39, 0.2],
    [-0.47, 0.4],
    [-0.5, 0.52],
    [-0.45, 0.68],
    [-0.33, 0.84],
    [-0.18, 0.95],
    [tipX - 0.05, 0.992],
    [tipX + 0.04, 0.994],
    [0.2, 0.92],
    [0.34, 0.8],
    [0.46, 0.66],
    [0.5, 0.54],
    [0.46, 0.38],
    [0.38, 0.2],
    [0.3, 0.02],
    [0.25, -0.1],
    [0, -0.13],
  ];
}

function premolarPts(upper: boolean, cls: ToothClass): Pt[] {
  const pointed = cls === 'P1' && upper ? 0.02 : 0;
  return [
    [-0.28, -0.1],
    [-0.33, 0],
    [-0.42, 0.2],
    [-0.49, 0.44],
    [-0.5, 0.58],
    [-0.44, 0.73],
    [-0.32, 0.87],
    [-0.17, 0.94],
    [-0.06, 0.99],
    [0, 1 + pointed],
    [0.06, 0.99],
    [0.18, 0.94],
    [0.32, 0.87],
    [0.44, 0.73],
    [0.5, 0.58],
    [0.48, 0.42],
    [0.42, 0.2],
    [0.33, 0],
    [0.28, -0.1],
    [0, -0.13],
  ];
}

/** n buccal cusps, grooves between them. */
function molarPts(n: number, cls: ToothClass): Pt[] {
  const side = cls === 'M3' || cls === 'pM1' ? 0.46 : 0.5;
  const pts: Pt[] = [
    [-0.38, -0.1],
    [-0.4, 0],
    [-0.46, 0.22],
    [-side, 0.46],
    [-side, 0.7],
  ];
  const cuspW = 1 / n;
  for (let i = 0; i < n; i++) {
    const cx = -0.5 + cuspW * (i + 0.5);
    const tip = i % 2 === 0 ? 1 : 0.955;
    if (i === 0) pts.push([cx - cuspW * 0.46, 0.84]);
    pts.push([cx - cuspW * 0.34, 0.9 * tip]);
    pts.push([cx - cuspW * 0.14, 0.975 * tip]);
    pts.push([cx, tip]);
    pts.push([cx + cuspW * 0.14, 0.975 * tip]);
    pts.push([cx + cuspW * 0.34, 0.9 * tip]);
    if (i < n - 1) pts.push([cx + cuspW * 0.5, 0.76]);
  }
  pts.push([0.485, 0.84]);
  pts.push([side, 0.7]);
  pts.push([side, 0.46]);
  pts.push([0.46, 0.22]);
  pts.push([0.4, 0]);
  pts.push([0.38, -0.1]);
  pts.push([0, -0.13]);
  return pts;
}

export interface CrownOpts {
  /** 0..1 incisal/occlusal wear. */
  wear?: number;
  /** Chip (fracture) on the viewer's left (-1) or right (+1) incisal corner. */
  chip?: -1 | 1;
}

/** Normalised crown points for a class, for the buccal/labial view (cervical at y=0 on top, incisal at y=1). */
export function crownUnit(cls: ToothClass, upper: boolean, o: CrownOpts = {}): Pt[] {
  let pts: Pt[];
  switch (cls) {
    case 'I1':
    case 'I2':
    case 'pI1':
    case 'pI2':
      pts = incisorPts(cls, upper);
      break;
    case 'C':
    case 'pC':
      pts = canineOutline(upper);
      break;
    case 'P1':
    case 'P2':
      pts = premolarPts(upper, cls);
      break;
    case 'M1':
      pts = molarPts(upper ? 2 : 3, cls);
      break;
    case 'M2':
    case 'M3':
      pts = molarPts(2, cls);
      break;
    case 'pM1':
      pts = molarPts(2, cls);
      break;
    case 'pM2':
      pts = molarPts(upper ? 2 : 3, cls);
      break;
  }
  // Primary teeth are rounder at the neck (a bulge): widen the cervical third a little.
  if (cls.startsWith('p')) pts = pts.map(([x, y]): Pt => [y < 0.35 ? x * (1 + 0.16 * (1 - y / 0.35)) : x, y]);
  const wear = clamp(o.wear ?? 0, 0, 1);
  if (wear > 0) {
    const cap = 1 - 0.2 * wear;
    pts = pts.map(([x, y]): Pt => [x, y > cap ? cap + (y - cap) * (1 - wear * 0.9) : y]);
  }
  if (o.chip) {
    const s = o.chip;
    pts = pts.map(([x, y]): Pt => {
      if (y < 0.55 || s * x < 0.02) return [x, y];
      const line = 0.93 - ((s * x - 0.02) / 0.48) * 0.26;
      return [x, Math.min(y, line)];
    });
  }
  return pts;
}

export function crownPath(cls: ToothClass, upper: boolean, w: number, h: number, o: CrownOpts = {}): string {
  const pts = crownUnit(cls, upper, o).map(([x, y]): Pt => [x * w, y * h]);
  return smooth(pts, true, 0.4);
}

/** Number of buccal cusps (for the groove line and occlusal detail). */
export function buccalCusps(cls: ToothClass, upper: boolean): number {
  if (cls === 'M1') return upper ? 2 : 3;
  if (cls === 'pM2') return upper ? 2 : 3;
  if (cls === 'M2' || cls === 'M3' || cls === 'pM1') return 2;
  return 1;
}

// ---------------------------------------------------------------- the arch

export interface ArchSlot {
  fdi: string;
  /** Centre of the crown on the arch, mm (x to the viewer's right, y backwards from the incisors). */
  x: number;
  y: number;
  /** Direction of the arch at the tooth: angle of the tangent from the x axis, radians (0 = tooth face looks straight forward). */
  ang: number;
  w: number;
}

interface CurveSample {
  s: number;
  x: number;
  y: number;
}

/** Half arch curve (right of the midline) as a polyline with arc length. Superellipse, a = half width, b = depth. */
function halfCurve(a: number, b: number, exp: number): CurveSample[] {
  const out: CurveSample[] = [];
  const N = 420;
  let s = 0;
  let px = 0;
  let py = 0;
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * (Math.PI / 2);
    const x = a * Math.pow(Math.sin(t), exp);
    const y = b * (1 - Math.pow(Math.cos(t), exp));
    if (i > 0) s += Math.hypot(x - px, y - py);
    out.push({ s, x, y });
    px = x;
    py = y;
  }
  return out;
}

function pointAt(c: CurveSample[], s: number): { x: number; y: number; ang: number } {
  const last = c[c.length - 1];
  const sc = clamp(s, 0, last.s);
  let i = 1;
  while (i < c.length - 1 && c[i].s < sc) i++;
  const p0 = c[i - 1];
  const p1 = c[i];
  const t = p1.s === p0.s ? 0 : (sc - p0.s) / (p1.s - p0.s);
  const x = p0.x + (p1.x - p0.x) * t;
  const y = p0.y + (p1.y - p0.y) * t;
  // Tangent over a short window for a stable direction.
  const q0 = c[Math.max(0, i - 4)];
  const q1 = c[Math.min(c.length - 1, i + 4)];
  return { x, y, ang: Math.atan2(q1.y - q0.y, q1.x - q0.x) };
}

/**
 * Slots of one arch. `order` is the list of FDI numbers from the viewer's left (patient's right back tooth) to the right, as given by
 * `archOrder`. The two halves are mirror images; the chain of crown widths decides the size of the arch. `w` of a slot is the real
 * mesio-distal width.
 */
export function archSlots(upper: boolean, order: readonly string[]): ArchSlot[] {
  const fs = order.map((f) => parseFdi(f)!);
  const half = (side: 'right' | 'left'): ArchSlot[] => {
    const list = fs.filter((f) => (side === 'right' ? f.right : !f.right));
    // from the midline backwards
    const mid = side === 'right' ? list.slice().reverse() : list.slice();
    const widths = mid.map((f) => dimOf(f).w);
    const noThird = mid.reduce((s, f) => s + (f.cls === 'M3' ? 0 : dimOf(f).w), 0);
    // Choose the curve so that its length equals the chain; ratio depth/width fixed per arch.
    const ratio = upper ? 1.36 : 1.5;
    const exp = upper ? 0.82 : 0.9;
    let a = 20;
    let c = halfCurve(a, a * ratio, exp);
    const len = c[c.length - 1].s;
    const k = (noThird / 0.92) / len;
    a *= k;
    c = halfCurve(a, a * ratio, exp);
    const out: ArchSlot[] = [];
    let s = 0;
    for (let i = 0; i < mid.length; i++) {
      const sm = s + widths[i] / 2;
      const p = pointAt(c, sm);
      const sign = side === 'right' ? -1 : 1;
      // left half (viewer) uses negative x; angle mirrored
      out.push({ fdi: mid[i].fdi, x: sign * p.x, y: p.y, ang: sign === 1 ? p.ang : Math.PI - p.ang, w: widths[i] });
      s += widths[i];
    }
    return out;
  };
  const r = half('right');
  const l = half('left');
  const all = [...r, ...l];
  const idx = new Map(order.map((f, i) => [f, i] as const));
  return all.filter((s) => idx.has(s.fdi)).sort((p, q) => idx.get(p.fdi)! - idx.get(q.fdi)!);
}
