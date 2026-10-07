/**
 * The marks of a tooth seen FROM ABOVE (the editor's mouth chart), as plain data. It reads the same mark system as the side-view
 * drawings (`marks.ts`: an option draws its own mark, else its parent's, up to its root's) and gives every built-in shape of both sides a
 * symbol of its own, so a tooth in the mouth chart says the same thing as the tooth in the legend, the slide and the web page.
 *
 * Coordinates: TOOTH-LOCAL. The origin is the middle of the crown, x runs ALONG the arch, y runs OUTWARD (towards the cheek or the lip).
 * The caller places a tooth with its translate + rotate (and a flip for the upper arch, where "outward" is the other way), so the symbols
 * follow the arch. The only things that must stay upright are letters: they come back as `text` / `badge` with an ANCHOR point, which the
 * caller moves to its place on the page and draws without any rotation.
 *
 * Several options on one tooth are layered: the tooth's own outline first (a missing tooth is a dashed ghost), then rings and tints, the
 * bars of a bridge, marks at the outward edge, the symbols in the middle (which share the middle side by side when there are two or three),
 * lines that cross the whole tooth (a cross for an extraction, a zig-zag for a fracture) and letters last. More than three options show the
 * first two and a small "+n".
 */
import { GENERIC_SHAPES, PLAN_SHAPES, FINDING_SHAPES, type GenericShape } from '@casecapture/shared';
import type { Palette } from './art';
import { markOf, type MarkContext } from './marks';
import type { PlanPalette } from './planArt';

type Paint = { fill?: string; stroke?: string; sw?: number; dash?: string; op?: number };

export type OccPrim =
  | ({ t: 'circle'; cx: number; cy: number; r: number } & Paint)
  | ({ t: 'rect'; x: number; y: number; w: number; h: number; rx?: number } & Paint)
  | ({ t: 'path'; d: string } & Paint)
  /** The outline of the tooth itself, drawn again `scale` times its size around the middle. `replace` hides the tooth's own plain outline (a ghost). */
  | ({ t: 'outline'; scale: number; replace?: boolean } & Paint)
  /** Upright letters centred on the anchor (x, y). */
  | { t: 'text'; x: number; y: number; text: string; fill: string; size: number }
  /** An upright pill with one to three letters, centred on the anchor (x, y). */
  | { t: 'badge'; x: number; y: number; w: number; h: number; text: string; fill: string; ink: string; size: number };

/** Colours for one rendering: the findings palette (`SCREEN_PALETTE`, `FADED_SCREEN`) or the plan palette (`PLAN_SCREEN`). */
export type OccPalette = Palette | PlanPalette;

/** The size of the crown of the tooth (`toothFootprint` in `mouthMap.ts`): `w` along the arch, `h` across it. */
export interface OccSize {
  w: number;
  h: number;
}

/** A tooth drawn as a ghost (missing, or a bridge pontic): its own plain outline is not drawn. */
export const isGhost = (prims: readonly OccPrim[]): boolean => prims.some((p) => p.t === 'outline' && p.replace);

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Drawing helpers
// ---------------------------------------------------------------------------------------------------------------------------------------------------

/** Where a symbol sits and how big it is: `r` is its "radius" (the half of the short side of the crown, smaller when symbols share the middle). */
interface G {
  w: number;
  h: number;
  /** Half of the short side of the crown. */
  u: number;
  r: number;
  cx: number;
  cy: number;
  c: string;
  paper: string;
}

const R = (v: number): number => Math.round(v * 100) / 100;
/** A line width that grows with the symbol, never thinner than a hairline. */
const sw = (g: G, n: number): number => Math.max(1.1, R((n * g.r) / 10));
const dash = (g: G, a: number, b: number): string => `${Math.max(0.8, R((a * g.r) / 10))} ${Math.max(0.8, R((b * g.r) / 10))}`;
const pt = (g: G, x: number, y: number): string => `${R(g.cx + x)} ${R(g.cy + y)}`;

const circle = (g: G, x: number, y: number, r: number, paint: Paint): OccPrim => ({ t: 'circle', cx: R(g.cx + x), cy: R(g.cy + y), r: R(r), ...paint });
const rect = (g: G, x: number, y: number, w: number, h: number, rx: number, paint: Paint): OccPrim => ({ t: 'rect', x: R(g.cx + x), y: R(g.cy + y), w: R(w), h: R(h), rx: R(rx), ...paint });
const path = (d: string, paint: Paint): OccPrim => ({ t: 'path', d, ...paint });
const outline = (scale: number, paint: Paint, replace = false): OccPrim => ({ t: 'outline', scale, ...(replace ? { replace } : {}), ...paint });

