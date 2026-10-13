/**
 * One tooth in the buccal / labial view, drawn in a local frame: the centre of the crown at x = 0, the neck at y = 0 and the biting edge
 * at y = h (so a lower tooth is the same drawing flipped by the caller). Soft gradients, a quiet edge, no black outlines.
 */
import { Defs, clamp, hashStr, mix, mix3, n1, rng, smooth, type Pt } from './common';
import { buccalCusps, crownPath, crownUnit, isAnterior, isIncisor, isMolar, type ToothClass } from './anatomy';
import type { ToothState } from './state';

export interface Shade {
  cervical: string;
  body: string;
  incisal: string;
  edge: string;
}

/** Colour of natural enamel for a whiteness 0 (stained) .. 0.5 (natural ivory) .. 1 (bleached). */
export function enamel(whiteness: number): Shade {
  const w = clamp(whiteness, 0, 1);
  return {
    cervical: mix3('#b48d4c', '#e8d5a8', '#f1e9d8', w),
    body: mix3('#cbaf78', '#f6eedd', '#fdfaf4', w),
    incisal: mix3('#d6c7a0', '#e1e7e9', '#eff4f6', w),
    edge: mix3('#8d6d3a', '#b9a07a', '#c6bba7', w),
  };
}

export interface BuccalOpts {
  /** Apparent size in px. */
  w: number;
  h: number;
  upper: boolean;
  whiteness: number;
  /** 0 front .. 1 far back: darkens the tooth a little (it sits deeper in the shadow). */
  depth: number;
  /** Calculus/plaque 0..1 at the neck. */
  calculus: number;
  /** Fixed appliance on this tooth. */
  bracket?: boolean;
  aligner?: boolean;
  defs: Defs;
  /** Unique key of this drawing's tooth (for the clip path id). */
  key: string;
}

const toothGrad = (defs: Defs, s: Shade, shadow: number): string => {
  const sh = (c: string) => (shadow > 0 ? mix(c, '#7d6a58', shadow) : c);
  const id = `tb${sh(s.body).slice(1)}${sh(s.cervical).slice(1)}${sh(s.incisal).slice(1)}`;
  return defs.lin(id, [
    [0, sh(s.cervical)],
    [0.3, mix(sh(s.cervical), sh(s.body), 0.72)],
    [0.52, sh(s.body)],
    [0.82, mix(sh(s.body), sh(s.incisal), 0.4)],
    [1, sh(s.incisal)],
  ]);
};

const metal = (defs: Defs): string =>
  defs.lin('metal', [
    [0, '#f1f3f5'],
    [0.45, '#b9c0c8'],
    [1, '#8a939d'],
  ]);

/** Where caries sits on a tooth: deterministic per tooth. */
function cariesSpot(cls: ToothClass, key: string): { x: number; y: number } {
  const r = rng(hashStr(key));
  const side = r() < 0.5 ? -1 : 1;
  if (isMolar(cls)) return { x: side * 0.22, y: 0.2 };
  if (isAnterior(cls)) return { x: side * 0.34, y: 0.34 };
  return { x: side * 0.26, y: 0.26 };
}

const blobPath = (cx: number, cy: number, rx: number, ry: number, seed: number): string => {
  const r = rng(seed);
  const pts: Pt[] = [];
  const N = 9;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const k = 0.82 + r() * 0.36;
    pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
  }
  return smooth(pts, true);
};

