/**
 * Occlusal (biting-surface) views of the upper and lower arch. The upper arch has the incisors at the top, the lower arch at the
 * bottom, the patient's right on the viewer's left in both. Each tooth is drawn in its own frame (mesio-distal along x, the cheek side
 * towards -y) and placed on the arch model, so spaces, crowding and missing teeth all come out of the same data.
 */
import { Defs, clamp, hashStr, lerp, mix, n1, rng, smooth, wrap, type Pt } from './common';
import { archSlots, dimOf, isAnterior, isIncisor, isMolar, parseFdi, type ArchSlot, type Fdi, type ToothClass } from './anatomy';
import { enamel } from './buccal';
import { shows, type Look, type Resolved, type ToothState } from './state';
import type { ArtLang, Drawing } from './types';

/** Buccolingual depth in mm. */
const BL_UP: Record<ToothClass, number> = { I1: 7, I2: 6, C: 8, P1: 9, P2: 9, M1: 11, M2: 11, M3: 10, pI1: 5, pI2: 4.8, pC: 6, pM1: 8.5, pM2: 9.5 };
const BL_LO: Record<ToothClass, number> = { I1: 5.5, I2: 6, C: 7, P1: 7.5, P2: 8, M1: 10.5, M2: 10, M3: 9.5, pI1: 4, pI2: 4.2, pC: 5, pM1: 7, pM2: 8.8 };

interface OccSpec {
  n: number;
  taper: number;
  skew: number;
}
function specOf(f: Fdi): OccSpec {
  const c = f.cls;
  if (c === 'I1' || c === 'pI1') return { n: 3, taper: f.upper ? 0.62 : 0.8, skew: 0 };
  if (c === 'I2' || c === 'pI2') return { n: 2.8, taper: f.upper ? 0.6 : 0.8, skew: 0 };
  if (c === 'C' || c === 'pC') return { n: 2.3, taper: f.upper ? 0.5 : 0.55, skew: 0 };
  if (c === 'P1' || c === 'P2') return { n: 2.5, taper: f.upper ? 0.88 : 0.85, skew: 0 };
  if (c === 'M3') return { n: 2.6, taper: 0.9, skew: f.upper ? -0.12 : 0.03 };
  return { n: f.upper ? 3.2 : 3.4, taper: 0.96, skew: f.upper ? -0.15 : 0.04 };
}

function outline(f: Fdi, w: number, bl: number): Pt[] {
  const s = specOf(f);
  const pts: Pt[] = [];
  const N = 22;
  for (let k = 0; k < N; k++) {
    const th = (k / N) * Math.PI * 2;
    const c = Math.cos(th);
    const si = Math.sin(th);
    const y = (bl / 2) * Math.sign(si) * Math.pow(Math.abs(si), 2 / s.n);
    const u = y / (bl / 2);
    const fw = lerp(1, s.taper, (u + 1) / 2);
    const x = (w / 2) * Math.sign(c) * Math.pow(Math.abs(c), 2 / s.n) * fw + s.skew * u * (w / 2);
    pts.push([x, y]);
  }
  return pts;
}

interface Cusp {
  x: number;
  y: number;
  r: number;
}
function cuspsOf(f: Fdi): Cusp[] {
  const c = f.cls;
  if (c === 'M1' || c === 'M2' || c === 'pM2' || c === 'pM1') {
    if (f.upper)
      return [
        { x: -0.2, y: -0.2, r: 0.2 },
        { x: 0.22, y: -0.2, r: 0.19 },
        { x: -0.2, y: 0.22, r: 0.2 },
        { x: 0.24, y: 0.2, r: c === 'M2' ? 0.13 : 0.18 },
      ];
    return c === 'M1' || c === 'pM2'
      ? [
          { x: -0.27, y: -0.22, r: 0.17 },
          { x: 0.0, y: -0.27, r: 0.16 },
          { x: 0.28, y: -0.15, r: 0.15 },
          { x: -0.2, y: 0.22, r: 0.17 },
          { x: 0.15, y: 0.24, r: 0.17 },
        ]
      : [
          { x: -0.22, y: -0.22, r: 0.19 },
          { x: 0.22, y: -0.22, r: 0.19 },
          { x: -0.22, y: 0.22, r: 0.19 },
          { x: 0.22, y: 0.22, r: 0.19 },
        ];
  }
  if (c === 'M3')
    return [
      { x: -0.2, y: -0.2, r: 0.2 },
      { x: 0.2, y: -0.2, r: 0.18 },
      { x: 0, y: 0.22, r: 0.2 },
    ];
  if (c === 'P1' || c === 'P2')
    return [
      { x: 0, y: -0.2, r: 0.26 },
      { x: 0, y: 0.22, r: 0.22 },
    ];
  if (c === 'C' || c === 'pC') return [{ x: 0, y: -0.12, r: 0.3 }];
  return [];
}