/** A line with an arrow head at its end. */
function arrow(g: G, x0: number, y0: number, x1: number, y1: number, head: number): string {
  const a = Math.atan2(y1 - y0, x1 - x0);
  const h = (da: number) => pt(g, x1 - head * Math.cos(a + da), y1 - head * Math.sin(a + da));
  return `M${pt(g, x0, y0)}L${pt(g, x1, y1)}M${h(0.5)}L${pt(g, x1, y1)}L${h(-0.5)}`;
}

const starPath = (g: G, outer: number, inner: number): string => {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const rr = i % 2 === 0 ? outer : inner;
    const a = (-90 + i * 36) * (Math.PI / 180);
    return pt(g, rr * Math.cos(a), rr * Math.sin(a));
  });
  return `M${pts.join('L')}Z`;
};

/** How wide the connecting bar of a bridge is (across the arch). */
const barH = (g: G): number => Math.max(2.6, R(g.h * 0.26));

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// The symbols
// ---------------------------------------------------------------------------------------------------------------------------------------------------

/**
 * Where a symbol goes: `frame` follows the outline of the crown, `edge` sits at its outward edge or sides, `centre` shares the middle, `over`
 * crosses the whole crown. `z` is its layer: the lower, the further down.
 */
interface Sym {
  kind: 'frame' | 'edge' | 'centre' | 'over';
  z: number;
  draw: (g: G) => OccPrim[];
}
const sym = (kind: Sym['kind'], z: number, draw: Sym['draw']): Sym => ({ kind, z, draw });

/** A ring just inside the outline, over a soft tint of the whole crown. */
const crownRing = (g: G, widthK: number, dashed?: string, tint = 0.2): OccPrim[] => [
  outline(1, { fill: g.c, op: tint }),
  outline(0.78, { stroke: g.c, sw: Math.max(1.6, R(widthK * g.u * 0.22)), ...(dashed ? { dash: dashed } : {}) }),
];
/** The two short bars that tie an abutment to its neighbours. */
const sideBars = (g: G): OccPrim[] =>
  [-1, 1].map((s) => rect({ ...g, cx: 0, cy: 0 }, s > 0 ? g.w / 2 - 2.2 : -g.w / 2 - 4.8, -barH(g) / 2, 7, barH(g), 1.2, { fill: g.c }));
/** The bar through a bridge pontic, tying it to both neighbours. */
const throughBar = (g: G): OccPrim =>
  rect({ ...g, cx: 0, cy: 0 }, -g.w / 2 - 5, -barH(g) / 2, g.w + 10, barH(g), 1.2, { fill: g.c, op: 0.9 });

