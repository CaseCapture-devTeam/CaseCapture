/**
 * Lateral cephalogram outline and the face-profile silhouette. The ceph is built FROM the numbers: sella and nasion first, then
 * A and B on rays that make exactly SNA and SNB with the nasion-sella line, the mandibular plane at SN-GoGn, the upper incisor at
 * U1-SN and the lower incisor at IMPA. So a specialist who measures the drawing gets the numbers that were passed in.
 * The face looks to the right. y points down, units are millimetres inside, pixels on output.
 */
import { Defs, clamp, n1, smooth, wrap, type Pt } from './common';
import type { ArtInput, ArtLang, Drawing, Phase } from './types';

type V = readonly [number, number];
const rad = (d: number): number => (d * Math.PI) / 180;
const dir = (angDeg: number): V => [Math.cos(rad(angDeg)), Math.sin(rad(angDeg))];
const add = (a: V, b: V, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k];
const rot = (v: V, deg: number): V => {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c];
};

export interface CephNumbers {
  sna: number;
  snb: number;
  u1sn: number;
  impa: number;
  sngogn: number;
  airway: number;
}

export const DEFAULT_CEPH: CephNumbers = { sna: 82, snb: 80, u1sn: 103, impa: 90, sngogn: 32, airway: 11 };

export function cephNumbers(input: ArtInput, phase: Phase): CephNumbers {
  const base = { ...DEFAULT_CEPH, ...(input.look.ceph ?? {}) };
  const order: Phase[] = ['before', 'during', 'after'];
  const upto = order.slice(0, order.indexOf(phase) + 1);
  for (const p of upto) Object.assign(base, input.look.cephChange?.[p] ?? {});
  return base;
}

export interface CephPoints {
  S: V;
  N: V;
  A: V;
  B: V;
  Go: V;
  Gn: V;
  Pog: V;
  Co: V;
  ANS: V;
  PNS: V;
  Ba: V;
  U1tip: V;
  U1apex: V;
  L1tip: V;
  L1apex: V;
  Or: V;
  dSN: V;
  dMP: V;
}

/** The hard-tissue landmarks, in millimetres with S at the origin. */
export function cephPoints(c: CephNumbers): CephPoints {
  const S: V = [0, 0];
  const dSN = dir(-7); // sella to nasion, rising a little towards the front
  const N = add(S, dSN, 71);
  const u: V = [-dSN[0], -dSN[1]];
  const A = add(N, rot(u, -c.sna), 65);
  const B = add(N, rot(u, -c.snb), 112);
  const Pog: V = add(B, [4, 9]);
  const Gn: V = add(B, [3, 21]);
  const beta = -7 + c.sngogn;
  const dMP = dir(beta);
  const Go = add(Gn, dMP, -76);
  const rr = dir(-98 - (c.sngogn - 32) * 0.25);
  const Co = add(Go, rr, 56);
  const ANS: V = add(A, [3, -11]);
  const PNS: V = add(ANS, [-50, 1.5]);
  const Ba: V = [-36, 30];
  const U1tip: V = add(A, [0.5, 27]);
  const dU = dir(-7 + 180 - c.u1sn);
  const U1apex = add(U1tip, dU, -23);
  const L1tip: V = add(B, [2.5, -15]);
  const dL = dir(beta - 180 + c.impa);
  const L1apex = add(L1tip, dL, -21);
  const Or: V = add(N, [-6, 18]);
  return { S, N, A, B, Go, Gn, Pog, Co, ANS, PNS, Ba, U1tip, U1apex, L1tip, L1apex, Or, dSN, dMP };
}

const toothOutline = (tip: V, apex: V, w: number): string => {
  const ax: V = [tip[0] - apex[0], tip[1] - apex[1]];
  const len = Math.hypot(ax[0], ax[1]);
  const d: V = [ax[0] / len, ax[1] / len];
  const nrm: V = [-d[1], d[0]];
  const p = (t: number, s: number): Pt => [apex[0] + d[0] * len * t + nrm[0] * s, apex[1] + d[1] * len * t + nrm[1] * s];
  const pts: Pt[] = [p(0, 0), p(0.12, -w * 0.28), p(0.5, -w * 0.5), p(0.62, -w * 0.5), p(0.86, -w * 0.5), p(1, -w * 0.38), p(1, w * 0.38), p(0.86, w * 0.5), p(0.62, w * 0.5), p(0.5, w * 0.5), p(0.12, w * 0.28)];
  return smooth(pts, true, 0.5);
};