/** Fissure strokes of a posterior tooth in unit coordinates (fractions of w, bl). */
function fissures(f: Fdi): string[] {
  const c = f.cls;
  const P = (x: number, y: number) => [x, y] as const;
  const path = (pts: ReadonlyArray<readonly [number, number]>) => pts;
  const out: ReadonlyArray<readonly [number, number]>[] = [];
  if (c === 'P1' || c === 'P2') {
    out.push(path([P(-0.34, 0.0), P(-0.18, 0.03), P(0, 0.0), P(0.18, 0.03), P(0.34, 0.0)]));
    out.push(path([P(-0.2, 0.03), P(-0.26, -0.18)]));
    out.push(path([P(0.2, 0.03), P(0.27, 0.2)]));
  } else if (c === 'M1' || c === 'M2' || c === 'pM1' || c === 'pM2') {
    if (f.upper) {
      out.push(path([P(-0.36, -0.02), P(-0.2, 0.03), P(0.0, 0.0), P(0.2, 0.04), P(0.38, 0.0)]));
      out.push(path([P(0.0, 0.0), P(0.04, -0.2), P(0.02, -0.46)]));
      out.push(path([P(-0.02, 0.02), P(-0.12, 0.28), P(-0.1, 0.46)]));
      out.push(path([P(0.2, 0.04), P(0.3, 0.3)]));
    } else {
      out.push(path([P(-0.38, 0.0), P(-0.2, -0.02), P(0.0, 0.01), P(0.2, 0.0), P(0.38, 0.02)]));
      out.push(path([P(-0.12, -0.01), P(-0.14, -0.2), P(-0.1, -0.46)]));
      out.push(path([P(0.12, 0.0), P(0.1, 0.24), P(0.14, 0.46)]));
      out.push(path([P(0.02, 0.0), P(0.06, -0.22), P(0.02, -0.46)]));
    }
  } else if (c === 'M3') {
    out.push(path([P(-0.34, 0.0), P(-0.1, 0.04), P(0.12, -0.02), P(0.34, 0.02)]));
    out.push(path([P(0.0, 0.0), P(0.04, 0.3)]));
    out.push(path([P(0.02, -0.01), P(0.0, -0.4)]));
  } else if (c === 'C' || c === 'pC') {
    out.push(path([P(0, -0.34), P(0.0, -0.08), P(0.02, 0.28)]));
  } else if (isIncisor(c)) {
    out.push(path([P(-0.34, 0.0), P(0, 0.04), P(0.34, 0.0)]));
  }
  return out.map((pts) => smooth(pts as unknown as Pt[], false, 0.5));
}

export interface OccOpts {
  w: number;
  bl: number;
  whiteness: number;
  defs: Defs;
  key: string;
  look: Look;
}