const FINDINGS: Record<string, Sym> = {
  missing: sym('frame', 0, (g) => [outline(1, { stroke: g.c, sw: 1.7, dash: '3 2.6', op: 0.9 }, true)]),
  caries: sym('centre', 4, (g) => [circle(g, 0.3 * g.r, -0.22 * g.r, 0.62 * g.r, { fill: g.c, stroke: g.paper, sw: 1 })]),
  restoration: sym('centre', 4, (g) => [rect(g, -0.55 * g.r, -0.55 * g.r, 1.1 * g.r, 1.1 * g.r, 0.26 * g.r, { fill: g.c })]),
  rct: sym('centre', 4, (g) => [circle(g, 0, 0, 0.42 * g.r, { fill: g.c })]),
  crown: sym('frame', 1, (g) => crownRing(g, 1)),
  abutment: sym('frame', 1, (g) => [...crownRing(g, 1.25), ...sideBars(g)]),
  pontic: sym('frame', 0, (g) => [outline(1, { fill: g.c, op: 0.12, stroke: g.c, sw: 1.8, dash: '3 2.6' }, true), throughBar(g)]),
  implant: sym('centre', 4, (g) => [
    circle(g, 0, 0, 0.74 * g.r, { stroke: g.c, sw: sw(g, 2.6) }),
    circle(g, 0, 0, 0.5 * g.r, { stroke: g.c, sw: sw(g, 1.1), dash: dash(g, 1.4, 1.7) }),
    circle(g, 0, 0, 0.3 * g.r, { fill: g.c }),
  ]),
  impacted: sym('centre', 4, (g) => [path(arrow(g, -0.55 * g.r, -0.85 * g.r, 0.5 * g.r, 0.8 * g.r, 0.62 * g.r), { stroke: g.c, sw: sw(g, 2.4) })]),
  extraction: sym('over', 5, (g) => {
    const m = 0.9 * g.u;
    return [path(`M${pt(g, -m, -m)}L${pt(g, m, m)}M${pt(g, m, -m)}L${pt(g, -m, m)}`, { stroke: g.c, sw: Math.max(1.8, R(0.3 * g.u)) })];
  }),
  mobile: sym('edge', 3, (g) =>
    [-1, 1].map((s) => path(`M${R(s * (g.w / 2 + 1.2))} ${R(-0.28 * g.h)}Q${R(s * (g.w / 2 + 4.6))} 0 ${R(s * (g.w / 2 + 1.2))} ${R(0.28 * g.h)}`, { stroke: g.c, sw: Math.max(1.5, R(0.2 * g.u)) })),
  ),
  fractured: sym('over', 5, (g) => {
    const ys = [0.12, -0.26, 0.26, -0.26, 0.26, -0.12];
    const d = ys.map((y, i) => `${i ? 'L' : 'M'}${R((-0.4 + (0.8 * i) / 5) * g.w)} ${R(y * g.h)}`).join('');
    return [path(d, { stroke: g.c, sw: Math.max(1.6, R(0.26 * g.u)) })];
  }),
  other: sym('centre', 4, (g) => [circle(g, 0, 0, 0.62 * g.r, { stroke: g.c, sw: sw(g, 2.2) }), circle(g, 0, 0, 0.2 * g.r, { fill: g.c })]),
};

/** The flat veneer crescent on the outward side of the crown. */
const crescent = (g: G): string => {
  const a = 0.34 * g.w;
  const y0 = 0.1 * g.h;
  return `M${R(-a)} ${R(y0)}Q0 ${R(y0 + 0.7 * g.h)} ${R(a)} ${R(y0)}Q0 ${R(y0 + 0.28 * g.h)} ${R(-a)} ${R(y0)}Z`;
};
/** Three small cups along the outward edge, for scaling. */
const scallops = (g: G): string => {
  const r = Math.min(0.3 * g.u, g.w / 8);
  const y = 0.26 * g.h;
  let d = `M${R(-3 * r)} ${R(y)}`;
  for (let i = 0; i < 3; i++) d += `a${R(r)} ${R(r)} 0 0 0 ${R(2 * r)} 0`;
  return d;
};
const elliptic = (g: G, rx: number, ry: number): string => `M${pt(g, -rx, 0)}a${R(rx)} ${R(ry)} 0 1 0 ${R(2 * rx)} 0a${R(rx)} ${R(ry)} 0 1 0 ${R(-2 * rx)} 0`;

