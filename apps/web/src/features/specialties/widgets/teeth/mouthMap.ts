/**
 * The mouth map of the patient page: both arches drawn as real arches, as ONE inline SVG built as plain text (no DOM, no script), small enough
 * (320 units wide) to fit a 360 px phone without sideways scrolling. It replaced the two straight rows of the first strip chart.
 *
 * Each arch is half a superellipse, sampled once and walked by ARC LENGTH, so every slot is equally long. Slot i from the left is
 * `ARCH_ORDER[...][arch][i]`: the patient's right is on the viewer's left whatever the page language, and nothing mirrors.
 *
 * ONE drawing, THREE views. Every listed tooth is a real link and carries three sets of classes:
 *   `a1`                      marked in "At the start"      (`start` is true)
 *   `b-done | b-now | b-plan` its state today
 *   `c1`                      marked in "The plan"          (`end` is true)
 * TODAY is drawn by the base rules, so if the view switch ever fails the patient still sees today's state; the other two views are overrides
 * (`mouthViewCss`) that the page switches on with a selector prefix of its own. No script, no `:has()`.
 * The state is never colour alone: start = amber + a diamond, done = green + a tick, now = blue + a dot (and a short soft halo), planned = a dashed
 * outline, plan = soft green + a solid outline + an outlined tick.
 *
 * A tooth's touch area is a WEDGE: a rectangle in (arc length, offset) space, mapped onto the curve. Neighbouring wedges cannot overlap while the
 * offsets stay below the smallest radius of curvature. A listed tooth next to an unlisted one grows its wedge into the free side.
 *
 * A GROUP of teeth (all the teeth, one arch, one quarter) is drawn ONCE, not tooth by tooth: a soft BAND that follows the arch behind its teeth (the teeth keep
 * their plain look and sit on top of it), one link over the whole band, and one badge in the hollow of the arch that says the state (tick, dot, diamond, or
 * nothing but the dashed outline of a planned one). Its classes are the same `b-…`, `a1`, `c1` as a tooth's, so the three views switch it the same way.
 * Teeth that have something of their own are `listed` as before and are drawn after the band, so a tap on them reaches them first.
 */
import { esc } from '@/lib/text';
import { ARCH_ORDER, isPrimary, isUpper, quadrantOf, toothGlyph, toothType, type Dentition, type NumberingSystem, type Quadrant } from './numbering';

export interface MouthMapTooth {
  /** Its state today. */
  today: 'done' | 'now' | 'planned';
  /** Marked in the "At the start" view (the tooth needed care at the start). */
  start: boolean;
  /** Marked in the "The plan" view (the tooth is part of the finished plan). */
  end: boolean;
  /** The whole accessible name ("Tooth 16, upper right first molar: done"). */
  aria: string;
}

/** A group of teeth drawn as one band. Not a tooth: its teeth are drawn plain unless they are also `listed`. */
export interface MouthMapGroup {
  /** The group's id on the page (`upper`, `UR`, …): the link goes to `#<prefix>g-<id>`. */
  id: string;
  /** The teeth of the group (FDI numbers) in the dentition that is drawn. */
  teeth: readonly string[];
  /** Its state today, and whether it is marked in the "At the start" and the "The plan" views. */
  today: 'done' | 'now' | 'planned';
  start: boolean;
  end: boolean;
  /** The whole accessible name of the group ("Your upper teeth, Night guard: still to do"). */
  aria: string;
}

export interface MouthMapOptions {
  system: NumberingSystem;
  dentition: Dentition;
  /** The listed teeth by FDI number. Any other tooth is drawn plain and hidden from screen readers. */
  listed: ReadonlyMap<string, MouthMapTooth>;
  /** The groups of teeth, drawn as bands behind the teeth, the biggest first (a later band lies over an earlier one). */
  groups?: readonly MouthMapGroup[];
  /** The accessible name of the whole map ("Your teeth"). */
  label: string;
  /** The page's own words for the patient's right and left ("Your right" / "Your left"), printed in the two top corners. */
  right: string;
  left: string;
  /** Put before the `t` of every tooth link (`#<prefix>t16`): a page that holds the map twice (one per language) gives each copy its own sheets. Default: none. */
  idPrefix?: string;
}

export interface MouthMapPlace {
  /** The centre of the tooth. */
  x: number;
  y: number;
  /** The rotation of the tooth, in degrees, so that its long side follows the arch. */
  angle: number;
  /** The slot of the tooth on the arch, in arc length from the left end of the arch. */
  s0: number;
  s1: number;
  /** 0 = the outer ring (the permanent teeth, or the primary teeth of a child), 1 = the inner ring of the primary teeth in a mixed dentition. */
  ring: 0 | 1;
  arch: 'upper' | 'lower';
}

export interface MouthMapLayout {
  w: number;
  h: number;
  teeth: Record<string, MouthMapPlace>;
}