/** One tooth seen from the biting surface, in its own frame (w, bl are px). */
function occTooth(t: ToothState, o: OccOpts): string {
  const f = t.fdi;
  const { w, bl, defs } = o;
  const base = enamel(o.whiteness);
  let body = base.body;
  let rim = mix(base.body, base.cervical, 0.75);
  const crowned = t.crown === 'crown' || t.crown === 'implantCrown' || t.crown === 'pontic' || t.crown === 'veneer' || t.crown === 'onlay';
  if (crowned) {
    const e = enamel(clamp(o.whiteness + 0.28, 0.55, 0.92));
    body = e.body;
    rim = mix(e.body, e.cervical, 0.55);
  } else if (t.crown === 'steel') {
    body = '#c3cad1';
    rim = '#9aa3ac';
  } else if (t.rct) {
    body = mix(body, '#b3a487', 0.3);
    rim = mix(rim, '#9e8a62', 0.3);
  } else if (t.discoloured) {
    body = mix(body, '#c8a86a', 0.3);
  }
  const pts = outline(f, w, bl);
  const d = smooth(pts, true, 0.5);
  const cid = `oc${o.key}`;
  const out: string[] = [];
  out.push(`<clipPath id="${cid}"><path d="${d}"/></clipPath>`);
  const gid = defs.rad(`ot${body.slice(1)}${rim.slice(1)}`, [
    [0, mix(body, '#ffffff', 0.35)],
    [0.55, body],
    [1, rim],
  ], 0.5, 0.5, 0.62);
  out.push(`<path d="${d}" fill="${gid}"/>`);
  const inner: string[] = [];
  const line = mix(base.edge, '#5c4630', 0.4);
  const sw = Math.max(2.4, w * 0.026);
  const pad = (x: number) => x * w;
  const padY = (y: number) => y * bl;
  const posteriorish = !isAnterior(f.cls);
  const polished = crowned || t.crown === 'steel';
  // cusp highlights
  for (const c of cuspsOf(f)) {
    inner.push(
      `<ellipse cx="${n1(pad(c.x))}" cy="${n1(padY(c.y))}" rx="${n1(w * c.r)}" ry="${n1(bl * c.r * 1.05)}" fill="${defs.rad('cuspHl', [
        [0, '#ffffff', 0.55],
        [1, '#ffffff', 0],
      ])}"/>`,
    );
  }
  // cusp valleys (soft shadow between cusps): handled by fissures
  for (const fs of fissures(f)) {
    // fs is a path in unit coordinates: scale by transform
    inner.push(
      `<path d="${fs}" transform="scale(${n1(w)} ${n1(bl)})" fill="none" stroke="${line}" stroke-opacity="${polished ? 0.3 : 0.62}" stroke-width="${n1((sw / Math.min(w, bl)) * 1.2)}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" style="stroke-width:${n1(sw)}px"/>`,
    );
  }
  // marginal ridge shading
  inner.push(
    `<path d="${d}" fill="none" stroke="#6b4e32" stroke-opacity="0.18" stroke-width="${n1(Math.max(3, w * 0.07))}"/>`,
  );
  if (isAnterior(f.cls)) {
    // incisal edge band at the cheek side
    inner.push(`<rect x="${n1(-w)}" y="${n1(-bl * 0.5)}" width="${n1(2 * w)}" height="${n1(bl * 0.28)}" fill="#ffffff" fill-opacity="0.35"/>`);
    inner.push(`<ellipse cx="0" cy="${n1(bl * 0.22)}" rx="${n1(w * 0.22)}" ry="${n1(bl * 0.2)}" fill="#6b4e32" fill-opacity="0.07"/>`);
  }
  // wear facets
  if (t.wear > 0.2 && !crowned) {
    for (const c of cuspsOf(f).length ? cuspsOf(f) : [{ x: 0, y: -0.35, r: 0.3 }]) {
      inner.push(`<ellipse cx="${n1(pad(c.x))}" cy="${n1(padY(c.y))}" rx="${n1(w * c.r * 0.55 * (0.6 + t.wear))}" ry="${n1(bl * c.r * 0.5 * (0.6 + t.wear))}" fill="#cfa55c" fill-opacity="${n1(0.35 + 0.4 * t.wear)}"/>`);
    }
  }
  // caries (dark brown in the grooves) and fillings (grey-blue)
  if (t.caries > 0 && t.crown === 'natural') {
    const sz = t.caries === 1 ? 0.45 : t.caries === 2 ? 0.8 : 1.3;
    const r = rng(hashStr(o.key + 'cc'));
    const cx = posteriorish ? 0 : (r() < 0.5 ? -1 : 1) * w * 0.28;
    const cy = posteriorish ? 0 : bl * 0.1;
    const bw = (posteriorish ? w * 0.2 : w * 0.12) * sz;
    const bh = (posteriorish ? bl * 0.16 : bl * 0.2) * sz;
    const pts2: Pt[] = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const k = 0.8 + r() * 0.4;
      pts2.push([cx + Math.cos(a) * bw * k * (posteriorish ? 1.4 : 1), cy + Math.sin(a) * bh * k]);
    }
    if (t.caries >= 2) inner.push(`<path d="${smooth(pts2.map(([x, y]): Pt => [x * 1.35, y * 1.35]), true)}" fill="#7a7468" fill-opacity="0.3"/>`);
    inner.push(`<path d="${smooth(pts2, true)}" fill="${defs.rad(t.caries === 3 ? 'ocDeep' : 'ocMid', t.caries === 3 ? [[0, '#2a170b', 1], [0.7, '#4a2c15', 0.95], [1, '#6c4824', 0.2]] : [[0, '#46290f', 0.95], [0.7, '#6a4521', 0.85], [1, '#8a6a3c', 0.1]], 0.5, 0.5, 0.5)}"/>`);
  }
  if (t.filling && t.crown === 'natural') {
    const am = t.filling === 'amalgam';
    const r = rng(hashStr(o.key + 'ff'));
    const pts2: Pt[] = [];
    const px = posteriorish ? 0.0 : 0.0;
    const sx = posteriorish ? w * 0.2 : w * 0.14;
    const sy = posteriorish ? bl * 0.22 : bl * 0.14;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const k = 0.85 + r() * 0.3;
      pts2.push([px + Math.cos(a) * sx * k, (posteriorish ? 0 : bl * 0.18) + Math.sin(a) * sy * k]);
    }
    inner.push(`<path d="${smooth(pts2, true)}" fill="${defs.lin(am ? 'amalgamO' : 'compO', am ? [[0, '#9aa8b6'], [1, '#6a7a8b']] : [[0, '#c3d0da'], [1, '#98aab9']])}" stroke="#5c6b7a" stroke-opacity="0.45" stroke-width="1.3"/>`);
    inner.push(`<ellipse cx="${n1(-sx * 0.3)}" cy="${n1(-sy * 0.3 + (posteriorish ? 0 : bl * 0.18))}" rx="${n1(sx * 0.3)}" ry="${n1(sy * 0.16)}" fill="#ffffff" fill-opacity="0.45"/>`);
  }
  if (t.rct && t.crown === 'natural') {
    inner.push(`<ellipse cx="0" cy="${n1(isAnterior(f.cls) ? bl * 0.18 : 0)}" rx="${n1(w * 0.14)}" ry="${n1(bl * 0.11)}" fill="#7e8a96" stroke="#59646f" stroke-opacity="0.5" stroke-width="1.2"/>`);
  }
  if (t.enamelDefect && t.crown === 'natural') {
    inner.push(`<ellipse cx="${n1(w * 0.18)}" cy="${n1(-bl * 0.1)}" rx="${n1(w * 0.14)}" ry="${n1(bl * 0.1)}" fill="#fffdf3" fill-opacity="0.7"/>`);
  }
  if (t.crown === 'implantCrown') {
    inner.push(`<circle cx="0" cy="0" r="${n1(Math.min(w, bl) * 0.1)}" fill="#8d97a1" fill-opacity="0.55"/>`);
  }
  out.push(`<g clip-path="url(#${cid})">${inner.join('')}</g>`);
  out.push(`<path d="${d}" fill="none" stroke="${base.edge}" stroke-opacity="0.36" stroke-width="${n1(Math.max(1.5, w * 0.012))}"/>`);
  return out.join('');
}

