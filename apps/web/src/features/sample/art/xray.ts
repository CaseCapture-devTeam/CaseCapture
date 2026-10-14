/**
 * Radiograph-style drawings: panoramic, periapical and bitewing. Greyscale, soft, plausible: enamel brightest, then dentine, the
 * pulp and canals dark, metal and root fillings white, caries and lesions as dark areas. The same chart as the photos drives them.
 */
import { Defs, clamp, hashStr, lerp, n1, rng, smooth, wrap, type Pt } from './common';
import { archOrder, crownPath, dimOf, parseFdi, type Fdi, type ToothClass } from './anatomy';
import { shows, type Resolved, type ToothState } from './state';
import type { ArtLang, Drawing } from './types';

// ------------------------------------------------------------------ one tooth

interface RootSpec {
  dx: number;
  w: number;
  len: number;
  bend: number;
}

function rootsOf(f: Fdi, resorbing: boolean): RootSpec[] {
  const c: ToothClass = f.cls;
  const splay = c.startsWith('p') ? 1.5 : 1;
  const r = resorbing ? 0.55 : 1;
  if (c === 'pM1' || c === 'pM2') {
    return [
      { dx: -0.3 * splay, w: 0.3, len: r, bend: -0.2 },
      { dx: 0.3 * splay, w: 0.3, len: r, bend: 0.2 },
    ];
  }
  if (f.upper && (c === 'M1' || c === 'M2' || c === 'M3')) {
    return [
      { dx: -0.3, w: 0.26, len: 0.9, bend: -0.12 },
      { dx: 0.3, w: 0.26, len: 0.9, bend: 0.12 },
      { dx: 0, w: 0.3, len: 1, bend: 0.02 },
    ];
  }
  if (!f.upper && (c === 'M1' || c === 'M2' || c === 'M3')) {
    return [
      { dx: -0.24, w: 0.38, len: 1, bend: -0.06 },
      { dx: 0.24, w: 0.38, len: 0.95, bend: 0.08 },
    ];
  }
  if (c === 'P1' && f.upper) {
    return [
      { dx: -0.15, w: 0.32, len: 0.95, bend: -0.06 },
      { dx: 0.15, w: 0.32, len: 0.9, bend: 0.06 },
    ];
  }
  return [{ dx: 0, w: c === 'C' || c === 'pC' ? 0.64 : 0.72, len: r, bend: 0.07 }];
}

const rootPath = (rs: RootSpec, w: number, L: number): string => {
  const x0 = rs.dx * w;
  const hw = (rs.w * w) / 2;
  const len = L * rs.len;
  const b = rs.bend * w;
  const pts: Pt[] = [
    [x0 - hw, -L * 0.02],
    [x0 - hw * 0.98 + b * 0.3, len * 0.3],
    [x0 - hw * 0.78 + b * 0.7, len * 0.62],
    [x0 - hw * 0.3 + b * 0.95, len * 0.9],
    [x0 + b, len],
    [x0 + hw * 0.3 + b * 0.95, len * 0.9],
    [x0 + hw * 0.78 + b * 0.7, len * 0.62],
    [x0 + hw * 0.98 + b * 0.3, len * 0.3],
    [x0 + hw, -L * 0.02],
  ];
  return smooth(pts, true, 0.5);
};

export interface XOpts {
  w: number;
  crownH: number;
  rootL: number;
  defs: Defs;
  key: string;
  /** Show the periodontal ligament / lamina dura lines (periapical detail). */
  detail: boolean;
  /** Extra brightness 0..1 for printing contrast. */
  hue?: number;
}