const molarOutline = (c: V, upper: boolean, along: V): string => {
  // crown plus roots, centred on the occlusal plane at c
  const n: V = [-along[1], along[0]];
  const s = upper ? -1 : 1; // roots go away from the occlusal plane
  const q = (a: number, b: number): Pt => [c[0] + along[0] * a + n[0] * b * s * -1, c[1] + along[1] * a + n[1] * b * s * -1];
  const pts: Pt[] = [q(-5.5, 0), q(-5.8, 5), q(-4, 8), q(-1, 6.5), q(1, 8.2), q(4, 7.5), q(5.8, 5), q(5.5, 0)];
  const crown = smooth(pts, true, 0.5);
  const roots = upper ? [-3.6, 0, 3.8] : [-3, 3];
  const rp = roots.map((x) => `M${n1(q(x - 2, 7).join(' ').split(' ')[0] as unknown as number)}`).length;
  void rp;
  let r = '';
  for (const x of roots) {
    const a = q(x - 2.1, 7);
    const b = q(x + 2.1, 7);
    const t = q(x * 1.35, 17);
    r += `M${n1(a[0])} ${n1(a[1])}Q${n1(t[0] - along[0])} ${n1(t[1] - along[1])} ${n1(t[0])} ${n1(t[1])}Q${n1(t[0] + along[0])} ${n1(t[1] + along[1])} ${n1(b[0])} ${n1(b[1])}`;
  }
  return crown + r;
};

function altC(kind: 'ceph' | 'profile', ph: string): { en: string; ar: string } {
  const e = ph === 'before' ? 'before treatment' : ph === 'during' ? 'during treatment' : 'after treatment';
  const a = ph === 'before' ? 'قبل العلاج' : ph === 'during' ? 'أثناء العلاج' : 'بعد العلاج';
  return kind === 'ceph'
    ? { en: `Illustration of a lateral cephalometric tracing, ${e}`, ar: `رسم لتحليل أشعة سيفالومترية جانبية، ${a}` }
    : { en: `Illustration of a side profile of the face, ${e}`, ar: `رسم لمنظر جانبي للوجه، ${a}` };
}