const OCC_CROWD: Record<string, { along: number; out: number; rot: number }> = {
  '13': { along: -0.4, out: 2.9, rot: 12 },
  '12': { along: 0.9, out: -2.4, rot: 36 },
  '11': { along: -0.2, out: 0.5, rot: -18 },
  '21': { along: 0.2, out: 0.2, rot: 14 },
  '22': { along: -0.6, out: -2.2, rot: -34 },
  '23': { along: 0.4, out: 2.5, rot: -8 },
  '14': { along: 0, out: 0.5, rot: 14 },
  '24': { along: 0, out: 0.4, rot: -12 },
  '43': { along: 0.4, out: 0.9, rot: -10 },
  '42': { along: -0.3, out: -1.5, rot: 40 },
  '41': { along: 0.3, out: 1.1, rot: -30 },
  '31': { along: -0.3, out: -1.0, rot: 26 },
  '32': { along: 0.4, out: 1.4, rot: -38 },
  '33': { along: -0.4, out: -0.8, rot: 14 },
};

interface PlacedO {
  slot: ArchSlot;
  t: ToothState;
  cx: number;
  cy: number;
  phi: number;
  m: number;
  w: number;
  bl: number;
  nx: number;
  ny: number;
  shown: boolean;
}

function occAlt(upper: boolean, ph: string): { en: string; ar: string } {
  const e = ph === 'before' ? 'before treatment' : ph === 'during' ? 'during treatment' : 'after treatment';
  const a = ph === 'before' ? 'قبل العلاج' : ph === 'during' ? 'أثناء العلاج' : 'بعد العلاج';
  return upper
    ? { en: `Illustration of the biting surfaces of the upper teeth, ${e}`, ar: `رسم لأسطح مضغ الأسنان العلوية، ${a}` }
    : { en: `Illustration of the biting surfaces of the lower teeth, ${e}`, ar: `رسم لأسطح مضغ الأسنان السفلية، ${a}` };
}