export interface MouthHitArea {
  /** The corners of the touch area, in SVG units (it follows the curve, so it is a bent polygon). */
  points: [number, number][];
  /** Its length along the arch and its depth across it, in SVG units. */
  along: number;
  radial: number;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// The curves
// ---------------------------------------------------------------------------------------------------------------------------------------------------

/** The width of the map. The page shows it at most 420 px wide, and on a 360 px phone about 314 px wide. */
const W = 320;
/** Between the ends of the two arches (the molars of the upper arch and the molars of the lower one). */
const ARCH_GAP = 20;
/** Room above the front teeth of the upper arch (and below the lower): their numbers and touch areas live there. */
const MARGIN = 34;
/** How far the number of a tooth sits outside the arch, and how far the inner ring of primary teeth sits inside it. */
export const NUMBER_OFF = 23;
export const INNER_OFF = -30;
/** The touch area: how far it reaches outward and inward of the curve of the tooth centres. */
const HIT = { permanent: { out: 30, in: 18 }, primary: { out: 24, in: 22 }, inner: { from: -66, to: -20 } } as const;
/** A listed tooth next to a free side grows its touch area to about this length along the arch; at the open end of an arch it grows at most `END_GROW`. */
const HIT_ALONG = 46;
const END_GROW = 9.5;
/** Primary teeth are drawn smaller than permanent ones. */
export const PRIMARY_SCALE = 0.85;

interface CurveSpec {
  a: number;
  b: number;
  n: number;
  slots: number;
}
const CURVES: Record<'permanent' | 'primary', CurveSpec> = {
  permanent: { a: 124, b: 178, n: 2.4, slots: 16 },
  primary: { a: 112, b: 150, n: 2.4, slots: 10 },
};

/** Half a superellipse, a U with its ends at the top (y = 0) and its front at the bottom (y = b), sampled once and walked by arc length. */
class Curve {
  readonly length: number;
  private readonly xs: number[] = [];
  private readonly ys: number[] = [];
  private readonly ss: number[] = [0];
  constructor(spec: CurveSpec, samples = 1600) {
    const e = 2 / spec.n;
    for (let i = 0; i <= samples; i++) {
      const t = (Math.PI * i) / samples;
      const c = Math.cos(t);
      this.xs.push(-spec.a * Math.sign(c) * Math.abs(c) ** e);
      this.ys.push(spec.b * Math.abs(Math.sin(t)) ** e);
    }
    for (let i = 1; i <= samples; i++) this.ss.push(this.ss[i - 1]! + Math.hypot(this.xs[i]! - this.xs[i - 1]!, this.ys[i]! - this.ys[i - 1]!));
    this.length = this.ss[samples]!;
  }
  private pos(s: number): [number, number] {
    const last = this.ss.length - 1;
    let lo = 0;
    let hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.ss[mid]! <= s) lo = mid;
      else hi = mid;
    }
    const span = this.ss[hi]! - this.ss[lo]! || 1;
    const k = (s - this.ss[lo]!) / span;
    return [this.xs[lo]! + (this.xs[hi]! - this.xs[lo]!) * k, this.ys[lo]! + (this.ys[hi]! - this.ys[lo]!) * k];
  }
  /** The point at arc length `s` and the unit tangent (left to right). Beyond the ends the curve goes on straight. */
  at(s: number): { x: number; y: number; tx: number; ty: number } {
    const c = Math.min(this.length, Math.max(0, s));
    const [x0, y0] = this.pos(Math.max(0, c - 0.75));
    const [x1, y1] = this.pos(Math.min(this.length, c + 0.75));
    const d = Math.hypot(x1 - x0, y1 - y0) || 1;
    const tx = (x1 - x0) / d;
    const ty = (y1 - y0) / d;
    const [x, y] = this.pos(c);
    return { x: x + (s - c) * tx, y: y + (s - c) * ty, tx, ty };
  }
}

const curves: Record<'permanent' | 'primary', Curve> = { permanent: new Curve(CURVES.permanent), primary: new Curve(CURVES.primary) };

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// The teeth of a dentition
// ---------------------------------------------------------------------------------------------------------------------------------------------------

export interface Slot {
  fdi: string;
  arch: 'upper' | 'lower';
  ring: 0 | 1;
  /** The curve this ring is measured on, the offset of the tooth centres from it, and the offsets the touch area covers. */
  curve: Curve;
  b: number;
  off: number;
  o0: number;
  o1: number;
  s0: number;
  s1: number;
  /** The teeth of this ring of this arch, left to right, and the place of this one in that row. */
  row: readonly string[];
  idx: number;
}

interface Plan {
  w: number;
  h: number;
  slots: Map<string, Slot>;
  /** The rings to draw, in drawing order. */
  rings: { arch: 'upper' | 'lower'; ring: 0 | 1; row: readonly string[] }[];
  /** The smallest radius of curvature of the curves in use, and the deepest offset a touch area reaches inward of them. */
  minRadius: number;
  maxInward: number;
}