const PLAN: Record<string, Sym> = {
  extraction: sym('over', 5, (g) => {
    const m = 0.9 * g.u;
    return [path(`M${pt(g, -m, -m)}L${pt(g, m, m)}M${pt(g, m, -m)}L${pt(g, -m, m)}`, { stroke: g.c, sw: Math.max(1.8, R(0.3 * g.u)), dash: '5 3.4' })];
  }),
  restoration: sym('centre', 4, (g) => [rect(g, -0.55 * g.r, -0.55 * g.r, 1.1 * g.r, 1.1 * g.r, 0.26 * g.r, { fill: g.c, op: 0.28, stroke: g.c, sw: sw(g, 2.2), dash: dash(g, 3, 2.5) })]),
  rct: sym('centre', 4, (g) => [circle(g, 0, 0, 0.44 * g.r, { fill: g.c, op: 0.3, stroke: g.c, sw: sw(g, 2.2), dash: dash(g, 3, 2.4) })]),
  retreatment: sym('centre', 4, (g) => [circle(g, 0, 0, 0.32 * g.r, { fill: g.c }), circle(g, 0, 0, 0.74 * g.r, { stroke: g.c, sw: sw(g, 1.9) })]),
  postCore: sym('centre', 4, (g) => [
    rect(g, -0.16 * g.r, -0.2 * g.r, 0.32 * g.r, 1.15 * g.r, 0.1 * g.r, { fill: g.c }),
    circle(g, 0, -0.2 * g.r, 0.36 * g.r, { fill: g.c }),
  ]),
  crown: sym('frame', 1, (g) => crownRing(g, 1, '5 3', 0.18)),
  onlay: sym('centre', 4, (g) => [rect(g, -0.62 * g.r, -0.62 * g.r, 1.24 * g.r, 1.24 * g.r, 0.2 * g.r, { fill: g.c, op: 0.3, stroke: g.c, sw: sw(g, 2.1), dash: dash(g, 4, 2.5) })]),
  veneer: sym('edge', 3, (g) => [path(crescent(g), { fill: g.c, op: 0.4 }), path(crescent(g), { stroke: g.c, sw: Math.max(1.4, R(0.18 * g.u)) })]),
  bridgeAbutment: sym('frame', 1, (g) => [...crownRing(g, 1.25, '5 3'), ...sideBars(g)]),
  bridgePontic: sym('frame', 1, (g) => [outline(0.86, { stroke: g.c, sw: Math.max(1.5, R(0.2 * g.u)), dash: '4 3' }), throughBar(g)]),
  implant: sym('centre', 4, (g) => [
    circle(g, 0, 0, 0.74 * g.r, { fill: g.c, op: 0.22, stroke: g.c, sw: sw(g, 2.2), dash: dash(g, 3, 2.2) }),
    circle(g, 0, 0, 0.5 * g.r, { stroke: g.c, sw: sw(g, 1.1), dash: dash(g, 1.4, 1.7) }),
    circle(g, 0, 0, 0.26 * g.r, { fill: g.c }),
  ]),
  scaling: sym('edge', 3, (g) => [path(scallops(g), { stroke: g.c, sw: Math.max(1.4, R(0.2 * g.u)) })]),
  perioSurgery: sym('edge', 3, (g) => {
    const a = 0.42 * g.w;
    const y0 = 0.3 * g.h;
    const d = `M${R(-a)} ${R(y0)}Q${R(-a / 2)} ${R(y0 - 0.34 * g.h)} 0 ${R(y0)}T${R(a)} ${R(y0)}`;
    return [path(d, { stroke: g.c, sw: Math.max(1.5, R(0.2 * g.u)) }), path(`M0 ${R(y0)}V${R(-0.42 * g.h)}`, { stroke: g.c, sw: Math.max(1.2, R(0.14 * g.u)), dash: '2.2 2.6' })];
  }),
  orthoMove: sym('centre', 4, (g) => [
    path(`M${pt(g, -1.1 * g.r, 0)}L${pt(g, 1.1 * g.r, 0)}`, { stroke: g.c, sw: sw(g, 2.2) }),
    path(arrow(g, 0, 0, 1.1 * g.r, 0, 0.55 * g.r), { stroke: g.c, sw: sw(g, 2.2) }),
    path(arrow(g, 0, 0, -1.1 * g.r, 0, 0.55 * g.r), { stroke: g.c, sw: sw(g, 2.2) }),
  ]),
  whitening: sym('centre', 4, (g) => {
    const s = 0.95 * g.r;
    const c = 0.16 * s;
    return [path(`M${pt(g, 0, -s)}Q${pt(g, c, -c)} ${pt(g, s, 0)}Q${pt(g, c, c)} ${pt(g, 0, s)}Q${pt(g, -c, c)} ${pt(g, -s, 0)}Q${pt(g, -c, -c)} ${pt(g, 0, -s)}Z`, { fill: g.c })];
  }),
  sealant: sym('centre', 4, (g) =>
    [
      [-0.55, 0.85],
      [0, 1.2],
      [0.55, 0.85],
    ].map(([y, half]) => path(`M${pt(g, -half! * g.r, y! * g.r)}L${pt(g, half! * g.r, y! * g.r)}`, { stroke: g.c, sw: sw(g, 1.3) })),
  ),
  pulpotomy: sym('centre', 4, (g) => [
    circle(g, 0, -0.4 * g.r, 0.42 * g.r, { fill: g.c, op: 0.3, stroke: g.c, sw: sw(g, 2), dash: dash(g, 2.6, 2) }),
    circle(g, 0, -0.4 * g.r, 0.14 * g.r, { fill: g.c }),
  ]),
  ssc: sym('frame', 1, (g) => [outline(1, { fill: g.c, op: 0.3 }), outline(0.78, { stroke: g.c, sw: Math.max(2.2, R(0.3 * g.u)), dash: '0.1 2.8' })]),
  spaceMaintainer: sym('centre', 4, (g) => {
    const rx = Math.min(1.3 * g.r, 0.42 * g.w);
    const ry = Math.min(0.55 * g.r, 0.2 * g.h + 1);
    return [
      path(elliptic(g, rx, ry), { stroke: g.c, sw: sw(g, 2.2) }),
      rect(g, -rx - 0.13 * g.r, -0.28 * g.r, 0.26 * g.r, 0.56 * g.r, 0.08 * g.r, { fill: g.c }),
      rect(g, rx - 0.13 * g.r, -0.28 * g.r, 0.26 * g.r, 0.56 * g.r, 0.08 * g.r, { fill: g.c }),
    ];
  }),
  observe: sym('centre', 4, (g) => [
    path(`M${pt(g, -0.95 * g.r, 0)}Q${pt(g, 0, -0.95 * g.r)} ${pt(g, 0.95 * g.r, 0)}Q${pt(g, 0, 0.95 * g.r)} ${pt(g, -0.95 * g.r, 0)}Z`, { stroke: g.c, sw: sw(g, 1.9) }),
    circle(g, 0, 0, 0.22 * g.r, { fill: g.c }),
  ]),
  other: sym('centre', 4, (g) => [
    path(`M${pt(g, 0, -0.85 * g.r)}L${pt(g, 0.85 * g.r, 0)}L${pt(g, 0, 0.85 * g.r)}L${pt(g, -0.85 * g.r, 0)}Z`, { stroke: g.c, sw: sw(g, 2.1), dash: dash(g, 4, 2.4) }),
    circle(g, 0, 0, 0.2 * g.r, { fill: g.c }),
  ]),
};