export function occlusalDrawing(upper: boolean, res: Resolved, lang: ArtLang): Drawing {
  const W = 1500;
  const H = 1100;
  const defs = new Defs();
  const look = res.look;
  const S = 17.2;
  const order = upper ? res.upperOrder : res.lowerOrder;
  const slots = archSlots(upper, order);
  const cx0 = W / 2;
  const dirY = upper ? 1 : -1;
  const yRef = upper ? 190 : H - 190;
  const c = clamp(look.crowding, 0, 1);
  const placed: PlacedO[] = [];
  const rr = rng(res.seed + (upper ? 5 : 9));
  for (const s of slots) {
    const t = res.teeth.get(s.fdi);
    if (!t || t.bud) continue;
    const f = t.fdi;
    const travel = { x: Math.cos(s.ang), y: Math.sin(s.ang) };
    const side = s.x >= 0 ? 1 : -1;
    // outward normal in mm coordinates
    const nxm = side === 1 ? travel.y : -travel.y;
    const nym = side === 1 ? -travel.x : travel.x;
    const cw = OCC_CROWD[s.fdi];
    let along = 0;
    let outM = 0;
    let rot = t.rotate;
    if (cw && c > 0.02) {
      const j = 0.9 + rr() * 0.2;
      along = cw.along * c * j;
      outM = cw.out * c * j;
      rot += cw.rot * c;
    }
    // spacing: spread outward from the midline
    let sp = 0;
    if (look.spacing > 0.02) sp = side * look.spacing * (0.9 + 0.8 * (f.num - 1)) * 0.9;
    const mx = s.x + travel.x * along + nxm * outM + sp;
    const my = s.y + travel.y * along + nym * outM;
    const sx = cx0 + mx * S;
    const sy = yRef + dirY * my * S;
    const nsx = nxm;
    const nsy = dirY * nym;
    const phi = Math.atan2(nsx, -nsy) + (rot * Math.PI) / 180;
    const tr = { x: travel.x, y: dirY * travel.y };
    const rx = Math.cos(phi);
    const ry = Math.sin(phi);
    const m = rx * tr.x + ry * tr.y >= 0 ? 1 : -1;
    const dim = dimOf(f);
    const wPx = dim.w * S * (t.crown === 'pontic' ? 0.98 : 1);
    const blPx = (upper ? BL_UP : BL_LO)[f.cls] * S;
    placed.push({ slot: s, t, cx: sx, cy: sy, phi, m, w: wPx, bl: blPx, nx: nsx, ny: nsy, shown: shows(t) });
  }

  const body: string[] = [];
  const margin = 36;
  defs.add('sceneClipO', `<clipPath id="sceneClipO"><rect x="${margin}" y="${margin}" width="${W - 2 * margin}" height="${H - 2 * margin}" rx="46" ry="46"/></clipPath>`);
  defs.blur('softBlurO', 6);

  const gum = gumPalette(look.gingiva);
  const inner: string[] = [];
  // cheeks / vestibule
  inner.push(`<rect x="${margin}" y="${margin}" width="${W - 2 * margin}" height="${H - 2 * margin}" fill="${defs.rad('cheek', [[0, '#b25a67'], [1, '#8c3f4d']], 0.5, upper ? 0.45 : 0.55, 0.8)}"/>`);

  // arch polylines
  const byX = placed.slice().sort((a, b) => a.cx - b.cx);
  const outerPts: Pt[] = byX.map((p) => [p.cx + p.nx * (p.bl / 2 + S * 4.6), p.cy + p.ny * (p.bl / 2 + S * 4.6)] as const);
  const innerPts: Pt[] = byX.map((p) => [p.cx - p.nx * (p.bl / 2 + S * 4.2), p.cy - p.ny * (p.bl / 2 + S * 4.2)] as const);
  if (byX.length >= 3) {
    const first = byX[0];
    const last = byX[byX.length - 1];
    // extend the band a little beyond the last tooth
    const extL = (p: PlacedO, sgn: 1 | -1): { o: Pt; i: Pt } => {
      const tx = -p.ny * sgn;
      const ty = p.nx * sgn;
      return {
        o: [p.cx + p.nx * (p.bl / 2 + S * 4.2) + tx * S * 3.5, p.cy + p.ny * (p.bl / 2 + S * 4.2) + ty * S * 3.5],
        i: [p.cx - p.nx * (p.bl / 2 + S * 3.8) + tx * S * 3.5, p.cy - p.ny * (p.bl / 2 + S * 3.8) + ty * S * 3.5],
      };
    };
    const eL = extL(first, upper ? -1 : 1);
    const eR = extL(last, upper ? 1 : -1);
    void eL;
    void eR;
    const band = `${smooth(outerPts, false, 0.5)}L${n1(innerPts[innerPts.length - 1][0])} ${n1(innerPts[innerPts.length - 1][1])}${smooth(innerPts.slice().reverse(), false, 0.5).replace(/^M[^C]*/, '')}Z`;
    // inner area: palate or tongue
    const L0 = innerPts[0];
    const L1 = innerPts[innerPts.length - 1];
    const inside = smooth([...innerPts, [L1[0] - S * 2, L1[1] + dirY * S * 9] as const, [cx0 + S * 9, yRef + dirY * S * 44] as const, [cx0 - S * 9, yRef + dirY * S * 44] as const, [L0[0] + S * 2, L0[1] + dirY * S * 9] as const], true, 0.5);
    if (upper) {
      inner.push(`<path d="${inside}" fill="${defs.lin('palate', [[0, '#eaa7a2'], [0.5, '#df9296'], [1, '#6b2c3a']], 0, yRef, 0, yRef + 780, false)}"/>`);
      inner.push(palateDetail(byX, S, defs, cx0, yRef));
    } else {
      inner.push(`<path d="${inside}" fill="${defs.lin('floorG', [[0, '#e49a9c'], [0.6, '#cf7e86'], [1, '#6b2c3a']], 0, yRef, 0, yRef - 600, false)}"/>`);
      inner.push(tongueDetail(byX, S, defs, cx0, yRef));
    }
    inner.push(`<path d="${band}" fill="${defs.lin(`bandG${look.gingiva}${upper ? 'u' : 'l'}`, [[0, gum.light], [1, gum.mid]], 0, upper ? yRef : yRef - 600, 0, upper ? yRef + 700 : yRef, false)}"/>`);
    inner.push(`<path d="${smooth(outerPts, false, 0.5)}" fill="none" stroke="${gum.dark}" stroke-opacity="0.4" stroke-width="${n1(S * 0.5)}"/>`);
  }
  // gap ridges: a soft mound where a tooth is missing
  for (const p of placed) {
    if (p.shown || p.t.impacted || p.t.fdi.cls === 'M3') continue;
    inner.push(`<ellipse cx="${n1(p.cx)}" cy="${n1(p.cy)}" rx="${n1(p.w * 0.5)}" ry="${n1(p.bl * 0.34)}" transform="rotate(${n1((p.phi * 180) / Math.PI)} ${n1(p.cx)} ${n1(p.cy)})" fill="${defs.rad('ridge', [[0, gum.light], [0.7, gum.mid], [1, gum.dark]], 0.5, 0.5, 0.55)}" fill-opacity="0.8"/>`);
    if (p.t.crown === 'healingCap') inner.push(`<circle cx="${n1(p.cx)}" cy="${n1(p.cy)}" r="${n1(S * 1.15)}" fill="${defs.lin('metalO', [[0, '#eef1f4'], [1, '#8a939d']])}" stroke="#6d7680" stroke-opacity="0.5" stroke-width="1.4"/>`);
  }
  // teeth, from the back to the front so neighbours overlap naturally
  const drawOrder = placed.filter((p) => p.shown).sort((a, b) => b.slot.y - a.slot.y);
  const rim: string[] = [];
  const teeth: string[] = [];
  for (const p of drawOrder) {
    const tf = `translate(${n1(p.cx)} ${n1(p.cy)}) rotate(${n1((p.phi * 180) / Math.PI)}) scale(${p.m} 1)`;
    rim.push(`<path d="${smooth(outline(p.t.fdi, p.w * 1.08, p.bl * 1.1), true, 0.5)}" transform="${tf}" fill="${gum.dark}" fill-opacity="0.55"/>`);
    teeth.push(`<g data-fdi="${p.slot.fdi}" data-layer="${upper ? 'upper' : 'lower'}" transform="${tf}">${occTooth(p.t, { w: p.w, bl: p.bl, whiteness: look.whiteness, defs, key: p.slot.fdi, look })}</g>`);
  }
  inner.push(`<g filter="url(#softBlurO)" opacity="0.7">${rim.join('')}</g>`);
  inner.push(teeth.join(''));
  // calculus on lingual surfaces
  if (look.calculus > 0.05) {
    for (const p of drawOrder) {
      if (!(p.t.fdi.num <= 3 && !upper) && !(p.t.fdi.num >= 6 && upper)) continue;
      const r = rng(hashStr(p.slot.fdi + 'k'));
      let sv = '';
      for (let i = 0; i < 4; i++) {
        const ex = (r() - 0.5) * p.w * 0.8;
        sv += `<ellipse cx="${n1(ex)}" cy="${n1(p.bl * 0.5 + S * 0.15)}" rx="${n1(S * (0.6 + r() * 0.5) * look.calculus)}" ry="${n1(S * 0.38 * (0.6 + look.calculus))}" fill="#b09258" fill-opacity="0.85"/>`;
      }
      inner.push(`<g transform="translate(${n1(p.cx)} ${n1(p.cy)}) rotate(${n1((p.phi * 180) / Math.PI)})">${sv}</g>`);
    }
  }
  // appliances
  inner.push(occAppliance(look, drawOrder, upper, S, defs));
  body.push(`<g clip-path="url(#sceneClipO)">${inner.join('')}</g>`);
  body.push(`<rect x="${margin}" y="${margin}" width="${W - 2 * margin}" height="${H - 2 * margin}" rx="46" ry="46" fill="none" stroke="#c9c4bb" stroke-opacity="0.55" stroke-width="2"/>`);
  const alt = occAlt(upper, res.phase);
  return { svg: wrap({ w: W, h: H, defs, body: body.join(''), lang, bg: '#eceae6', title: lang === 'ar' ? alt.ar : alt.en }), w: W, h: H, alt };
}