const round1 = (v: number): number => Math.round(v * 10) / 10;
const round2 = (v: number): number => Math.round(v * 100) / 100;

/** The smallest radius of curvature of a curve, from three points 20 samples apart. */
function minRadiusOf(spec: CurveSpec): number {
  const c = new Curve(spec, 800);
  let min = Infinity;
  for (let s = 12; s < c.length - 12; s += 3) {
    const p0 = c.at(s - 10);
    const p1 = c.at(s);
    const p2 = c.at(s + 10);
    const area2 = Math.abs((p1.x - p0.x) * (p2.y - p0.y) - (p2.x - p0.x) * (p1.y - p0.y));
    const r = (Math.hypot(p1.x - p0.x, p1.y - p0.y) * Math.hypot(p2.x - p1.x, p2.y - p1.y) * Math.hypot(p2.x - p0.x, p2.y - p0.y)) / (2 * area2 || 1e-9);
    if (r < min) min = r;
  }
  return min;
}

const plans = new Map<Dentition, Plan>();
function planOf(d: Dentition): Plan {
  const cached = plans.get(d);
  if (cached) return cached;
  const kind = d === 'primary' ? 'primary' : 'permanent';
  const spec = CURVES[kind];
  const curve = curves[kind];
  const slotLen = curve.length / spec.slots;
  const slots = new Map<string, Slot>();
  const rings: Plan['rings'] = [];
  for (const arch of ['upper', 'lower'] as const) {
    const row = ARCH_ORDER[kind][arch];
    const reach = HIT[kind];
    row.forEach((fdi, idx) => slots.set(fdi, { fdi, arch, ring: 0, curve, b: spec.b, off: 0, o0: -reach.in, o1: reach.out, s0: idx * slotLen, s1: (idx + 1) * slotLen, row, idx }));
    rings.push({ arch, ring: 0, row });
    if (d === 'mixed') {
      // The primary teeth sit on an inner ring, each under its successor: primary position p lies under permanent slot (8 - p) on the left, (7 + p) on the right.
      const prim = ARCH_ORDER.primary[arch];
      prim.forEach((fdi, idx) => {
        const slot = idx + 3;
        slots.set(fdi, { fdi, arch, ring: 1, curve, b: spec.b, off: INNER_OFF, o0: HIT.inner.from, o1: HIT.inner.to, s0: slot * slotLen, s1: (slot + 1) * slotLen, row: prim, idx });
      });
      rings.push({ arch, ring: 1, row: prim });
    }
  }
  const reach = HIT[kind];
  const plan: Plan = {
    w: W,
    h: 2 * MARGIN + 2 * spec.b + ARCH_GAP,
    slots,
    rings,
    minRadius: minRadiusOf(spec),
    maxInward: d === 'mixed' ? -HIT.inner.from : reach.in,
  };
  plans.set(d, plan);
  return plan;
}

/** Where the point (arc length `s`, offset `o`) of a slot lies on the page: the offset is measured outward of the curve. */
export function place(sl: Slot, s: number, o: number): { x: number; y: number; angle: number } {
  const p = sl.curve.at(s);
  // Outward is a quarter turn from the tangent; the upper arch is the lower one mirrored top to bottom.
  const nx = -p.ty;
  const ny = p.tx;
  const px = p.x + o * nx;
  const py = p.y + o * ny;
  if (sl.arch === 'lower') return { x: W / 2 + px, y: MARGIN + sl.b + ARCH_GAP + py, angle: (Math.atan2(p.ty, p.tx) * 180) / Math.PI };
  return { x: W / 2 + px, y: MARGIN + sl.b - py, angle: (Math.atan2(-p.ty, p.tx) * 180) / Math.PI };
}

export const slotOf = (d: Dentition, fdi: string): Slot => {
  const sl = planOf(d).slots.get(fdi);
  if (!sl) throw new Error(`Tooth ${fdi} is not on a ${d} chart`);
  return sl;
};

const layouts = new Map<Dentition, MouthMapLayout>();
/** The place of every tooth of a dentition, in SVG units. */
export function mouthLayout(d: Dentition): MouthMapLayout {
  const cached = layouts.get(d);
  if (cached) return cached;
  const plan = planOf(d);
  const teeth: MouthMapLayout['teeth'] = {};
  for (const sl of plan.slots.values()) {
    const p = place(sl, (sl.s0 + sl.s1) / 2, sl.off);
    teeth[sl.fdi] = { x: round1(p.x), y: round1(p.y), angle: round1(p.angle), s0: round2(sl.s0), s1: round2(sl.s1), ring: sl.ring, arch: sl.arch };
  }
  const out = { w: plan.w, h: plan.h, teeth };
  layouts.set(d, out);
  return out;
}