/** The eight plain shapes of an option of the dentist's own: the same drawing in both charts, flat. */
const GENERIC: Record<GenericShape, Sym> = {
  dot: sym('centre', 4, (g) => [circle(g, 0, 0, 0.55 * g.r, { fill: g.c, stroke: g.paper, sw: 1 })]),
  ring: sym('centre', 4, (g) => [circle(g, 0, 0, 0.68 * g.r, { stroke: g.c, sw: sw(g, 2.4) })]),
  square: sym('centre', 4, (g) => [rect(g, -0.5 * g.r, -0.5 * g.r, g.r, g.r, 0.18 * g.r, { fill: g.c })]),
  diamond: sym('centre', 4, (g) => [path(`M${pt(g, 0, -0.8 * g.r)}L${pt(g, 0.8 * g.r, 0)}L${pt(g, 0, 0.8 * g.r)}L${pt(g, -0.8 * g.r, 0)}Z`, { fill: g.c })]),
  triangle: sym('centre', 4, (g) => [path(`M${pt(g, 0, -0.78 * g.r)}L${pt(g, 0.8 * g.r, 0.62 * g.r)}L${pt(g, -0.8 * g.r, 0.62 * g.r)}Z`, { fill: g.c })]),
  bar: sym('centre', 4, (g) => [rect(g, -0.95 * g.r, -Math.max(1.2, 0.2 * g.r), 1.9 * g.r, Math.max(2.4, 0.4 * g.r), Math.max(1, 0.16 * g.r), { fill: g.c })]),
  hatch: sym('centre', 4, (g) => {
    // Three diagonal lines, each cut where it leaves a circle just inside the crown.
    const rr = 0.85 * g.r;
    return [-0.5, 0, 0.5].map((k) => {
      const off = k * rr;
      const half = Math.sqrt(Math.max(0, rr * rr - off * off)) * 0.92;
      const c = Math.SQRT1_2;
      const mx = off * c; // the middle of the line: a step of `off` across the 45 degree direction
      const my = off * c;
      return path(`M${pt(g, mx - half * c, my + half * c)}L${pt(g, mx + half * c, my - half * c)}`, { stroke: g.c, sw: sw(g, 2.2) });
    });
  }),
  star: sym('centre', 4, (g) => [path(starPath(g, 0.85 * g.r, 0.36 * g.r), { fill: g.c, stroke: g.paper, sw: 0.8 })]),
};

const FINDING_SET: ReadonlySet<string> = new Set<string>(FINDING_SHAPES);
const PLAN_SET: ReadonlySet<string> = new Set<string>(PLAN_SHAPES);
const GENERIC_SET: ReadonlySet<string> = new Set<string>(GENERIC_SHAPES);

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// One tooth
// ---------------------------------------------------------------------------------------------------------------------------------------------------

type Item = { key: string; colour: string } & ({ shape: string; sym: Sym } | { badge: string });