function gumPalette(g: Look['gingiva']): { light: string; mid: string; dark: string } {
  switch (g) {
    case 'inflamed':
      return { light: '#df6169', mid: '#c94754', dark: '#a53345' };
    case 'mild':
      return { light: '#f0959a', mid: '#e07d86', dark: '#bf5a68' };
    case 'recession':
      return { light: '#f5aeab', mid: '#e8949a', dark: '#c46a78' };
    default:
      return { light: '#f7b8b1', mid: '#eb9a9b', dark: '#c8707c' };
  }
}

function palateDetail(arch: PlacedO[], S: number, defs: Defs, cx: number, y0: number): string {
  const inc = arch.find((p) => p.slot.fdi === '11' || p.slot.fdi === '21') ?? arch[Math.floor(arch.length / 2)];
  const top = inc.cy + inc.bl * 0.5 + S * 3.2;
  const parts: string[] = [];
  parts.push(`<ellipse cx="${n1(cx)}" cy="${n1(top)}" rx="${n1(S * 0.9)}" ry="${n1(S * 1.3)}" fill="#f2b1ad" stroke="#c97b85" stroke-opacity="0.5" stroke-width="2"/>`);
  for (let i = 0; i < 4; i++) {
    const y = top + S * (3.2 + i * 2.4);
    const half = S * (7.2 + i * 1.6);
    parts.push(`<path d="M${n1(cx - half)} ${n1(y + S * 1.2)}Q${n1(cx - half * 0.4)} ${n1(y - S * 0.2)} ${n1(cx - S * 0.8)} ${n1(y + S * 0.3)}M${n1(cx + half)} ${n1(y + S * 1.2)}Q${n1(cx + half * 0.4)} ${n1(y - S * 0.2)} ${n1(cx + S * 0.8)} ${n1(y + S * 0.3)}" fill="none" stroke="#f5c6c0" stroke-opacity="0.8" stroke-width="${n1(S * 0.55)}" stroke-linecap="round"/>`);
    parts.push(`<path d="M${n1(cx - half)} ${n1(y + S * 1.2 + S * 0.5)}Q${n1(cx - half * 0.4)} ${n1(y + S * 0.3)} ${n1(cx - S * 0.8)} ${n1(y + S * 0.8)}M${n1(cx + half)} ${n1(y + S * 1.2 + S * 0.5)}Q${n1(cx + half * 0.4)} ${n1(y + S * 0.3)} ${n1(cx + S * 0.8)} ${n1(y + S * 0.8)}" fill="none" stroke="#b9626f" stroke-opacity="0.28" stroke-width="${n1(S * 0.4)}" stroke-linecap="round"/>`);
  }
  parts.push(`<path d="M${n1(cx)} ${n1(top + S * 1.6)}L${n1(cx)} ${n1(y0 + S * 40)}" stroke="#c97b85" stroke-opacity="0.35" stroke-width="${n1(S * 0.35)}" stroke-linecap="round"/>`);
  void defs;
  return parts.join('');
}