export function cephDrawing(input: ArtInput, phase: Phase, lang: ArtLang): Drawing {
  const W = 1200;
  const H = 1100;
  const defs = new Defs();
  const c = cephNumbers(input, phase);
  const P = cephPoints(c);
  const K = 3.95;
  const ox = 565;
  const oy = 528;
  const X = (v: V): Pt => [ox + v[0] * K, oy + v[1] * K];
  const pt = (v: V): string => `${n1(X(v)[0])} ${n1(X(v)[1])}`;
  const line = (pts: V[], closed = false, tension = 0.5): string => smooth(pts.map((p) => X(p)), closed, tension);
  const body: string[] = [];
  body.push(`<rect width="${W}" height="${H}" fill="#0c0f12"/>`);
  body.push(`<rect x="36" y="36" width="${W - 72}" height="${H - 72}" rx="36" fill="${defs.rad('cephbg', [[0, '#1b2128'], [1, '#0c0f12']], 0.5, 0.45, 0.7)}"/>`);
  const ink = '#e9eef2';
  const dim = '#8e9aa5';
  const ln = (w: number, col = ink, op = 0.9) => `stroke="${col}" stroke-opacity="${op}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;
  const st = (w: number, col = ink, op = 0.9) => `fill="none" stroke="${col}" stroke-opacity="${op}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;

  // skull vault
  const vault: V[] = [P.N, [74, -19], [72, -45], [60, -80], [30, -104], [-8, -115], [-50, -102], [-82, -62], [-95, -18], [-92, 22], [-80, 42]];
  body.push(`<path d="${line(vault, false)}" ${st(3, ink, 0.75)}/>`);
  // inner table
  body.push(`<path d="${line([[66, -22], [64, -46], [52, -76], [26, -97], [-8, -107], [-46, -94], [-76, -58], [-87, -18], [-84, 20]], false)}" ${st(2, dim, 0.5)}/>`);
  // cranial base: sphenoid roof to nasion, sella turcica, clivus
  body.push(`<path d="${line([P.N, [58, -6.5], [40, -4.5], [24, -3], [12, -3], [6, -4]], false)}" ${st(3)}/>`);
  body.push(`<path d="${line([[6, -4], [3, 4], [-3, 5.5], [-8, 0], [-9, -9]], false)}" ${st(2.6)}/>`);
  body.push(`<path d="${line([[-5, 6], [-20, 18], P.Ba, [-48, 32], [-72, 25]], false)}" ${st(2.6)}/>`);
  // orbit, pterygomaxillary fissure
  body.push(`<path d="${line([[40, -6], [52, 8], [64, 12], [72, 6], [68, -8]], false)}" ${st(2.4, dim, 0.8)}/>`);
  body.push(`<path d="${line([[18, 6], [22, 22], [26, 32], [22, 18]], true)}" ${st(2.2, dim, 0.8)}/>`);
  // maxilla: nasal floor, palate, anterior contour, alveolar process
  const pr: V = add(P.A, [2.5, 11]);
  body.push(`<path d="${line([P.PNS, [P.ANS[0] - 25, P.ANS[1] + 0.5], P.ANS], false)}" ${st(3)}/>`);
  body.push(`<path d="${line([[P.PNS[0] + 2, P.PNS[1] + 8], [P.ANS[0] - 24, P.ANS[1] + 9], [P.ANS[0] - 4, P.ANS[1] + 10], pr], false)}" ${st(2.4, ink, 0.8)}/>`);
  body.push(`<path d="${line([P.ANS, add(P.ANS, [0, 4]), P.A, pr], false)}" ${st(3)}/>`);
  // pterygoid and soft palate
  body.push(`<path d="${line([P.PNS, add(P.PNS, [-2, 14]), add(P.PNS, [-5, 28])], false)}" ${st(2.2, dim, 0.8)}/>`);
  // upper and lower incisors
  const tw = 8.5;
  body.push(`<path d="${smooth(toothOutlinePts(P.U1tip, P.U1apex, tw).map(X), true, 0.5)}" fill="#ffffff" fill-opacity="0.08" ${ln(2.8)}/>`);
  body.push(`<path d="${smooth(toothOutlinePts(P.L1tip, P.L1apex, 5.5).map(X), true, 0.5)}" fill="#ffffff" fill-opacity="0.08" ${ln(2.8)}/>`);
  // occlusal plane and molars
  const mid: V = [(P.U1tip[0] + P.L1tip[0]) / 2, (P.U1tip[1] + P.L1tip[1]) / 2 + 0.5];
  const along: V = dir(180 + 6);
  const m6: V = add(mid, along, 30);
  const m6x = X(m6);
  void m6x;
  const mol = (upper: boolean) => {
    const cc = X(m6);
    const a: V = [along[0], along[1]];
    return `<path d="${molarOutline(cc as unknown as V, upper, a).replace(/./g, (m) => m)}" transform="scale(1)" ${st(2.6)}/>`;
  };
  void mol;
  body.push(molarPath(X, m6, true, along) + molarPath(X, m6, false, along));
  body.push(`<path d="M${pt(add(mid, along, -4))}L${pt(add(mid, along, 46))}" ${st(1.6, dim, 0.6)} stroke-dasharray="6 6"/>`);
  // mandible: ramus, angle, inferior border, symphysis
  const coH: V = P.Co;
  body.push(`<ellipse cx="${n1(X(coH)[0])}" cy="${n1(X(coH)[1])}" rx="${n1(5.2 * K)}" ry="${n1(3.4 * K)}" transform="rotate(-20 ${n1(X(coH)[0])} ${n1(X(coH)[1])})" ${st(3)}/>`);
  const cor: V = add(P.Co, [14, 8]);
  const notch: V = add(P.Co, [8, 2]);
  const ant: V = add(P.Go, rot([0, -1], 0), 28);
  body.push(`<path d="${line([add(P.Co, [-3, 2]), add(P.Co, [-5, 18]), add(P.Go, [-1.5, -14]), add(P.Go, [-3.5, -3]), add(P.Go, [-1, 3]), add(P.Go, [6, 4.5])], false)}" ${st(3.2)}/>`);
  const inf: V[] = [add(P.Go, [6, 4.5]), add(P.Go, [P.Gn[0] * 0 + 32, (P.Gn[1] - P.Go[1]) * 0.45 + 3]), add(P.Gn, [-22, 1.5]), add(P.Gn, [-8, 2.5]), P.Gn];
  body.push(`<path d="${line(inf, false)}" ${st(3.2)}/>`);
  body.push(`<path d="${line([P.Gn, add(P.Gn, [3.2, -4.5]), add(P.Pog, [2.2, 0]), P.B, add(P.B, [0.8, -7]), add(P.L1tip, [-0.5, 1.5])], false)}" ${st(3.2)}/>`);
  // inner symphysis and canal
  body.push(`<path d="${line([add(P.Gn, [-3, -3.5]), add(P.Pog, [-4.5, 0]), add(P.B, [-4, -4])], false)}" ${st(2, dim, 0.7)}/>`);
  body.push(`<path d="${line([add(P.Co, [-4, 22]), add(P.Go, [-3, -2]), add(P.Go, [14, 9]), add(P.Go, [28, 7])], false)}" ${st(1.8, dim, 0.6)} stroke-dasharray="3 5"/>`);
  // ramus anterior border / coronoid
  body.push(`<path d="${line([add(P.Co, [4, 4]), notch, add(cor, [-2, -2]), add(cor, [1, 14]), add(P.Go, [24, -4]), add(mid, along, 44)], false)}" ${st(2.8)}/>`);
  void ant;
  // airway: soft palate, tongue, posterior pharyngeal wall
  const ppw = P.PNS[0] - 30 - c.airway;
  const sp: V[] = [add(P.PNS, [0, 6]), add(P.PNS, [-6, 16]), add(P.PNS, [-12, 28]), add(P.PNS, [-13, 36])];
  body.push(`<path d="${line(sp, false)}" ${st(2.4)}/>`);
  const tongue: V[] = [add(P.L1tip, [-3, 3]), add(mid, [-6, 8]), [P.PNS[0] - 22, P.PNS[1] + 38], [ppw + c.airway + 8, 62], [ppw + c.airway + 5, 88]];
  body.push(`<path d="${line(tongue, false)}" ${st(2.4, ink, 0.75)}/>`);
  body.push(`<path d="${line([[ppw, 4], [ppw - 1.5, 30], [ppw + 0.5, 62], [ppw + 1.5, 94], [ppw - 1, 112]], false)}" ${st(2.6)}/>`);
  body.push(`<path d="${line([[ppw, 4], [ppw - 1.5, 30], [ppw + 0.5, 62], [ppw + 1.5, 94], [ppw - 1, 112]].map((p) => [p[0] + 0, p[1]] as unknown as V), false)}" ${st(0.1, ink, 0)}/>`);
  // cervical vertebrae
  for (let i = 0; i < 4; i++) {
    const y0 = 44 + i * 19;
    const xL = ppw - 22 - i * 1.5;
    body.push(`<path d="${line([[xL, y0], [xL + 16, y0 - 1], [xL + 17, y0 + 15], [xL + 1, y0 + 16]], true, 0.3)}" ${st(2.2, dim, 0.75)}/>`);
  }
  // soft-tissue profile
  const SN = add(P.A, [14.5, -2]);
  const Pn: V = add(P.N, [25, 41]);
  const Ls: V = add(P.U1tip, [11.5, -9]);
  const stoU: V = add(P.U1tip, [6, 1.5]);
  const Li: V = add(P.L1tip, [11, -1]);
  const sulcus: V = add(P.B, [9.5, -1]);
  const softPog: V = add(P.Pog, [10.5, 0]);
  const Me: V = add(P.Gn, [7, 5]);
  const soft: V[] = [add(P.N, [4.5, -26]), add(P.N, [4, -6]), add(P.N, [2.5, 3]), add(P.N, [9, 15]), Pn, add(Pn, [-3, 5]), SN, add(SN, [2.5, 3]), Ls, add(Ls, [-2.5, 3]), stoU, add(Li, [-0.5, -3]), Li, add(Li, [-2, 5]), sulcus, add(softPog, [-1, -4]), softPog, add(softPog, [-3, 12]), Me];
  body.push(`<path d="${line(soft, false)}" ${st(3, '#f2d9c8', 0.85)}/>`);
  body.push(`<path d="${line([Me, add(Me, [-22, 4]), add(Me, [-52, 18]), add(Me, [-70, 32])], false)}" ${st(2.4, '#f2d9c8', 0.6)}/>`);
  // reference lines and landmarks
  const dash = 'stroke-dasharray="9 7"';
  body.push(`<path d="M${pt(P.S)}L${pt(P.N)}" ${st(1.8, '#ffffff', 0.55)} ${dash}/>`);
  body.push(`<path d="M${pt(P.N)}L${pt(P.A)}" ${st(1.8, '#6fd0f0', 0.85)} ${dash}/>`);
  body.push(`<path d="M${pt(P.N)}L${pt(P.B)}" ${st(1.8, '#f4b25c', 0.85)} ${dash}/>`);
  body.push(`<path d="M${pt(add(P.Go, P.dMP, -8))}L${pt(add(P.Gn, P.dMP, 6))}" ${st(1.8, '#9be28b', 0.8)} ${dash}/>`);
  const lm = (v: V, label: string, dx: number, dy: number) =>
    `<circle cx="${n1(X(v)[0])}" cy="${n1(X(v)[1])}" r="5" fill="#ffd36a" stroke="#0c0f12" stroke-width="1.5"/><text x="${n1(X(v)[0] + dx)}" y="${n1(X(v)[1] + dy)}" font-family="system-ui,Segoe UI,Arial,sans-serif" font-size="22" fill="#ffd36a" opacity="0.95">${label}</text>`;
  body.push(lm(P.S, 'S', -26, -10) + lm(P.N, 'N', 10, -8) + lm(P.A, 'A', 12, 8) + lm(P.B, 'B', 12, 8) + lm(P.Go, 'Go', -42, 18) + lm(P.Gn, 'Gn', 8, 28) + lm(P.ANS, 'ANS', 10, -8) + lm(P.PNS, 'PNS', -48, -8));
  // numbers (kept as plain values)
  const ANB = Math.round((c.sna - c.snb) * 10) / 10;
  const rows = [`SNA ${c.sna}°`, `SNB ${c.snb}°`, `ANB ${ANB}°`, `U1-SN ${c.u1sn}°`, `IMPA ${c.impa}°`, `SN-GoGn ${c.sngogn}°`];
  body.push(
    rows
      .map((r, i) => `<text x="76" y="${96 + i * 30}" font-family="system-ui,Segoe UI,Arial,sans-serif" font-size="23" fill="#b8c4cf" direction="ltr">${r}</text>`)
      .join(''),
  );
  const alt = altC('ceph', phase);
  return { svg: wrap({ w: W, h: H, defs, body: body.join(''), lang, bg: '#0c0f12', dark: true, title: lang === 'ar' ? alt.ar : alt.en }), w: W, h: H, alt };
}