/** The distinct marks the ids resolve to, in order, each with its colour. */
function itemsOf(side: 'findings' | 'plan', ids: readonly string[], ctx: MarkContext | undefined, pal: OccPalette): Item[] {
  const fallback = 'plan' in pal ? pal.plan : pal.status.other!;
  const own = side === 'findings' ? FINDING_SET : PLAN_SET;
  const table = side === 'findings' ? FINDINGS : PLAN;
  const out: Item[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const m = markOf(side, id, ctx);
    const colour = (m.color && pal.mark[m.color]) || fallback;
    let item: Item;
    if ('badge' in m) {
      item = { key: `badge:${m.badge}|${colour}`, colour, badge: m.badge };
    } else if (own.has(m.shape)) {
      // A built-in shape is drawn once, in the colour of the first option that asked for it.
      item = { key: m.shape, colour, shape: m.shape, sym: table[m.shape]! };
    } else {
      const g = (GENERIC_SET.has(m.shape) ? m.shape : 'dot') as GenericShape;
      item = { key: `${g}|${colour}`, colour, shape: g, sym: GENERIC[g] };
    }
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    out.push(item);
  }
  return out;
}

/** The places the symbols in the middle take, by how many there are: [dx, dy] as a share of the crown, and the share of the size they keep. */
const SLOTS: Record<1 | 2 | 3, { at: [number, number][]; scale: number }> = {
  1: { at: [[0, 0]], scale: 1 },
  2: {
    at: [
      [-0.25, 0],
      [0.25, 0],
    ],
    scale: 0.58,
  },
  3: {
    at: [
      [-0.27, -0.2],
      [0.27, -0.2],
      [0, 0.26],
    ],
    scale: 0.5,
  },
};

/**
 * The marks of one tooth seen from above, from the options (`ids`, ids of the findings or of the plan tree) it holds. Returns the primitives
 * bottom layer first; an empty list when the tooth holds nothing. See the top of the file for the coordinates.
 */
export function occlusalPrims(side: 'findings' | 'plan', ids: readonly string[], ctx: MarkContext | undefined, pal: OccPalette, size: OccSize): OccPrim[] {
  const all = itemsOf(side, ids, ctx, pal);
  if (!all.length) return [];
  const more = all.length > 3 ? all.length - 2 : 0;
  const shown = more ? all.slice(0, 2) : all;
  const u = Math.min(size.w, size.h) / 2;
  const base = { w: size.w, h: size.h, u, r: u, cx: 0, cy: 0, paper: pal.paper };

  // The symbols that share the middle (plain shapes, letters, most marks), and the room the "+n" takes.
  const middle = shown.filter((i) => 'badge' in i || i.sym.kind === 'centre');
  const slots = Math.min(3, middle.length + (more ? 1 : 0)) as 0 | 1 | 2 | 3;
  const layout = slots ? SLOTS[slots] : SLOTS[1];
  const layers: { z: number; prims: OccPrim[] }[] = [];
  let k = 0;
  const place = (): { g: Pick<G, 'cx' | 'cy' | 'r'> } => {
    const [fx, fy] = layout.at[k++] ?? [0, 0];
    return { g: { cx: R(fx * size.w), cy: R(fy * size.h), r: R(u * layout.scale) } };
  };

  for (const item of shown) {
    if ('badge' in item) {
      const { g } = place();
      const fs = Math.min(7.5, Math.max(4.6, R(g.r * 0.9)));
      const n = [...item.badge].length;
      layers.push({
        z: 4.5,
        prims: [{ t: 'badge', x: g.cx, y: g.cy, w: R(n * fs * 0.68 + fs * 0.9), h: R(fs + 2.6), text: item.badge, fill: item.colour, ink: pal.paper, size: fs }],
      });
      continue;
    }
    const centre = item.sym.kind === 'centre';
    const geo = centre ? place().g : { cx: 0, cy: 0, r: u };
    layers.push({ z: item.sym.z, prims: item.sym.draw({ ...base, ...geo, c: item.colour }) });
  }
  if (more) {
    const { g } = place();
    const fs = Math.min(7, Math.max(4.6, R(u * 0.7)));
    const ink = 'plan' in pal ? pal.plan : pal.status.other!;
    layers.push({ z: 6, prims: [{ t: 'text', x: g.cx, y: g.cy, text: `+${more}`, fill: ink, size: fs }] });
  }
  return layers
    .map((l, i) => ({ ...l, i }))
    .sort((a, b) => a.z - b.z || a.i - b.i)
    .flatMap((l) => l.prims);
}