/** The smallest radius of curvature of the arch, and the deepest a touch area reaches inward of it (it must stay below, or neighbouring areas fold over each other). */
export function mouthGeometry(d: Dentition): { minRadius: number; maxInward: number } {
  const p = planOf(d);
  return { minRadius: p.minRadius, maxInward: p.maxInward };
}

/**
 * The touch area of a tooth. A tooth that is listed and whose neighbour on a side is not listed (or is the open end of the arch) grows into that
 * free side, up to about 46 units along the arch, so a lone treated tooth is an easy target; two listed neighbours keep their own slot.
 */
export function hitArea(d: Dentition, fdi: string, listed: ReadonlySet<string>): MouthHitArea {
  const sl = slotOf(d, fdi);
  const slot = sl.s1 - sl.s0;
  let grow = [0, 0];
  if (listed.has(fdi)) {
    const n = sl.row.length;
    // A side is free when no listed tooth stands there. Two neighbours never grow into each other: each takes at most 15.1, the free slot between them is 30.9.
    const free = [sl.idx === 0 || !listed.has(sl.row[sl.idx - 1]!), sl.idx === n - 1 || !listed.has(sl.row[sl.idx + 1]!)];
    const count = free.filter(Boolean).length;
    const each = count ? Math.max(0, HIT_ALONG - slot) / count : 0;
    // The two ends of the outer ring are the open ends of the arch: they may only grow into the little gap between the two arches.
    const end = (last: boolean) => (sl.ring === 0 && sl.idx === (last ? n - 1 : 0) ? Math.min(each, END_GROW) : each);
    grow = [free[0] ? end(false) : 0, free[1] ? end(true) : 0];
  }
  const a = sl.s0 - grow[0]!;
  const b = sl.s1 + grow[1]!;
  const steps = 2;
  const points: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const p = place(sl, a + ((b - a) * i) / steps, sl.o1);
    points.push([round1(p.x), round1(p.y)]);
  }
  for (let i = steps; i >= 0; i--) {
    const p = place(sl, a + ((b - a) * i) / steps, sl.o0);
    points.push([round1(p.x), round1(p.y)]);
  }
  return { points, along: round1(b - a), radial: sl.o1 - sl.o0 };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Groups: one band behind the teeth of an arch
// ---------------------------------------------------------------------------------------------------------------------------------------------------

/**
 * How far a group's band reaches across the arch, measured from the curve of the tooth centres (outward positive). The outer ring's band covers the crowns
 * (at most 15 either side) with a few units to spare; its touch area also covers the numbers outside the arch. The inner ring of a mixed dentition has a band of its
 * own, clear of the outer one. The badge sits in the hollow of the arch, further in than the crowns of the inner ring reach.
 */
export const GROUP_REACH = {
  band: { in: -20, out: 20 },
  hit: { in: -22, out: 31 },
  innerBand: { in: -47, out: -19 },
  innerHit: { in: -49, out: -17 },
  badgeIn: -62,
  badgeR: 9,
} as const;

export type MouthPoly = [number, number][];

/** One stretch of a group on one ring of one arch. */
export interface GroupRun {
  arch: 'upper' | 'lower';
  ring: 0 | 1;
  /** The soft band behind the teeth, and the touch area (it also covers the numbers), as bent polygons in SVG units. */
  band: MouthPoly;
  hit: MouthPoly;
  /** Where the badge of the group sits (only on the outer ring: a group has one badge per arch). */
  badge: { x: number; y: number } | null;
}

const BAND_STEP = 10;

/** The polygon that follows a stretch of arch (arc length `a` to `b` of the slot's curve) between two offsets. */
function bandPoly(sl: Slot, a: number, b: number, from: number, to: number): MouthPoly {
  const n = Math.max(2, Math.ceil((b - a) / BAND_STEP));
  const pts: MouthPoly = [];
  for (let i = 0; i <= n; i++) {
    const p = place(sl, a + ((b - a) * i) / n, to);
    pts.push([round1(p.x), round1(p.y)]);
  }
  for (let i = n; i >= 0; i--) {
    const p = place(sl, a + ((b - a) * i) / n, from);
    pts.push([round1(p.x), round1(p.y)]);
  }
  return pts;
}