function toothOutlinePts(tip: V, apex: V, w: number): V[] {
  const ax: V = [tip[0] - apex[0], tip[1] - apex[1]];
  const len = Math.hypot(ax[0], ax[1]);
  const d: V = [ax[0] / len, ax[1] / len];
  const nrm: V = [-d[1], d[0]];
  const p = (t: number, s: number): V => [apex[0] + d[0] * len * t + nrm[0] * s, apex[1] + d[1] * len * t + nrm[1] * s];
  return [p(0, 0), p(0.14, -w * 0.28), p(0.5, -w * 0.46), p(0.7, -w * 0.5), p(0.9, -w * 0.46), p(1, -w * 0.3), p(1, w * 0.3), p(0.9, w * 0.46), p(0.7, w * 0.5), p(0.5, w * 0.46), p(0.14, w * 0.28)];
}

function molarPath(X: (v: V) => Pt, c: V, upper: boolean, along: V): string {
  const n: V = [-along[1], along[0]];
  const s = upper ? 1 : -1;
  const up: V = [n[0] * -s, n[1] * -s];
  // choose the normal that points away from the occlusal plane for roots (up for the upper molar)
  const rootDir: V = [up[1] > 0 ? -up[0] : up[0], up[1] > 0 ? -up[1] : up[1]];
  const away: V = upper ? [rootDir[0], -Math.abs(rootDir[1])] : [-rootDir[0], Math.abs(rootDir[1])];
  const q = (a: number, b: number): V => [c[0] + along[0] * a + away[0] * b, c[1] + along[1] * a + away[1] * b];
  const crown = smooth([q(-5.5, 0.5), q(-5.8, 5.5), q(-3.8, 8), q(-1, 6.6), q(1.2, 8.2), q(4, 7.5), q(5.8, 5.5), q(5.5, 0.5)].map(X), true, 0.5);
  let roots = '';
  const rs = upper ? [-3.6, 0, 3.8] : [-3, 3];
  for (const x of rs) {
    const a = X(q(x - 2.2, 7.5));
    const b = X(q(x + 2.2, 7.5));
    const t = X(q(x * 1.25, 19));
    roots += `M${n1(a[0])} ${n1(a[1])}Q${n1((a[0] + t[0]) / 2 - 3)} ${n1((a[1] + t[1]) / 2)} ${n1(t[0])} ${n1(t[1])}Q${n1((b[0] + t[0]) / 2 + 3)} ${n1((b[1] + t[1]) / 2)} ${n1(b[0])} ${n1(b[1])}`;
  }
  return `<path d="${crown}${roots}" fill="#ffffff" fill-opacity="0.06" stroke="#e9eef2" stroke-opacity="0.9" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`;
}