function tongueDetail(arch: PlacedO[], S: number, defs: Defs, cx: number, y0: number): string {
  const inc = arch.find((p) => p.slot.fdi === '41' || p.slot.fdi === '31') ?? arch[Math.floor(arch.length / 2)];
  const b = inc.cy - inc.bl * 0.5 - S * 5.2;
  const P = (x: number, y: number): Pt => [cx + x * S, b + y * S];
  const pts: Pt[] = [P(0, 0), P(7.5, -1.2), P(12.5, -7), P(13.6, -18), P(13, -30), P(-13, -30), P(-13.6, -18), P(-12.5, -7), P(-7.5, -1.2)];
  const d = smooth(pts, true, 0.5);
  void y0;
  return (
    `<path d="${d}" fill="${defs.rad('tongueG', [[0, '#dc8a90'], [0.7, '#cb7a83'], [1, '#a95a69']], 0.5, 0.3, 0.7)}"/>` +
    `<path d="M${n1(cx)} ${n1(b + S * 2)}L${n1(cx)} ${n1(b - S * 26)}" stroke="#a85a66" stroke-opacity="0.45" stroke-width="${n1(S * 0.4)}" stroke-linecap="round"/>`
  );
}

function occAppliance(look: Look, arch: PlacedO[], upper: boolean, S: number, defs: Defs): string {
  const list = arch.filter((p) => p.slot.fdi[1] <= '7').sort((a, b) => a.cx - b.cx);
  if (list.length < 4) return '';
  void defs;
  if (look.appliance === 'retainer') {
    const ant = list.filter((p) => p.t.fdi.num <= 3);
    if (ant.length < 4) return '';
    const pts: Pt[] = ant.map((p) => [p.cx - p.nx * (p.bl * 0.34), p.cy - p.ny * (p.bl * 0.34)] as const);
    const dd = smooth(pts, false, 0.5);
    return `<path d="${dd}" fill="none" stroke="#7b858f" stroke-width="${n1(S * 0.3)}" stroke-linecap="round"/><path d="${dd}" fill="none" stroke="#e8edf1" stroke-opacity="0.7" stroke-width="${n1(S * 0.1)}" stroke-linecap="round"/>` + pts.map((p) => `<circle cx="${n1(p[0])}" cy="${n1(p[1])}" r="${n1(S * 0.45)}" fill="#cfd5db" stroke="#7b858f" stroke-opacity="0.5"/>`).join('');
  }
  if (look.appliance === 'splint' || look.appliance === 'aligner') {
    const pts: Pt[] = list.map((p) => [p.cx, p.cy] as const);
    const dd = smooth(pts, false, 0.5);
    const wide = look.appliance === 'splint' ? S * 11 : S * 9.5;
    return `<path d="${dd}" fill="none" stroke="#dff1fb" stroke-opacity="${look.appliance === 'splint' ? 0.4 : 0.25}" stroke-width="${n1(wide)}" stroke-linecap="round" stroke-linejoin="round"/><path d="${dd}" fill="none" stroke="#ffffff" stroke-opacity="0.45" stroke-width="${n1(wide * 0.96)}" stroke-dasharray="1 0" stroke-linecap="round" style="mix-blend-mode:screen"/>`.replace(/<path[^>]*mix-blend[^>]*\/>/, '') + (upper ? '' : '');
  }
  if (look.appliance === 'braces') {
    // molar bands and a lingual wire hint
    const mol = list.filter((p) => p.t.fdi.num === 6);
    return mol.map((p) => `<rect x="${n1(p.cx - S * 1.4)}" y="${n1(p.cy - S * 1.1)}" width="${n1(S * 2.8)}" height="${n1(S * 2.2)}" rx="${n1(S * 0.4)}" fill="#c3cad1" fill-opacity="0.8" stroke="#6d7680" stroke-opacity="0.6" transform="rotate(${n1((p.phi * 180) / Math.PI)} ${n1(p.cx)} ${n1(p.cy)})"/>`).join('');
  }
  return '';
}

export const occlusalParsed = parseFdi;
export { isMolar };