/** Crown + everything on it. Returns SVG for a <g> in the local frame. */
export function buccalTooth(t: ToothState, o: BuccalOpts): string {
  const { w, h, defs } = o;
  const cls = t.fdi.cls;
  const upper = o.upper;
  const base = enamel(o.whiteness);
  let shade = base;
  const out: string[] = [];
  const shadow = clamp(o.depth * 0.18 + (upper ? 0 : 0.05), 0, 0.3);
  let steel = false;

  // What the crown is made of.
  switch (t.crown) {
    case 'crown':
    case 'implantCrown':
    case 'pontic':
    case 'onlay': {
      const bright = clamp(o.whiteness + 0.28, 0.55, 0.92);
      const e = enamel(bright);
      shade = { cervical: mix(e.cervical, e.body, 0.5), body: e.body, incisal: e.incisal, edge: base.edge };
      break;
    }
    case 'veneer': {
      const e = enamel(clamp(o.whiteness + 0.25, 0.6, 0.95));
      shade = { cervical: mix(e.cervical, e.body, 0.75), body: e.body, incisal: e.incisal, edge: base.edge };
      break;
    }
    case 'steel':
      steel = true;
      break;
    default:
      break;
  }
  if (t.crown === 'natural') {
    if (t.rct) shade = { ...shade, body: mix(shade.body, '#b3a487', 0.34), cervical: mix(shade.cervical, '#9e8a62', 0.4) };
    else if (t.discoloured) shade = { ...shade, body: mix(shade.body, '#c8a86a', 0.3), cervical: mix(shade.cervical, '#a98350', 0.3) };
    if (t.caries === 3) shade = { ...shade, body: mix(shade.body, '#9a8f7b', 0.2) };
  }

  const opt = { wear: t.wear, chip: t.fractured && isIncisor(cls) ? (hashStr(o.key) % 2 ? (1 as const) : (-1 as const)) : undefined };
  const d = crownPath(cls, upper, w, h, opt);
  const cid = `cp${o.key}`;
  const fill = steel
    ? defs.lin('steel', [
        [0, '#8f979f'],
        [0.35, '#c9cfd5'],
        [0.6, '#aab2ba'],
        [1, '#7e868f'],
      ])
    : toothGrad(defs, shade, shadow);

  // Exposed root (gum recession) sits behind the crown.
  if (t.recession > 0 && t.present && t.crown === 'natural') {
    const rh = h * 0.2 * t.recession * 1.6;
    const rd = `M${n1(-w * 0.3)} ${n1(-rh)}L${n1(-w * 0.32)} ${n1(h * 0.1)}L${n1(w * 0.32)} ${n1(h * 0.1)}L${n1(w * 0.3)} ${n1(-rh)}Z`;
    out.push(
      `<path d="${rd}" fill="${defs.lin('rootCol', [
        [0, '#c9ac6e'],
        [1, '#dcc48e'],
      ])}"/>`,
    );
  }

  out.push(`<clipPath id="${cid}"><path d="${d}"/></clipPath>`);
  out.push(`<path d="${d}" fill="${fill}"/>`);

  const inner: string[] = [];
  // Side shading: rounded form.
  inner.push(
    `<rect x="${n1(-w * 0.55)}" y="${n1(-h * 0.2)}" width="${n1(w * 1.1)}" height="${n1(h * 1.3)}" fill="${defs.lin('edgeShade', [
      [0, '#6f5532', 0.24],
      [0.2, '#6f5532', 0.06],
      [0.38, '#6f5532', 0],
      [0.7, '#6f5532', 0],
      [0.86, '#6f5532', 0.08],
      [1, '#6f5532', 0.28],
    ], 0, 0, 1, 0)}"/>`,
  );
  // Neck shadow (the gum rolls over the enamel).
  inner.push(
    `<rect x="${n1(-w * 0.55)}" y="${n1(-h * 0.1)}" width="${n1(w * 1.1)}" height="${n1(h * 0.34)}" fill="${defs.lin('neckShade', [
      [0, '#7a5a30', 0.2],
      [1, '#7a5a30', 0],
    ])}"/>`,
  );
  // Soft light on the face of the tooth.
  const hlx = -w * 0.1;
  const hly = h * (isMolar(cls) ? 0.5 : 0.46);
  inner.push(
    `<ellipse cx="${n1(hlx)}" cy="${n1(hly)}" rx="${n1(w * 0.2)}" ry="${n1(h * (isMolar(cls) ? 0.2 : 0.3))}" transform="rotate(-6 ${n1(hlx)} ${n1(hly)})" fill="${defs.rad('hlTooth', [
      [0, '#ffffff', steel ? 0.7 : 0.62],
      [1, '#ffffff', 0],
    ])}"/>`,
  );

  // Surface lines.
  if (!steel) {
    const line = mix(shade.edge, shade.body, 0.45);
    if (isIncisor(cls) || cls === 'C' || cls === 'pC') {
      const dx = w * 0.17;
      for (const sx of [-1, 1]) {
        inner.push(`<path d="M${n1(sx * dx)} ${n1(h * 0.18)}Q${n1(sx * dx * 1.15)} ${n1(h * 0.55)} ${n1(sx * dx * 0.9)} ${n1(h * 0.9)}" fill="none" stroke="${line}" stroke-opacity="0.22" stroke-width="${n1(Math.max(1.2, w * 0.011))}" stroke-linecap="round"/>`);
      }
    }
    if (isMolar(cls) || cls === 'P1' || cls === 'P2') {
      const nC = buccalCusps(cls, upper);
      if (nC >= 2) {
        for (let i = 1; i < nC; i++) {
          const gx = -w / 2 + (w * i) / nC;
          inner.push(`<path d="M${n1(gx)} ${n1(h * 0.84)}Q${n1(gx + w * 0.01)} ${n1(h * 0.6)} ${n1(gx - w * 0.005)} ${n1(h * 0.4)}" fill="none" stroke="${line}" stroke-opacity="0.5" stroke-width="${n1(Math.max(1.4, w * 0.014))}" stroke-linecap="round"/>`);
        }
      }
      inner.push(`<path d="M${n1(-w * 0.12)} ${n1(h * 0.3)}Q${n1(0)} ${n1(h * 0.45)} ${n1(w * 0.1)} ${n1(h * 0.3)}" fill="none" stroke="${line}" stroke-opacity="0.15" stroke-width="${n1(Math.max(1.2, w * 0.012))}" stroke-linecap="round"/>`);
    }
  }

  // Wear: polished dentine on the edge.
  if (t.wear > 0.15 && t.crown === 'natural') {
    inner.push(`<rect x="${n1(-w * 0.6)}" y="${n1(h * (1 - 0.085 * (0.5 + t.wear)))}" width="${n1(w * 1.2)}" height="${n1(h * 0.14)}" fill="#c9a45f" fill-opacity="${n1(0.5 * t.wear + 0.15)}"/>`);
  }
  // Incisal translucency band (grey-blue) on upper anteriors of natural teeth.
  if (isAnterior(cls) && t.crown === 'natural' && t.wear < 0.5) {
    inner.push(`<rect x="${n1(-w * 0.55)}" y="${n1(h * 0.86)}" width="${n1(w * 1.1)}" height="${n1(h * 0.2)}" fill="${defs.lin('transl', [
      [0, '#a9bcc8', 0],
      [1, '#a9bcc8', 0.28],
    ])}"/>`);
  }
  // Crown margin at the neck: a quiet line.
  if (t.crown === 'crown' || t.crown === 'implantCrown' || t.crown === 'pontic' || t.crown === 'onlay') {
    inner.push(`<path d="M${n1(-w * 0.5)} ${n1(h * 0.1)}Q0 ${n1(h * 0.16)} ${n1(w * 0.5)} ${n1(h * 0.1)}" fill="none" stroke="#b5a080" stroke-opacity="0.45" stroke-width="${n1(Math.max(1.2, w * 0.012))}"/>`);
  }
  if (t.crown === 'implantCrown') {
    // A thin dark line where the crown meets the abutment.
    inner.push(`<path d="M${n1(-w * 0.34)} ${n1(h * 0.02)}L${n1(w * 0.34)} ${n1(h * 0.02)}" stroke="#8d97a1" stroke-opacity="0.5" stroke-width="${n1(Math.max(1.5, w * 0.014))}"/>`);
  }

  // Findings on the surface.
  const spot = cariesSpot(cls, o.key);
  if (t.enamelDefect && t.crown === 'natural') {
    inner.push(`<path d="${blobPath(spot.x * w * 0.5, h * 0.45, w * 0.2, h * 0.16, hashStr(o.key + 'e'))}" fill="${defs.rad('chalk', [
      [0, '#fffdf6', 0.95],
      [1, '#fffdf6', 0],
    ])}"/>`);
    inner.push(`<ellipse cx="${n1(-spot.x * w * 0.3)}" cy="${n1(h * 0.62)}" rx="${n1(w * 0.07)}" ry="${n1(h * 0.05)}" fill="#c99c5e" fill-opacity="0.45"/>`);
  }
  if (t.caries > 0 && t.crown === 'natural') {
    const cx = spot.x * w;
    const cy = h * spot.y;
    const sz = t.caries === 1 ? 0.7 : t.caries === 2 ? 1 : 1.55;
    if (t.caries === 1) {
      inner.push(`<path d="${blobPath(cx, cy, w * 0.19, h * 0.07, hashStr(o.key + 'w'))}" fill="${defs.rad('white', [[0, '#fffdf4', 0.95], [1, '#fffdf4', 0]])}"/>`);
    }
    // grey undermined enamel + brown core
    if (t.caries >= 2) inner.push(`<path d="${blobPath(cx, cy, w * 0.2 * sz, h * 0.13 * sz, hashStr(o.key + 'g'))}" fill="#6f7a86" fill-opacity="0.28"/>`);
    inner.push(`<path d="${blobPath(cx, cy, w * 0.11 * sz, h * 0.08 * sz, hashStr(o.key + 'c'))}" fill="${defs.rad(t.caries === 3 ? 'cariesDeep' : 'cariesMid', t.caries === 3
      ? [[0, '#2e1a0e', 1], [0.6, '#4d2f18', 0.95], [1, '#6e4a26', 0.1]]
      : [[0, '#4d2f18', 0.95], [0.6, '#6e4a26', 0.8], [1, '#8a6a3c', 0.05]])}"/>`);
  }
  if (t.filling && t.crown === 'natural') {
    const posterior = !isAnterior(cls);
    if (t.filling === 'amalgam' && posterior) {
      inner.push(`<path d="${blobPath(0, h * 0.86, w * 0.3, h * 0.1, hashStr(o.key + 'f'))}" fill="${defs.lin('amalgam', [[0, '#a3afbc'], [1, '#6c7886']])}"/>`);
      inner.push(`<path d="${blobPath(-w * 0.06, h * 0.84, w * 0.12, h * 0.025, hashStr(o.key + 'h'))}" fill="#ffffff" fill-opacity="0.55"/>`);
    } else if (t.filling === 'amalgam') {
      inner.push(`<path d="${blobPath(w * 0.3 * (hashStr(o.key) % 2 ? 1 : -1), h * 0.5, w * 0.1, h * 0.17, hashStr(o.key + 'f'))}" fill="${defs.lin('amalgam', [[0, '#a3afbc'], [1, '#6c7886']])}"/>`);
    } else {
      // tooth-coloured filling: a faintly different, slightly opaque patch with a hairline margin
      const fx = posterior ? 0 : w * 0.3 * (hashStr(o.key) % 2 ? 1 : -1);
      const fy = posterior ? h * 0.82 : h * 0.62;
      const fp = blobPath(fx, fy, w * (posterior ? 0.26 : 0.1), h * (posterior ? 0.09 : 0.18), hashStr(o.key + 'f'));
      inner.push(`<path d="${fp}" fill="${mix(shade.body, '#ffffff', 0.5)}" fill-opacity="0.75" stroke="#c3ae85" stroke-opacity="0.55" stroke-width="${n1(Math.max(1.2, w * 0.011))}"/>`);
    }
  }
  if (t.post && t.crown === 'natural') {
    inner.push(`<rect x="${n1(-w * 0.2)}" y="${n1(h * 0.62)}" width="${n1(w * 0.4)}" height="${n1(h * 0.22)}" rx="${n1(w * 0.05)}" fill="#c9cfd5" fill-opacity="0.8"/>`);
  }

  // Plaque / calculus at the neck.
  if (o.calculus > 0.05) {
    const k = o.calculus;
    const r = rng(hashStr(o.key + 'k'));
    const pts: Pt[] = [];
    const steps = 7;
    for (let i = 0; i <= steps; i++) {
      const x = -w * 0.42 + (w * 0.84 * i) / steps;
      pts.push([x, h * (0.07 + k * (0.1 + r() * 0.07))]);
    }
    const dd = `M${n1(-w * 0.45)} ${n1(-h * 0.05)}` + pts.map((p) => `L${n1(p[0])} ${n1(p[1])}`).join('') + `L${n1(w * 0.45)} ${n1(-h * 0.05)}Z`;
    inner.push(`<path d="${dd}" fill="${defs.lin('calc', [[0, '#a98a4f', 0.95], [1, '#c9ac72', 0.82]])}"/>`);
    if (k > 0.45) inner.push(`<path d="${dd}" fill="#5f4a26" fill-opacity="0.18" transform="translate(${n1(w * 0.03)} ${n1(h * 0.012)})"/>`);
  }

  out.push(`<g clip-path="url(#${cid})">${inner.join('')}</g>`);
  // Edge: a very soft definition line, never black.
  out.push(`<path d="${d}" fill="none" stroke="${steel ? '#6e757d' : shade.edge}" stroke-opacity="${steel ? 0.5 : 0.34}" stroke-width="${n1(Math.max(1.4, w * 0.012))}"/>`);

  if (o.aligner) {
    out.push(`<path d="${d}" fill="#dff1fb" fill-opacity="0.16" stroke="#ffffff" stroke-opacity="0.75" stroke-width="${n1(Math.max(2, w * 0.016))}" transform="translate(0 ${n1(h * 0.0)}) scale(1.035 1.03)"/>`);
    out.push(`<path d="M${n1(-w * 0.34)} ${n1(h * 0.24)}Q${n1(-w * 0.1)} ${n1(h * 0.2)} ${n1(w * 0.2)} ${n1(h * 0.27)}" fill="none" stroke="#ffffff" stroke-opacity="0.8" stroke-width="${n1(Math.max(2, w * 0.02))}" stroke-linecap="round"/>`);
    if (!isMolar(cls)) out.push(`<rect x="${n1(-w * 0.12)}" y="${n1(h * 0.42)}" width="${n1(w * 0.24)}" height="${n1(h * 0.17)}" rx="${n1(w * 0.04)}" fill="${mix(shade.body, '#f4f0e4', 0.5)}" stroke="#ffffff" stroke-opacity="0.55" stroke-width="1.4"/>`);
  }
  if (o.bracket) {
    const bw = w * (isMolar(cls) ? 0.5 : 0.34);
    const bh = h * (isMolar(cls) ? 0.16 : 0.24);
    const by = h * 0.46;
    out.push(`<rect x="${n1(-bw / 2)}" y="${n1(by - bh / 2)}" width="${n1(bw)}" height="${n1(bh)}" rx="${n1(bh * 0.2)}" fill="${metal(defs)}" stroke="#6d7680" stroke-opacity="0.55" stroke-width="1.2"/>`);
    out.push(`<rect x="${n1(-bw / 2 + bw * 0.06)}" y="${n1(by - bh * 0.1)}" width="${n1(bw * 0.88)}" height="${n1(bh * 0.2)}" fill="#59626c" fill-opacity="0.7"/>`);
    out.push(`<rect x="${n1(-bw * 0.4)}" y="${n1(by - bh * 0.42)}" width="${n1(bw * 0.8)}" height="${n1(bh * 0.1)}" fill="#ffffff" fill-opacity="0.8"/>`);
  }
  return out.join('');
}

/** Crown top-edge y positions of the unit outline are needed by the gum code: the neck width at y = 0. */
export const neckHalf = (cls: ToothClass, upper: boolean): number => {
  const pts = crownUnit(cls, upper);
  return Math.max(...pts.filter((p) => Math.abs(p[1]) < 0.02).map((p) => Math.abs(p[0])), 0.3);
};