const G = (v: number): string => {
  const h = clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${h}${h}${h}`;
};

/** A tooth for the X-ray, local frame: neck centre at 0,0; the crown towards -y, the root towards +y. */
export function xrayTooth(t: ToothState, o: XOpts): string {
  const f = t.fdi;
  const { w, crownH, rootL, defs } = o;
  const out: string[] = [];
  const crowned = t.crown === 'crown' || t.crown === 'implantCrown' || t.crown === 'pontic' || t.crown === 'steel' || t.crown === 'onlay';
  const cd = crownPath(f.cls, true, w, crownH, { wear: t.wear * 0.6 });
  const cid = `xc${o.key}`;
  const dentin = defs.lin('xDentin', [[0, '#b9b9b9'], [1, '#9c9c9c']]);
  const enam = '#f1f1f1';
  const resorb = !f.primary ? false : true;
  const roots = rootsOf(f, resorb && !!t.fdi.primary && false);
  const implantPost = t.implant && (t.crown === 'implantCrown' || t.crown === 'healingCap' || t.crown === 'natural');

  // root(s)
  if (implantPost) {
    out.push(implantSvg(w, rootL, defs));
  } else if (t.crown !== 'pontic') {
    for (const rs of roots) {
      const rd = rootPath(rs, w, rootL);
      // dark ligament space, bright lamina dura around it
      if (o.detail) {
        out.push(`<path d="${rd}" fill="none" stroke="#bdbdbd" stroke-opacity="0.8" stroke-width="${n1(w * 0.075)}" stroke-linejoin="round"/>`);
        out.push(`<path d="${rd}" fill="none" stroke="#262626" stroke-opacity="0.95" stroke-width="${n1(w * 0.04)}" stroke-linejoin="round"/>`);
      } else {
        out.push(`<path d="${rd}" fill="none" stroke="#2b2b2b" stroke-opacity="0.7" stroke-width="${n1(w * 0.035)}" stroke-linejoin="round"/>`);
      }
      out.push(`<path d="${rd}" fill="${dentin}" stroke="#d6d6d6" stroke-opacity="0.55" stroke-width="${n1(Math.max(1.2, w * 0.016))}"/>`);
      // canal
      const x0 = rs.dx * w;
      const b = rs.bend * w;
      const cl = rootL * rs.len;
      const stop = t.rct || t.file ? 0.9 : 0.97;
      const cd2 = smooth([[x0, -crownH * 0.12], [x0 + b * 0.2, cl * 0.3], [x0 + b * 0.55, cl * 0.62], [x0 + b * 0.92, cl * stop]] as Pt[], false, 0.5);
      const cw = Math.max(1.6, w * 0.05 * rs.w * 2.2);
      if (t.rct) {
        out.push(`<path d="${cd2}" fill="none" stroke="#fdfdfd" stroke-width="${n1(cw * 1.35)}" stroke-linecap="round"/>`);
      } else {
        out.push(`<path d="${cd2}" fill="none" stroke="#303030" stroke-opacity="0.85" stroke-width="${n1(cw)}" stroke-linecap="round"/>`);
      }
      if (t.file && !t.rct) {
        out.push(`<path d="${cd2}" fill="none" stroke="#ffffff" stroke-width="${n1(Math.max(1.3, cw * 0.45))}" stroke-linecap="round"/>`);
      }
      if (t.post && !t.rct === false) {
        out.push(`<path d="M${n1(x0)} ${n1(-crownH * 0.3)}L${n1(x0 + b * 0.25)} ${n1(cl * 0.5)}" stroke="#ffffff" stroke-width="${n1(cw * 1.5)}" stroke-linecap="round"/>`);
      }
    }
  }
  // crown
  if (t.crown === 'pontic') {
    out.push(`<g transform="scale(1 -1)"><path d="${cd}" fill="#d2d2d2" fill-opacity="0.65" stroke="#f4f4f4" stroke-width="${n1(w * 0.07)}" stroke-linejoin="round"/></g>`);
  } else if (!t.present && !t.implant) {
    return out.join('');
  } else if (t.crown === 'healingCap') {
    out.push(`<rect x="${n1(-w * 0.18)}" y="${n1(-crownH * 0.18)}" width="${n1(w * 0.36)}" height="${n1(crownH * 0.18)}" rx="${n1(w * 0.05)}" fill="#f6f6f6"/>`);
  } else {
    out.push(`<clipPath id="${cid}"><path transform="scale(1 -1)" d="${cd}"/></clipPath>`);
    const inner: string[] = [];
    if (crowned) {
      // metal-ceramic crown: bright shell, a less bright core
      inner.push(`<rect x="${n1(-w)}" y="${n1(-crownH * 1.2)}" width="${n1(w * 2)}" height="${n1(crownH * 1.4)}" fill="#cdcdcd"/>`);
    } else {
      inner.push(`<rect x="${n1(-w)}" y="${n1(-crownH * 1.2)}" width="${n1(w * 2)}" height="${n1(crownH * 1.4)}" fill="${dentin}"/>`);
      // pulp chamber
      const px = 0;
      const anterior = f.num <= 3;
      const pw = w * (anterior ? 0.08 : 0.12) * (t.rct ? 1.1 : 1);
      inner.push(`<path d="M${n1(px - pw)} ${n1(crownH * 0.02)}Q${n1(px - pw * 1.1)} ${n1(-crownH * 0.25)} ${n1(px - pw * 0.6)} ${n1(-crownH * 0.4)}Q${n1(px)} ${n1(-crownH * 0.5)} ${n1(px + pw * 0.6)} ${n1(-crownH * 0.4)}Q${n1(px + pw * 1.1)} ${n1(-crownH * 0.25)} ${n1(px + pw)} ${n1(crownH * 0.02)}Z" fill="${t.rct ? '#f6f6f6' : '#383838'}" fill-opacity="${t.rct ? 1 : 0.8}"/>`);
    }
    out.push(`<g clip-path="url(#${cid})">${inner.join('')}`);
    // enamel rim: draw the crown outline thick and bright, clipped to the crown
    out.push(`<g transform="scale(1 -1)"><path d="${cd}" fill="none" stroke="${crowned ? '#ffffff' : enam}" stroke-width="${n1(w * (crowned ? 0.15 : 0.06))}" stroke-linejoin="round"/></g>`);
    // restorations and caries
    out.push(restorations(t, w, crownH, defs, o.key));
    out.push('</g>');
    out.push(`<g transform="scale(1 -1)"><path d="${cd}" fill="none" stroke="${crowned ? '#ffffff' : '#fafafa'}" stroke-opacity="0.65" stroke-width="${n1(Math.max(1.2, w * 0.016))}"/></g>`);
    if (t.crown === 'implantCrown') {
      // abutment screw
      out.push(`<rect x="${n1(-w * 0.1)}" y="${n1(-crownH * 0.55)}" width="${n1(w * 0.2)}" height="${n1(crownH * 0.55)}" fill="#ffffff" fill-opacity="0.9"/>`);
    }
  }
  // periapical lesion
  if (t.lesion && !implantPost) {
    const rs = roots[0];
    const ax = rs.dx * w + rs.bend * w;
    const ay = rootL * rs.len;
    const rr = w * 0.62;
    out.push(`<ellipse cx="${n1(ax)}" cy="${n1(ay + rr * 0.15)}" rx="${n1(rr)}" ry="${n1(rr * 0.85)}" fill="${defs.rad('lesionG', [[0, '#050505', 0.92], [0.7, '#0a0a0a', 0.75], [1, '#0a0a0a', 0]], 0.5, 0.5, 0.5)}"/>`);
    out.push(`<ellipse cx="${n1(ax)}" cy="${n1(ay + rr * 0.15)}" rx="${n1(rr * 0.82)}" ry="${n1(rr * 0.7)}" fill="none" stroke="#bdbdbd" stroke-opacity="0.45" stroke-width="${n1(w * 0.02)}"/>`);
  }
  return out.join('');
}

function restorations(t: ToothState, w: number, h: number, defs: Defs, key: string): string {
  const o: string[] = [];
  const r = rng(hashStr(key + 'xr'));
  const side = r() < 0.5 ? -1 : 1;
  if (t.caries > 0 && t.crown === 'natural') {
    // a dark wedge from the contact area into the dentine
    const depth = t.caries === 1 ? 0.18 : t.caries === 2 ? 0.34 : 0.58;
    const x = side * w * 0.5;
    const y = -h * 0.42;
    o.push(
      `<path d="M${n1(x)} ${n1(y - h * 0.16)}Q${n1(x - side * w * depth * 0.55)} ${n1(y - h * 0.06)} ${n1(x - side * w * depth)} ${n1(y + h * 0.02)}Q${n1(x - side * w * depth * 0.5)} ${n1(y + h * 0.16)} ${n1(x)} ${n1(y + h * 0.2)}Z" fill="#161616" fill-opacity="${t.caries === 1 ? 0.5 : 0.82}"/>`,
    );
  }
  if (t.filling && t.crown === 'natural') {
    const am = t.filling === 'amalgam';
    const bright = am ? '#ffffff' : '#e2e2e2';
    const post = t.fdi.num >= 4 && !t.fdi.primary;
    if (post) {
      o.push(`<path d="M${n1(-w * 0.34)} ${n1(-h * 1.02)}L${n1(w * 0.34)} ${n1(-h * 1.02)}L${n1(w * 0.28)} ${n1(-h * 0.7)}L${n1(w * 0.12)} ${n1(-h * 0.56)}L${n1(-w * 0.2)} ${n1(-h * 0.6)}Z" fill="${bright}"/>`);
    } else {
      o.push(`<path d="M${n1(side * w * 0.5)} ${n1(-h * 0.8)}L${n1(side * w * 0.2)} ${n1(-h * 0.78)}L${n1(side * w * 0.16)} ${n1(-h * 0.5)}L${n1(side * w * 0.5)} ${n1(-h * 0.44)}Z" fill="${bright}"/>`);
    }
  }
  if (t.crown === 'onlay') o.push(`<rect x="${n1(-w * 0.5)}" y="${n1(-h * 1.05)}" width="${n1(w)}" height="${n1(h * 0.28)}" fill="#ffffff"/>`);
  void defs;
  void lerp;
  return o.join('');
}

function implantSvg(w: number, rootL: number, defs: Defs): string {
  const iw = w * 0.5;
  const len = Math.min(rootL * 0.8, rootL);
  const body = defs.lin('implantG', [[0, '#bdbdbd'], [0.5, '#f4f4f4'], [1, '#c4c4c4']], 0, 0, 1, 0);
  let s = `<rect x="${n1(-iw / 2)}" y="0" width="${n1(iw)}" height="${n1(len)}" rx="${n1(iw * 0.18)}" fill="${body}" stroke="#ffffff" stroke-opacity="0.7" stroke-width="1.5"/>`;
  const step = Math.max(5, len / 14);
  for (let y = step * 0.6; y < len - step * 0.5; y += step) {
    s += `<path d="M${n1(-iw / 2 - 1)} ${n1(y)}L${n1(iw / 2 + 1)} ${n1(y + step * 0.45)}" stroke="#4a4a4a" stroke-opacity="0.75" stroke-width="${n1(Math.max(1.4, step * 0.2))}"/>`;
  }
  s += `<path d="M${n1(-iw * 0.5)} ${n1(len - 1)}L${n1(0)} ${n1(len + iw * 0.2)}L${n1(iw * 0.5)} ${n1(len - 1)}Z" fill="#e6e6e6"/>`;
  s += `<rect x="${n1(-iw * 0.7)}" y="${n1(-3)}" width="${n1(iw * 1.4)}" height="${n1(6)}" rx="2" fill="#ffffff"/>`;
  return s;
}

// ------------------------------------------------------------------ shared pieces

const boneTexture = (defs: Defs, seed: number): string => {
  const r = rng(seed);
  let s = '';
  for (let i = 0; i < 70; i++) {
    const x = r() * 160;
    const y = r() * 160;
    const l = 5 + r() * 14;
    const a = r() * Math.PI;
    s += `<path d="M${n1(x)} ${n1(y)}l${n1(Math.cos(a) * l)} ${n1(Math.sin(a) * l)}" stroke="#ffffff" stroke-opacity="${n1(0.08 + r() * 0.1)}" stroke-width="${n1(1 + r() * 1.5)}" stroke-linecap="round"/>`;
  }
  return defs.add(`bone${seed}`, `<pattern id="bone${seed}" width="160" height="160" patternUnits="userSpaceOnUse">${s}</pattern>`);
};

function altX(kind: 'pano' | 'periapical' | 'bitewing', ph: string, tooth?: string): { en: string; ar: string } {
  const e = ph === 'before' ? 'before treatment' : ph === 'during' ? 'during treatment' : 'after treatment';
  const a = ph === 'before' ? 'قبل العلاج' : ph === 'during' ? 'أثناء العلاج' : 'بعد العلاج';
  if (kind === 'pano') return { en: `Illustration of a panoramic X-ray, ${e}`, ar: `رسم لصورة أشعة بانورامية، ${a}` };
  if (kind === 'bitewing') return { en: `Illustration of a bitewing X-ray, ${e}`, ar: `رسم لصورة أشعة تعضّ (بايتوينغ)، ${a}` };
  return { en: `Illustration of a periapical X-ray of tooth ${tooth}, ${e}`, ar: `رسم لصورة أشعة ذروية للسن ${tooth}، ${a}` };
}

// ------------------------------------------------------------------ panoramic

export function panoDrawing(res: Resolved, lang: ArtLang): Drawing {
  const W = 1200;
  const H = 620;
  const defs = new Defs();
  defs.blur('xb4', 4);
  defs.blur('xb10', 10);
  const body: string[] = [];
  const cx = W / 2;
  const kx = 7.0;
  const ky = 8.2;
  const yOcc = (x: number) => 322 - 0.00021 * x * x;

  // soft tissue mass and bone
  body.push(`<rect width="${W}" height="${H}" fill="#0a0a0a"/>`);
  body.push(`<ellipse cx="${cx}" cy="${H * 0.52}" rx="${W * 0.46}" ry="${H * 0.5}" fill="${defs.rad('skull', [[0, '#4a4a4a'], [0.75, '#303030'], [1, '#101010']], 0.5, 0.45, 0.5)}"/>`);
  // air in the mouth (between the arches)
  body.push(`<ellipse cx="${cx}" cy="318" rx="${W * 0.36}" ry="34" fill="#171717" filter="url(#xb10)"/>`);
  // nasal cavity and sinuses (darker, outlined)
  const sin = (sx: number) =>
    `<path d="M${sx - 120} 215Q${sx - 150} 130 ${sx - 70} 92Q${sx + 20} 70 ${sx + 110} 120Q${sx + 150} 160 ${sx + 120} 215Q${sx} 240 ${sx - 120} 215Z" fill="#1e1e1e" fill-opacity="0.85" stroke="#cfcfcf" stroke-opacity="0.55" stroke-width="4" filter="url(#xb4)"/>`;
  body.push(sin(cx - 270) + sin(cx + 270));
  body.push(`<path d="M${cx - 70} 205L${cx - 60} 95Q${cx} 70 ${cx + 60} 95L${cx + 70} 205Z" fill="#1a1a1a" fill-opacity="0.8" filter="url(#xb4)"/>`);
  body.push(`<path d="M${cx} 90L${cx} 215" stroke="#d8d8d8" stroke-opacity="0.5" stroke-width="5" filter="url(#xb4)"/>`);
  // hard palate
  body.push(`<path d="M${cx - 330} 232Q${cx} 205 ${cx + 330} 232" fill="none" stroke="#d6d6d6" stroke-opacity="0.65" stroke-width="12" filter="url(#xb4)"/>`);

  // mandible
  const mand = `M150 80Q132 70 140 120L180 330Q196 470 300 520Q430 570 ${cx} 575Q${W - 430} 570 ${W - 300} 520Q${W - 196} 470 ${W - 180} 330L${W - 140} 120Q${W - 132} 70 ${W - 150} 80Q${W - 175} 92 ${W - 205} 160L${W - 235} 230Q${W - 250} 280 ${W - 330} 330L330 330Q250 280 235 230L205 160Q175 92 150 80Z`;
  void mand;
  const mandBody = `M${cx - 470} 330Q${cx - 470} 480 ${cx - 330} 540Q${cx - 150} 590 ${cx} 590Q${cx + 150} 590 ${cx + 330} 540Q${cx + 470} 480 ${cx + 470} 330Z`;
  body.push(`<path d="${mandBody}" fill="${defs.lin('mandG', [[0, '#7c7c7c'], [1, '#575757']], 0, 0, 0, 1)}" stroke="#d9d9d9" stroke-opacity="0.7" stroke-width="7" filter="url(#xb4)"/>`);
  // rami
  const ramus = (sgn: 1 | -1) => {
    const x = (v: number) => cx + sgn * v;
    return `<path d="M${x(430)} 330L${x(470)} 140Q${x(490)} 78 ${x(530)} 92Q${x(560)} 104 ${x(545)} 160L${x(525)} 350Q${x(510)} 430 ${x(470)} 440Q${x(430)} 430 ${x(430)} 330Z" fill="#6a6a6a" fill-opacity="0.9" stroke="#d9d9d9" stroke-opacity="0.65" stroke-width="6" filter="url(#xb4)"/>`;
  };
  body.push(ramus(1) + ramus(-1));
  // mandibular canal
  const canal = (sgn: 1 | -1) => {
    const x = (v: number) => cx + sgn * v;
    return `<path d="M${x(495)} 300Q${x(470)} 430 ${x(380)} 490Q${x(300)} 522 ${x(230)} 508" fill="none" stroke="#1d1d1d" stroke-opacity="0.9" stroke-width="12" stroke-linecap="round"/><path d="M${x(495)} 300Q${x(470)} 430 ${x(380)} 490Q${x(300)} 522 ${x(230)} 508" fill="none" stroke="#b8b8b8" stroke-opacity="0.4" stroke-width="16" stroke-linecap="round" transform="translate(0 0)" stroke-dasharray="0.1 1000"/>`;
  };
  body.push(canal(1) + canal(-1));
  // trabecular texture over bones
  const tex = boneTexture(defs, 11);
  body.push(`<path d="${mandBody}" fill="${tex}" opacity="0.8"/>`);
  // cortical outline of the lower border
  body.push(`<path d="M${cx - 470} 400Q${cx - 440} 520 ${cx - 330} 548Q${cx - 150} 600 ${cx} 600Q${cx + 150} 600 ${cx + 330} 548Q${cx + 440} 520 ${cx + 470} 400" fill="none" stroke="#e6e6e6" stroke-opacity="0.8" stroke-width="7" filter="url(#xb4)"/>`);

  // teeth
  const hasThird = (fdi: string) => !!res.teeth.get(fdi) && (res.teeth.get(fdi)!.present || res.teeth.get(fdi)!.impacted);
  void archOrder;
  const placeArch = (upper: boolean) => {
    const order = upper ? res.upperOrder : res.lowerOrder;
    const fs = order.map((i) => parseFdi(i)!).filter(Boolean);
    const list: { f: Fdi; x: number; w: number }[] = [];
    for (const side of [1, -1] as const) {
      const half = fs.filter((f) => (side === 1 ? !f.right : f.right));
      const mid = side === 1 ? half : half.slice().reverse();
      let acc = 0;
      for (const f of mid) {
        const dim = dimOf(f);
        const wpx = dim.w * kx * (1 + 0.04 * Math.max(0, f.num - 3));
        list.push({ f, x: cx + side * (acc + wpx / 2), w: wpx });
        acc += wpx + 1;
      }
    }
    return list;
  };
  const bonePatch: string[] = [];
  const toothG: string[] = [];
  const crestYs: { x: number; y: number; upper: boolean }[] = [];
  const drawArch = (upper: boolean) => {
    for (const p of placeArch(upper)) {
      const t = res.teeth.get(p.f.fdi);
      if (!t) continue;
      const dim = dimOf(p.f);
      const xo = p.x - cx;
      const ocY = yOcc(xo);
      const tilt = (Math.sign(xo) * Math.min(Math.abs(xo), 380)) / 380 * 7;
      const crownH = dim.h * ky * 0.95;
      const rootL = dim.root * ky * 0.95;
      if (t.bud) {
        // successor crown in the bone, between the roots of the primary tooth
        const cy = ocY + (upper ? -1 : 1) * (crownH * 1.1 + rootL * 0.7);
        const ww = dimOf({ ...p.f, primary: false, cls: p.f.cls }).w * kx;
        toothG.push(`<g transform="translate(${n1(p.x)} ${n1(cy)})${upper ? '' : ' scale(1 -1)'}"><g transform="scale(1 -1)"><path d="${crownPath(p.f.cls, true, ww, crownH * 0.85)}" fill="#8e8e8e" fill-opacity="0.8" stroke="#e8e8e8" stroke-opacity="0.8" stroke-width="2.2"/></g></g>`);
        continue;
      }
      if (!shows(t) && !t.implant && !t.impacted) continue;
      let tx = p.x;
      let ty = ocY;
      let rot = tilt * (upper ? 1 : -1);
      if (t.impacted) {
        // sunk deep, tipped mesially
        ty = ocY + (upper ? -1 : 1) * 38;
        rot = (upper ? -1 : 1) * Math.sign(xo) * 48;
        tx = p.x - Math.sign(xo) * 8;
      }
      // the crown points to the occlusal plane: lower teeth crown up (root down), upper crown down (root up)
      const flip = upper ? ' scale(1 -1)' : '';
      const neckY = ty + (upper ? -1 : 1) * 0;
      // the neck sits one crown height away from the occlusal plane
      const cyNeck = neckY + (upper ? -1 : 1) * (t.crown === 'pontic' ? crownH * 0.85 : crownH);
      toothG.push(`<g data-fdi="${p.f.fdi}" data-layer="${upper ? 'upper' : 'lower'}" transform="translate(${n1(tx)} ${n1(cyNeck)}) rotate(${n1(rot)})${flip}">${xrayTooth(t, { w: p.w * 0.98, crownH, rootL, defs, key: p.f.fdi, detail: false })}</g>`);
      // alveolar bone around: crest at 1.6 mm below the neck (lower with bone loss)
      const crest = cyNeck + (upper ? -1 : 1) * (dim.h * 0.0 + ky * (1.4 + t.boneLoss * 7));
      crestYs.push({ x: tx, y: crest, upper });
      bonePatch.push(`<rect x="${n1(tx - p.w * 0.62)}" y="${n1(Math.min(crest, crest + (upper ? -1 : 1) * rootL * 1.1))}" width="${n1(p.w * 1.24)}" height="${n1(rootL * 1.1)}" fill="#8f8f8f" fill-opacity="0.35"/>`);
    }
  };
  // alveolar bone bands (before teeth)
  const bandU = `M${cx - 450} ${yOcc(-450) - 80}Q${cx} 140 ${cx + 450} ${yOcc(450) - 80}L${cx + 450} ${yOcc(450) - 10}L${cx - 450} ${yOcc(-450) - 10}Z`;
  void bandU;
  const alv = (upper: boolean) => {
    const pts: Pt[] = [];
    for (let i = -9; i <= 9; i++) {
      const x = (i / 9) * 450;
      pts.push([cx + x, yOcc(x) + (upper ? -1 : 1) * 36]);
    }
    const edge = (upper ? -1 : 1) * 175;
    const pts2 = pts.map((p) => [p[0], p[1] + edge] as const).reverse();
    return `<path d="${smooth(pts, false, 0.5)}L${n1(pts2[0][0])} ${n1(pts2[0][1])}${smooth(pts2, false, 0.5).replace(/^M[^C]*/, '')}Z" fill="#8a8a8a" fill-opacity="0.62" filter="url(#xb10)"/>`;
  };
  body.push(alv(true) + alv(false));
  drawArch(true);
  drawArch(false);
  void hasThird;
  void bonePatch;
  // crest line (drawn after teeth, subtle)
  body.push(toothG.join(''));
  // gentle vignette and film grain feel
  body.push(`<rect width="${W}" height="${H}" fill="${defs.rad('xvig', [[0.6, '#000000', 0], [1, '#000000', 0.55]], 0.5, 0.5, 0.75)}"/>`);
  const alt = altX('pano', res.phase);
  return { svg: wrap({ w: W, h: H, defs, body: body.join(''), lang, bg: '#0a0a0a', dark: true, title: lang === 'ar' ? alt.ar : alt.en }), w: W, h: H, alt };
}

// ------------------------------------------------------------------ periapical

function pickFocus(res: Resolved, wanted?: string): string {
  if (wanted && res.teeth.has(wanted)) return wanted;
  let best: string | null = null;
  let score = -1;
  for (const [id, t] of res.teeth) {
    if (t.bud) continue;
    const sc = (t.rct ? 4 : 0) + (t.file ? 5 : 0) + (t.lesion ? 6 : 0) + (t.implant ? 5 : 0) + (t.crown === 'crown' ? 1 : 0) + t.caries + (t.filling ? 1 : 0) + (t.boneLoss ? 2 : 0);
    if (sc > score) {
      score = sc;
      best = id;
    }
  }
  return best ?? '11';
}

export function periapicalDrawing(res: Resolved, focusTooth: string | undefined, lang: ArtLang): Drawing {
  const W = 1000;
  const H = 1300;
  const defs = new Defs();
  defs.blur('xb4', 4);
  defs.blur('xb10', 10);
  const id = pickFocus(res, focusTooth);
  const f = parseFdi(id)!;
  const upper = f.upper;
  const t = res.teeth.get(id)!;
  const dim = dimOf(f);
  const k = Math.min(34, 800 / (dim.h + dim.root + 2));
  const cx = W / 2;
  const crownH = dim.h * k;
  const rootL = dim.root * k;
  const wpx = dim.w * k;
  const body: string[] = [];
  const rr = rng(hashStr(id));
  // film background: soft tissue, bone, and air near the crown
  const yNeck = H / 2 + (upper ? 1 : -1) * (rootL - crownH) / 2; // y of the neck: the whole tooth sits in the middle of the film
  body.push(`<rect width="${W}" height="${H}" fill="#0b0b0b"/>`);
  const bg = defs.lin('pabg', [[0, upper ? '#1b1b1b' : '#808080'], [0.5, '#5e5e5e'], [1, upper ? '#767676' : '#1b1b1b']], 0, 0, 0, 1);
  body.push(`<rect x="30" y="30" width="${W - 60}" height="${H - 60}" rx="40" fill="${bg}"/>`);
  const tex = boneTexture(defs, 23);
  body.push(`<rect x="30" y="30" width="${W - 60}" height="${H - 60}" rx="40" fill="${tex}"/>`);
  // air/soft tissue near the crowns
  const airY = upper ? yNeck + crownH * 0.5 : yNeck - crownH * 0.5;
  body.push(`<rect x="30" y="${upper ? airY : 30}" width="${W - 60}" height="${upper ? H - 30 - airY : airY - 30}" fill="#161616" fill-opacity="0.75" filter="url(#xb10)"/>`);

  // neighbours
  const neighbours: string[] = [];
  const mkNeighbour = (num: number, side: -1 | 1) => {
    const nid = `${f.quad}${num}`;
    const nt = res.teeth.get(nid);
    const nf = parseFdi(nid);
    if (!nt || !nf) return;
    const nd = dimOf(nf);
    const toward = (f.right ? -1 : 1) * side; // side -1 = mesial
    // mesial neighbour lies towards the midline
    const mid = nf.right ? 1 : -1;
    void mid;
    const dir = side === -1 ? (f.right ? 1 : -1) : f.right ? -1 : 1;
    void toward;
    const nx = cx + dir * (wpx / 2 + (nd.w * k) / 2 + 3);
    const ny = yNeck;
    if (!shows(nt) && !nt.implant) return;
    const g = `<g transform="translate(${n1(nx)} ${n1(ny)})${upper ? ' scale(1 -1)' : ''}">${xrayTooth(nt, { w: nd.w * k * 0.97, crownH: nd.h * k, rootL: nd.root * k, defs, key: nid, detail: true })}</g>`;
    neighbours.push(g);
  };
  const maxNum = f.primary ? 5 : 8;
  if (f.num > 1) mkNeighbour(f.num - 1, -1);
  if (f.num < maxNum) mkNeighbour(f.num + 1, 1);
  void maxNum;
  // bone body: alveolar crest, a lighter band around the root
  const crestY = yNeck + (upper ? -1 : 1) * k * (1.5 + t.boneLoss * 8);
  const boneEnd = yNeck + (upper ? -1 : 1) * (rootL + 60);
  const boneTop = Math.min(crestY, upper ? yNeck : boneEnd);
  void boneTop;
  const crestPath = (() => {
    const y = crestY;
    const pts: Pt[] = [[30, y + (upper ? 1 : -1) * 14], [cx - wpx * 1.5, y + (upper ? -1 : 1) * 4], [cx - wpx * 0.55, y + (upper ? 1 : -1) * (t.boneLoss > 0.1 ? 30 : 0)], [cx + wpx * 0.55, y + (upper ? 1 : -1) * (t.boneLoss > 0.1 ? 24 : 0)], [cx + wpx * 1.5, y + (upper ? -1 : 1) * 4], [W - 30, y + (upper ? 1 : -1) * 14]];
    return smooth(pts, false, 0.5);
  })();
  const farY = upper ? 30 : H - 30;
  body.push(`<path d="${crestPath}L${W - 30} ${farY}L30 ${farY}Z" fill="#8c8c8c" fill-opacity="0.38" filter="url(#xb4)"/>`);
  body.push(`<path d="${crestPath}" fill="none" stroke="#e0e0e0" stroke-opacity="0.55" stroke-width="5" filter="url(#xb4)"/>`);
  body.push(neighbours.join(''));
  // the focus tooth
  const flip = upper ? ' scale(1 -1)' : '';
  const toothSvg = xrayTooth({ ...t, present: true }, { w: wpx, crownH, rootL, defs, key: id, detail: true });
  body.push(`<g data-fdi="${id}" data-layer="${upper ? 'upper' : 'lower'}" transform="translate(${n1(cx)} ${n1(yNeck)})${flip}">${toothSvg}</g>`);
  // a file at working length (middle of root canal treatment): handle at the crown
  if (t.file) {
    body.push(`<path d="M${n1(cx)} ${n1(yNeck + (upper ? 1 : -1) * crownH * 0.4)}L${n1(cx)} ${n1(yNeck + (upper ? 1 : -1) * crownH * 1.4)}" stroke="#ffffff" stroke-width="5" stroke-linecap="round"/>`);
    body.push(`<rect x="${n1(cx - 9)}" y="${n1(yNeck + (upper ? 1 : -1) * crownH * 1.4 - 10)}" width="18" height="20" rx="4" fill="#ffffff" fill-opacity="0.9"/>`);
  }
  // film frame: vignette, identification dot
  body.push(`<rect x="30" y="30" width="${W - 60}" height="${H - 60}" rx="40" fill="none" stroke="#000000" stroke-width="28"/>`);
  body.push(`<circle cx="${W - 90}" cy="90" r="9" fill="#d0d0d0" fill-opacity="0.8"/>`);
  body.push(`<rect x="30" y="30" width="${W - 60}" height="${H - 60}" rx="40" fill="${defs.rad('pavig', [[0.65, '#000', 0], [1, '#000', 0.45]], 0.5, 0.5, 0.72)}"/>`);
  void rr;
  const alt = altX('periapical', res.phase, id);
  return { svg: wrap({ w: W, h: H, defs, body: body.join(''), lang, bg: '#0a0a0a', dark: true, title: lang === 'ar' ? alt.ar : alt.en }), w: W, h: H, alt };
}

// ------------------------------------------------------------------ bitewing

export function bitewingDrawing(res: Resolved, focusTooth: string | undefined, lang: ArtLang): Drawing {
  const W = 1200;
  const H = 900;
  const defs = new Defs();
  defs.blur('xb4', 4);
  defs.blur('xb10', 10);
  const body: string[] = [];
  const focus = focusTooth ? parseFdi(focusTooth) : null;
  const right = focus ? focus.right : true;
  const k = 21;
  const yOcc = 450;
  body.push(`<rect width="${W}" height="${H}" fill="#0b0b0b"/>`);
  body.push(`<rect x="30" y="30" width="${W - 60}" height="${H - 60}" rx="40" fill="${defs.lin('bwbg', [[0, '#7a7a7a'], [0.42, '#5a5a5a'], [0.5, '#151515'], [0.58, '#5a5a5a'], [1, '#7a7a7a']], 0, 0, 0, 1)}"/>`);
  body.push(`<rect x="30" y="30" width="${W - 60}" height="${H - 60}" rx="40" fill="${boneTexture(defs, 31)}"/>`);
  const nums = res.dentition === 'primary' ? [4, 5] : res.dentition === 'mixed' ? [4, 5, 6] : [4, 5, 6, 7];
  const qU = right ? 1 : 2;
  const qL = right ? 4 : 3;
  const mkRow = (upper: boolean) => {
    const q = upper ? qU : qL;
    let x = 150;
    const dirX = right ? 1 : 1;
    void dirX;
    const parts: string[] = [];
    // posterior teeth ordered distal -> mesial on the right of the image for the patient's right? Use mesial on the right for right-side films.
    const list = nums.map((n) => (res.dentition === 'permanent' ? `${q}${n}` : res.dentition === 'primary' ? `${q + 4}${n}` : n === 4 || n === 5 ? `${q + 4}${n}` : `${q}${n}`));
    const ordered = right ? list.slice().reverse() : list;
    const seq = ordered
      .map((id) => ({ id, f: parseFdi(id)!, t: res.teeth.get(id) }))
      .filter((e) => e.f && e.t);
    for (const e of seq) {
      const dim = dimOf(e.f!);
      const w = dim.w * k;
      const cxT = x + w / 2;
      x += w + 6;
      const t = e.t!;
      if (t.bud) continue;
      const crownH = dim.h * k;
      const rootL = dim.root * k * 0.55;
      const neckY = yOcc + (upper ? -1 : 1) * (crownH + 2);
      if (!shows(t) && !t.implant) continue;
      parts.push(`<g data-fdi="${e.id}" data-layer="${upper ? 'upper' : 'lower'}" transform="translate(${n1(cxT)} ${n1(neckY)})${upper ? ' scale(1 -1)' : ''}">${xrayTooth(t, { w: w * 0.99, crownH, rootL: Math.min(rootL, 150), defs, key: e.id, detail: false })}</g>`);
      // interproximal wedge of caries on the contact (bitewing look): drawn between this tooth and the next
      if (t.caries > 0 && t.crown === 'natural') {
        const sx = hashStr(e.id) % 2 ? 1 : -1;
        const yy = neckY + (upper ? 1 : -1) * crownH * 0.6;
        parts.push(`<path d="M${n1(cxT + sx * w * 0.5)} ${n1(yy - 12)}Q${n1(cxT + sx * w * (0.5 - 0.2 * t.caries * 0.6))} ${n1(yy)} ${n1(cxT + sx * w * 0.5)} ${n1(yy + 14)}Z" fill="#101010" fill-opacity="0.85"/>`);
      }
    }
    return parts.join('');
  };
  body.push(mkRow(true) + mkRow(false));
  body.push(`<rect x="30" y="30" width="${W - 60}" height="${H - 60}" rx="40" fill="none" stroke="#000000" stroke-width="28"/>`);
  body.push(`<circle cx="${W - 90}" cy="90" r="9" fill="#d0d0d0" fill-opacity="0.8"/>`);
  body.push(`<rect x="30" y="30" width="${W - 60}" height="${H - 60}" rx="40" fill="${defs.rad('bwvig', [[0.65, '#000', 0], [1, '#000', 0.45]], 0.5, 0.5, 0.72)}"/>`);
  const alt = altX('bitewing', res.phase);
  return { svg: wrap({ w: W, h: H, defs, body: body.join(''), lang, bg: '#0a0a0a', dark: true, title: lang === 'ar' ? alt.ar : alt.en }), w: W, h: H, alt };
}

export { G as grey };