/** The bands of a group of teeth: one run per stretch of neighbouring teeth on each ring of each arch (a whole arch is one run, a quarter is one run, the whole mouth is two or four). */
export function groupRuns(d: Dentition, teeth: readonly string[]): GroupRun[] {
  const slots = teeth.map((f) => slotOf(d, f));
  const out: GroupRun[] = [];
  for (const arch of ['upper', 'lower'] as const) {
    for (const ring of [0, 1] as const) {
      const mine = slots.filter((sl) => sl.arch === arch && sl.ring === ring).sort((x, y) => x.idx - y.idx);
      let run: Slot[] = [];
      const flush = () => {
        if (!run.length) return;
        const first = run[0]!;
        const s0 = first.s0;
        const s1 = run[run.length - 1]!.s1;
        const band = ring === 0 ? GROUP_REACH.band : GROUP_REACH.innerBand;
        const hit = ring === 0 ? GROUP_REACH.hit : GROUP_REACH.innerHit;
        const mid = place(first, (s0 + s1) / 2, GROUP_REACH.badgeIn);
        out.push({ arch, ring, band: bandPoly(first, s0, s1, band.in, band.out), hit: bandPoly(first, s0, s1, hit.in, hit.out), badge: ring === 0 ? { x: round1(mid.x), y: round1(mid.y) } : null });
        run = [];
      };
      for (const sl of mine) {
        if (run.length && sl.idx !== run[run.length - 1]!.idx + 1) flush();
        run.push(sl);
      }
      flush();
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// The editor's chart: the same arches, every tooth tappable
// ---------------------------------------------------------------------------------------------------------------------------------------------------

/**
 * How far an editor touch area reaches across the arch, measured from the curve of the tooth centres: OUT to past the number of the tooth
 * (the number sits at `NUMBER_OFF`), IN towards the middle of the mouth. The inward reach of the outer ring ends just inside the crown of
 * the biggest tooth (15), so it never reaches the inner ring of a mixed dentition, which owns everything from `inner.to` inwards.
 */
export const EDITOR_REACH = { out: 33, in: 16, inner: { from: -66, to: -17 } } as const;
const EDITOR_STEPS = 4;

export interface EditorHitArea extends MouthHitArea {
  /** The offsets, measured outward of the curve of the tooth centres, where the area starts (inward, the smaller number) and ends. */
  from: number;
  to: number;
}

/**
 * The touch area of a tooth in the editor, where EVERY tooth can be tapped: along the arch it is the tooth's own slot (no growing into free
 * neighbours), across the arch it runs from inward of the crown to past the number outside the arch. The inner ring of the primary teeth in a
 * mixed dentition gets areas of its own that start where the outer ring's end. Neighbouring areas share an edge and never overlap, as long as
 * the inward reach stays below the smallest radius of curvature (`mouthGeometry`).
 */
export function editorHitArea(d: Dentition, fdi: string): EditorHitArea {
  const sl = slotOf(d, fdi);
  const from = sl.ring === 1 ? EDITOR_REACH.inner.from : -EDITOR_REACH.in;
  const to = sl.ring === 1 ? EDITOR_REACH.inner.to : EDITOR_REACH.out;
  const points: [number, number][] = [];
  for (let i = 0; i <= EDITOR_STEPS; i++) {
    const p = place(sl, sl.s0 + ((sl.s1 - sl.s0) * i) / EDITOR_STEPS, to);
    points.push([round1(p.x), round1(p.y)]);
  }
  for (let i = EDITOR_STEPS; i >= 0; i--) {
    const p = place(sl, sl.s0 + ((sl.s1 - sl.s0) * i) / EDITOR_STEPS, from);
    points.push([round1(p.x), round1(p.y)]);
  }
  return { points, along: round1(sl.s1 - sl.s0), radial: to - from, from, to };
}

/** The deepest an editor touch area reaches inward of the curve (compare with `mouthGeometry(d).minRadius`). */
export const editorMaxInward = (d: Dentition): number => (d === 'mixed' ? -EDITOR_REACH.inner.from : EDITOR_REACH.in);

/** Where the number of a tooth is centred: outside the arch (inside it for the inner ring of a mixed dentition), in SVG units. */
export function mouthNumberAt(d: Dentition, fdi: string): { x: number; y: number } {
  const sl = slotOf(d, fdi);
  const p = place(sl, (sl.s0 + sl.s1) / 2, sl.ring === 0 ? NUMBER_OFF : sl.off - NUMBER_OFF);
  return { x: round1(p.x), y: round1(p.y) };
}

/** The rows of the chart from top to bottom, each in viewer order: the upper arch (its inner ring below it), then the lower arch (inner ring first). */
export function mouthRows(d: Dentition): string[][] {
  const row = (kind: 'permanent' | 'primary', arch: 'upper' | 'lower') => [...ARCH_ORDER[kind][arch]];
  if (d === 'permanent') return [row('permanent', 'upper'), row('permanent', 'lower')];
  if (d === 'primary') return [row('primary', 'upper'), row('primary', 'lower')];
  return [row('permanent', 'upper'), row('primary', 'upper'), row('primary', 'lower'), row('permanent', 'lower')];
}

/** The two guide lines that divide the mouth into its four quadrants: a vertical one down the midline, a horizontal one between the arches. */
export function mouthGuides(d: Dentition): { x: number; y: number; top: number; bottom: number; left: number; right: number } {
  const plan = planOf(d);
  const b = d === 'primary' ? CURVES.primary.b : CURVES.permanent.b;
  return { x: plan.w / 2, y: MARGIN + b + ARCH_GAP / 2, top: MARGIN - 12, bottom: plan.h - MARGIN + 12, left: 6, right: plan.w - 6 };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// The teeth, seen from above
// ---------------------------------------------------------------------------------------------------------------------------------------------------

/** A number as short as possible in a path: one decimal at most, no trailing zero. */
const num = (v: number): string => String(round1(v));
/** Joins path words with the fewest spaces ("h-5" rather than "h -5"). */
const path = (...parts: (string | number)[]): string =>
  parts
    .map((p) => (typeof p === 'number' ? num(p) : p))
    .join(' ')
    .replace(/ ?([a-zA-Z]) ?/g, '$1')
    .replace(/ -/g, '-');

/** A rounded rectangle centred on the origin. */
function roundRect(w: number, h: number, r: number): string {
  const x = w / 2 - r;
  const y = h / 2 - r;
  return path('M', -x, -h / 2, 'h', 2 * x, 'a', r, r, 0, 0, 1, r, r, 'v', 2 * y, 'a', r, r, 0, 0, 1, -r, r, 'h', -2 * x, 'a', r, r, 0, 0, 1, -r, -r, 'v', -2 * y, 'a', r, r, 0, 0, 1, r, -r, 'z');
}

/** The outline of a tooth seen from above, centred on the origin, its length along the arch on x and its depth across the arch on y. `out` is +1 when the outside of the arch is on +y. */
function outline(fdi: string, out: 1 | -1, fissure: boolean): { d: string; w: number; h: number } {
  const type = toothType(fdi);
  const k = isPrimary(fdi) ? PRIMARY_SCALE : 1;
  if (type === 'molar') {
    const w = 28 * k;
    const h = 30 * k;
    // The fissure, a small cross, is left out of a listed tooth: its marks sit there.
    return { d: `${roundRect(w, h, 8 * k)}${fissure ? path('M', -5 * k, 0, 'h', 10 * k, 'M', 0, -5 * k, 'v', 10 * k) : ''}`, w, h };
  }
  if (type === 'premolar') {
    const rx = 11 * k;
    const ry = 13 * k;
    return { d: path('M', -rx, 0, 'a', rx, ry, 0, 1, 0, 2 * rx, 0, 'a', rx, ry, 0, 1, 0, -2 * rx, 0, 'z'), w: 2 * rx, h: 2 * ry };
  }
  if (type === 'canine') {
    // A rounded kite whose point faces outward.
    const w = 21 * k;
    const h = 22 * k;
    const t = out * (h / 2);
    return { d: path('M', 0, t, 'Q', w / 2, t * 0.3, w / 2, -t * 0.3, 'Q', w / 2, -t, 0, -t, 'Q', -w / 2, -t, -w / 2, -t * 0.3, 'Q', -w / 2, t * 0.3, 0, t, 'z'), w, h };
  }
  // Incisors: the upper central is the widest; the upper laterals and all lower incisors are narrower.
  const wide = isUpper(fdi) && fdi[1] === '1';
  const w = (wide ? 24 : 20) * k;
  const h = (wide ? 14 : 13) * k;
  return { d: roundRect(w, h, h * 0.42), w, h };
}

const outlines = new Map<string, string>();
export const outlineOf = (fdi: string, out: 1 | -1, fissure: boolean): string => {
  const key = `${isUpper(fdi) ? 'u' : 'l'}${isPrimary(fdi) ? 'p' : 't'}${fdi[1]}${out}${fissure ? 'f' : ''}`;
  let d = outlines.get(key);
  if (d === undefined) {
    d = outline(fdi, out, fissure).d;
    outlines.set(key, d);
  }
  return d;
};

/** The size of the crown of a tooth seen from above: `w` along the arch, `h` across it. */
export const toothFootprint = (fdi: string): { w: number; h: number } => {
  const o = outline(fdi, 1, false);
  return { w: o.w, h: o.h };
};

/** The path of the Palmer bracket around a number whose baseline is at `y` and whose middle is at `cx`: the same shapes as the printed chart. */
export function bracketPath(q: Quadrant, cx: number, y: number): string {
  const l = round1(cx - 7.5);
  const r = round1(cx + 7.5);
  const top = round1(y - 11);
  const bot = round1(y + 3);
  return q === 'UR' ? `M${l} ${bot}H${r}V${top}` : q === 'UL' ? `M${r} ${bot}H${l}V${top}` : q === 'LR' ? `M${l} ${top}H${r}V${bot}` : `M${r} ${top}H${l}V${bot}`;
}

/** The Palmer bracket as a path element, drawn with the page's colours. */
const bracket = (q: Quadrant, cx: number, y: number): string => `<path class="br" d="${bracketPath(q, cx, y)}"/>`;

const STATE_CLASS = { done: 'b-done', now: 'b-now', planned: 'b-plan' } as const;

/** The three marks of a listed tooth, on its middle; the CSS of each view shows the one it needs. */
const MARKS = '<path class="m-tick" d="M-4.5 0l3 3 6-6.5"/><circle class="m-dot" r="3"/><path class="m-dia" d="M0-5l4.5 5-4.5 5-4.5-5z"/>';

/** The CSS of the map: the base rules draw TODAY; `mouthViewCss` adds the other two views as overrides. */
export const MOUTH_MAP_CSS = `
.mwrap{direction:ltr}
.mouth{display:block;width:100%;height:auto;max-width:420px;margin-inline:auto}
.mouth .cr{fill:var(--card);stroke:var(--ink2);stroke-width:1.3;stroke-linejoin:round;stroke-linecap:round}
.mouth .u .cr{fill:var(--track);stroke:var(--line)}
.mouth .n{font-size:10px;font-weight:600;fill:var(--ink2);text-anchor:middle}
.mouth a .n{font-size:11.5px;font-weight:700;fill:var(--ink)}
.mouth .br{fill:none;stroke:var(--ink2);stroke-width:1.3;stroke-linecap:round;stroke-linejoin:round}
.mouth .rl{font-size:11px;font-weight:600;fill:var(--ink2);text-anchor:start}
.mouth .rl.re{text-anchor:end}
.mouth .u,.mouth .gbd{pointer-events:none}
.mouth .gband{fill:var(--track);stroke:var(--line);stroke-width:1.3;stroke-linejoin:round}
.mouth .b-done .gband{fill:var(--ok-soft);stroke:var(--ok);stroke-width:2}
.mouth .b-now .gband{fill:var(--now-soft);stroke:var(--accent-fill);stroke-width:2}
.mouth .b-plan .gband{fill:var(--now-soft);stroke:var(--accent);stroke-width:2;stroke-dasharray:4 2.6}
.mouth .m-tick,.mouth .m-dot,.mouth .m-dia{display:none}
.mouth .m-tick{fill:none;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
.mouth .hit{fill:var(--now-soft);opacity:0;stroke:none}
.mouth a{cursor:pointer;outline:none}
.mouth a:hover .hit{opacity:.5}
.mouth a:focus-visible .hit{opacity:.7;stroke:var(--accent);stroke-width:2.5}
.mouth .b-done .cr{fill:var(--ok);stroke:var(--ok);stroke-width:1.8}
.mouth .b-now .cr{fill:var(--accent-fill);stroke:var(--accent);stroke-width:1.8}
.mouth .b-plan .cr{fill:var(--card);stroke:var(--accent);stroke-width:2.2;stroke-dasharray:4 2.6}
.mouth .b-done .m-tick{display:inline;stroke:var(--card)}
.mouth .b-now .m-dot{display:inline;fill:var(--on-accent)}
.mouth .b-now .hit{animation:mm-halo 1.6s ease-in-out 3}
@keyframes mm-halo{0%,100%{opacity:0}50%{opacity:.6}}
@media (prefers-reduced-motion:reduce){.mouth .b-now .hit{animation-duration:2.56s}}
html[data-motion=gentle] .mouth .b-now .hit{animation-duration:2.56s}
html[data-motion=off] .mouth .hit{animation:none!important}
`;

/**
 * The two other views as overrides of the base (today) rules. `prefix` is the selector that switches a view on, for example `.view-start`
 * or `#mv-start:checked~.mwrap`; every rule reads `<prefix> .mouth …`, so each beats the base rule of the same part.
 */
export function mouthViewCss(prefix: { start: string; plan: string }): string {
  const s = `${prefix.start} .mouth`;
  const p = `${prefix.plan} .mouth`;
  return `
${s} .th .cr{fill:var(--card);stroke:var(--ink2);stroke-width:1.3;stroke-dasharray:none}
${s} .th.a1 .cr{fill:var(--warn-soft,#B4530947);stroke:var(--warn,#B45309);stroke-width:2.2}
${s} .th .gband{fill:var(--track);stroke:var(--line);stroke-width:1.3;stroke-dasharray:none}
${s} .th.a1 .gband{fill:var(--warn-soft,#B4530947);stroke:var(--warn,#B45309);stroke-width:2}
${s} .th .m-tick,${s} .th .m-dot{display:none}
${s} .th.a1 .m-dia{display:inline;fill:var(--warn,#B45309)}
${s} .th .hit{animation:none}
${p} .th .cr{fill:var(--card);stroke:var(--ink2);stroke-width:1.3;stroke-dasharray:none}
${p} .th.c1 .cr{fill:var(--ok-soft);stroke:var(--ok);stroke-width:2}
${p} .th .gband{fill:var(--track);stroke:var(--line);stroke-width:1.3;stroke-dasharray:none}
${p} .th.c1 .gband{fill:var(--ok-soft);stroke:var(--ok);stroke-width:2}
${p} .th .m-tick,${p} .th .m-dot,${p} .th .m-dia{display:none}
${p} .th.c1 .m-tick{display:inline;stroke:var(--ok)}
${p} .th .hit{animation:none}
`;
}

/** The two views with class prefixes (`.view-start`, `.view-plan`), for tests and previews. */
export const MOUTH_MAP_VIEW_CSS = mouthViewCss({ start: '.view-start', plan: '.view-plan' });

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------------------------------------------------------------------------------

/** The map of the mouth as one SVG. Every tooth in `listed` is a link to `#t<fdi>`; the others are plain. */
export function mouthMapSvg(o: MouthMapOptions): { svg: string; w: number; h: number } {
  const plan = planOf(o.dentition);
  const lay = mouthLayout(o.dentition);
  const listedSet = new Set(o.listed.keys());
  const parts: string[] = [];

  // The groups first: a band lies behind the teeth, and a listed tooth drawn after it is tapped before it.
  const badges: string[] = [];
  for (const g of o.groups ?? []) {
    const runs = groupRuns(o.dentition, g.teeth);
    const classes = `th gb${g.start ? ' a1' : ''} ${STATE_CLASS[g.today]}${g.end ? ' c1' : ''}`;
    const poly = (pts: MouthPoly) => `M${pts.map(([x, y]) => `${x} ${y}`).join('L')}z`;
    parts.push(
      `<a class="gl" tabindex="0" href="#${o.idPrefix ?? ''}g-${esc(g.id)}" aria-label="${esc(g.aria)}"><g class="${classes}">` +
        runs.map((r) => `<path class="hit" d="${poly(r.hit)}"/><path class="gband" d="${poly(r.band)}"/>`).join('') +
        `</g></a>`,
    );
    badges.push(
      `<g class="gbd ${classes}" aria-hidden="true">` +
        runs.flatMap((r) => (r.badge ? [`<g transform="translate(${r.badge.x} ${r.badge.y})"><circle class="cr" r="${GROUP_REACH.badgeR}"/>${MARKS}</g>`] : [])).join('') +
        `</g>`,
    );
  }

  for (const { arch, ring, row } of plan.rings) {
    for (const fdi of row) {
      const sl = slotOf(o.dentition, fdi);
      const t = lay.teeth[fdi]!;
      const info = o.listed.get(fdi);
      const shape = `<path class="cr" transform="translate(${t.x} ${t.y}) rotate(${t.angle})" d="${outlineOf(fdi, arch === 'lower' ? 1 : -1, !info)}"/>`;
      // The number sits outside the arch, upright; the inner ring of a mixed dentition puts its numbers inside.
      const np = place(sl, (sl.s0 + sl.s1) / 2, ring === 0 ? NUMBER_OFF : sl.off - NUMBER_OFF);
      const size = info ? 11.5 : 10;
      const nx = round1(np.x);
      const ny = round1(np.y + size * 0.35);
      const glyph = `${o.system === 'Palmer' ? bracket(quadrantOf(fdi), nx, ny) : ''}<text class="n" x="${nx}" y="${ny}">${esc(toothGlyph(fdi, o.system))}</text>`;
      if (!info) {
        // On the inner ring of a mixed dentition the numbers of unlisted teeth would crowd each other (the ring is short): only listed primary teeth are numbered.
        parts.push(`<g class="u" aria-hidden="true">${shape}${ring === 1 ? '' : glyph}</g>`);
        continue;
      }
      const hit = hitArea(o.dentition, fdi, listedSet).points.map(([x, y]) => `${x} ${y}`);
      const classes = `th${info.start ? ' a1' : ''} ${STATE_CLASS[info.today]}${info.end ? ' c1' : ''}`;
      parts.push(
        `<a tabindex="0" href="#${o.idPrefix ?? ''}t${fdi}" aria-label="${esc(info.aria)}"><g class="${classes}"><path class="hit" d="M${hit.join('L')}z"/>${shape}` +
          `<g transform="translate(${t.x} ${t.y})">${MARKS}</g>${glyph}</g></a>`,
      );
    }
  }
  // The badges of the groups lie over the teeth (they sit in the hollow of the arch, clear of them) and take no tap of their own.
  parts.push(...badges);
  const corners =
    `<text class="rl" aria-hidden="true" x="6" y="15">${esc(o.right)}</text>` + `<text class="rl re" aria-hidden="true" x="${plan.w - 6}" y="15">${esc(o.left)}</text>`;
  const svg = `<svg class="mouth" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${plan.w} ${plan.h}" role="group" aria-label="${esc(o.label)}">${corners}${parts.join('')}</svg>`;
  return { svg, w: plan.w, h: plan.h };
}