// ------------------------------------------------------------------ face profile

export function profileDrawing(input: ArtInput, phase: Phase, lang: ArtLang): Drawing {
  const W = 1000;
  const H = 1300;
  const defs = new Defs();
  const look = input.look;
  const c = cephNumbers(input, phase);
  const anb = look.ceph ? c.sna - c.snb : look.face?.profile === 'convex' ? 6 : look.face?.profile === 'concave' ? -3 : 2;
  const mand = look.face?.mandible ?? 'normal';
  // lip and chin offsets from the straight profile
  let chinX: number;
  let upperLip: number;
  if (look.face) {
    chinX = look.face.profile === 'convex' ? -13 : look.face.profile === 'concave' ? 12 : 0;
    upperLip = look.face.profile === 'convex' ? 5 : look.face.profile === 'concave' ? -5 : 0;
    if (mand === 'retrognathic') chinX -= 6;
    if (mand === 'prognathic') chinX += 8;
  } else {
    chinX = -(anb - 2) * 2.2;
    upperLip = (anb - 2) * 0.9;
  }
  // after treatment: the profile improves a little if the plan moves the jaws
  const k = 4.4;
  const ox = 640;
  const oy = 150;
  const Pt_ = (x: number, y: number): Pt => [ox + x * k, oy + y * k];
  const pts: Pt[] = [
    Pt_(-8, 0),
    Pt_(2, 8),
    Pt_(7, 30),
    Pt_(8.5, 44),
    Pt_(5.5, 52),
    Pt_(10.5, 60),
    Pt_(16, 70),
    Pt_(28, 78),
    Pt_(34, 84),
    Pt_(31, 92),
    Pt_(24, 95),
    Pt_(21 + upperLip * 0.2, 99),
    Pt_(19 + upperLip, 104),
    Pt_(21 + upperLip, 111),
    Pt_(18 + upperLip * 0.8, 117),
    Pt_(21 + upperLip * 0.4, 122),
    Pt_(19 + upperLip * 0.3 + chinX * 0.15, 128),
    Pt_(15 + chinX * 0.5, 133),
    Pt_(15 + chinX, 142),
    Pt_(18 + chinX, 154),
    Pt_(15 + chinX * 0.9, 163),
    Pt_(5 + chinX * 0.5, 168),
    Pt_(-12, 172),
    Pt_(-22, 182),
  ];
  const pathFront = smooth(pts, false, 0.5);
  const backPts: Pt[] = [Pt_(-22, 182), Pt_(-24, 200), Pt_(-26, 230)];
  const shape = `${pathFront}${smooth(backPts, false, 0.5).replace(/^M[^C]*/, 'L' + n1(backPts[0][0]) + ' ' + n1(backPts[0][1]))}L${n1(Pt_(-120, 230)[0])} ${n1(Pt_(-120, 230)[1])}${smooth([Pt_(-120, 230), Pt_(-104, 180), Pt_(-124, 130), Pt_(-134, 80), Pt_(-118, 28), Pt_(-80, -6), Pt_(-30, -15), Pt_(-8, 0)], false, 0.5).replace(/^M[^C]*/, '')}Z`;
  const body: string[] = [];
  body.push(`<rect x="36" y="36" width="${W - 72}" height="${H - 72}" rx="40" fill="${defs.lin('pbg', [[0, '#f3f1ed'], [1, '#e6e3de']])}"/>`);
  const skin = defs.lin('pskin', [[0, '#dfbfa8'], [0.55, '#ebd0bb'], [1, '#f2dccb']], 0, 0, 1, 0);
  body.push(`<path d="${shape}" fill="${skin}"/>`);
  // hair line / top hint
  body.push(`<path d="${smooth([Pt_(-8, 0), Pt_(-30, -15), Pt_(-80, -6), Pt_(-118, 28), Pt_(-134, 80), Pt_(-128, 112), Pt_(-100, 60), Pt_(-60, 34), Pt_(-22, 26), Pt_(0, 14)], true, 0.5)}" fill="#8e7b6a" fill-opacity="0.8"/>`);
  // soft shading and features without detail: ear, eyebrow-less, nostril, lip line
  body.push(`<ellipse cx="${n1(ox - 70)}" cy="${n1(oy + 82 * k)}" rx="26" ry="58" fill="#d6b49c" stroke="#c19c85" stroke-opacity="0.6" stroke-width="3"/>`);
  const nostril = Pt_(26, 86);
  body.push(`<path d="M${n1(nostril[0] - 20)} ${n1(nostril[1])}Q${n1(nostril[0] - 6)} ${n1(nostril[1] + 14)} ${n1(nostril[0] + 8)} ${n1(nostril[1] + 3)}" fill="none" stroke="#b58f7a" stroke-opacity="0.7" stroke-width="4" stroke-linecap="round"/>`);
  const sto = Pt_(15 + upperLip * 0.6, 108);
  body.push(`<path d="M${n1(sto[0])} ${n1(sto[1])}Q${n1(sto[0] - 60)} ${n1(sto[1] + 6)} ${n1(sto[0] - 110)} ${n1(sto[1] - 4)}" fill="none" stroke="#b07a74" stroke-opacity="0.75" stroke-width="5" stroke-linecap="round"/>`);
  const lipsA = Pt_(20 + upperLip, 104);
  const lipsB = Pt_(20 + upperLip * 0.9, 116);
  body.push(`<path d="M${n1(lipsA[0])} ${n1(lipsA[1])}Q${n1(lipsA[0] - 20)} ${n1(lipsA[1] + 4)} ${n1(sto[0])} ${n1(sto[1])}Q${n1(lipsB[0] - 20)} ${n1(lipsB[1] - 6)} ${n1(lipsB[0])} ${n1(lipsB[1])}" fill="#c98a86" fill-opacity="0.7"/>`);
  // the profile line
  body.push(`<path d="${pathFront}" fill="none" stroke="#9a7a66" stroke-opacity="0.85" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`);
  // neck
  const neckD = `M${n1(ox - 22 * 0 - 12 * k)} ${n1(oy + 172 * k)}Q${n1(ox - 90)} ${n1(oy + 186 * k)} ${n1(ox - 160)} ${n1(oy + 200 * k)}`;
  body.push(`<path d="${neckD}" fill="none" stroke="#c9a892" stroke-opacity="0.5" stroke-width="4" stroke-linecap="round"/>`);
  const alt = altC('profile', phase);
  return { svg: wrap({ w: W, h: H, defs, body: body.join(''), lang, bg: '#eceae6', title: lang === 'ar' ? alt.ar : alt.en }), w: W, h: H, alt };
}

void clamp;
void toothOutline;
void molarOutline;
