/**
 * The photographic-style views of the mouth: retracted frontal, smile, right and left buccal. Teeth come from the arch model
 * (`anatomy.archSlots`), so crowns are in true proportion and posterior teeth are foreshortened by their position on the arch.
 *
 * Layering (back to front): mouth interior, LOWER teeth, lower gum, UPPER teeth (their biting edges overlap the lower crowns),
 * upper gum. Every tooth group carries data-fdi and data-layer ("lower" / "upper").
 */
import { Defs, clamp, hashStr, lerp, mix, n1, rng, smooth, wrap, type Pt } from './common';
import { archSlots, crownPath, dimOf, parseFdi, type ArchSlot } from './anatomy';
import { buccalTooth } from './buccal';
import { shows, type Look, type Resolved, type ToothState } from './state';
import type { ArtLang, Drawing } from './types';

type View = 'smile' | 'retracted' | 'lateralRight' | 'lateralLeft';

const CROWD: Record<string, { dx: number; dy: number; rot: number; z: number }> = {
  '13': { dx: -0.9, dy: -3.4, rot: 6, z: 1 },
  '12': { dx: 0.9, dy: 0.3, rot: 30, z: -1 },
  '11': { dx: -0.3, dy: 0.4, rot: -14, z: 0 },
  '21': { dx: 0.3, dy: 0, rot: 12, z: 0 },
  '22': { dx: -0.7, dy: 0.6, rot: -26, z: -1 },
  '23': { dx: 0.9, dy: -1.7, rot: 8, z: 1 },
  '14': { dx: 0, dy: 0, rot: 14, z: 0 },
  '24': { dx: 0, dy: 0, rot: -10, z: 0 },
  '43': { dx: 0.6, dy: 0.2, rot: -12, z: -1 },
  '42': { dx: -0.5, dy: 0, rot: 30, z: -1 },
  '41': { dx: 0.4, dy: 0.3, rot: -24, z: 1 },
  '31': { dx: -0.3, dy: 0, rot: 22, z: 1 },
  '32': { dx: 0.5, dy: 0.1, rot: -32, z: -1 },
  '33': { dx: -0.6, dy: -0.3, rot: 10, z: -1 },
};

interface Geo {
  S: number;
  X0: number;
  Y0: number;
  /** x position in mm of the slot in the view, apparent width factor and perspective. */
  project: (s: ArchSlot, upper: boolean, dx: number) => { cx: number; wApp: number; p: number } | null;
  rise: (s: ArchSlot) => number;
  /** How far down the lower arch sits behind (mm) at this slot in lateral views. */
  lowerShift: (s: ArchSlot) => number;
}

interface Placed {
  fdi: string;
  t: ToothState;
  upper: boolean;
  drawn: boolean;
  cap: boolean;
  cx: number;
  w: number;
  h: number;
  edgeY: number;
  cerY: number;
  tilt: number;
  z: number;
  depth: number;
  slot: ArchSlot;
  key: string;
  bridgeNext: boolean;
}

const ANT_WT: Record<string, number> = { I1: 1, I2: 1, C: 0.7, P1: 0.25, P2: 0.1, pI1: 1, pI2: 1, pC: 0.7, pM1: 0.15 };

function crownMetrics(h: number, wear: number): { vis: number; path: number } {
  const vis = h * (1 - 0.14 * wear);
  return { vis, path: vis / (1 - 0.2 * wear) };
}

function layoutArch(res: Resolved, upper: boolean, g: Geo, view: View): Placed[] {
  const order = upper ? res.upperOrder : res.lowerOrder;
  const slots = archSlots(upper, order);
  const look = res.look;
  const out: Placed[] = [];
  const rr = rng(res.seed + (upper ? 11 : 29));
  const jitter = () => 0.9 + rr() * 0.2;
  for (const s of slots) {
    const t = res.teeth.get(s.fdi);
    if (!t) continue;
    if (t.bud) continue;
    const f = t.fdi;
    // Lateral views show one side only.
    const lat = view === 'lateralRight' || view === 'lateralLeft';
    if (lat && f.num < 3) continue;
    if (view === 'lateralRight' && !f.right) continue;
    if (view === 'lateralLeft' && f.right) continue;
    const dim = dimOf(f);
    // crowding / spacing / malposition
    const cw = CROWD[s.fdi];
    const c = clamp(look.crowding, 0, 1);
    let dx = 0;
    let dy = 0;
    let rot = t.rotate;
    let z = 0;
    if (cw && c > 0.02 && !lat) {
      dx += cw.dx * c * jitter();
      dy += cw.dy * c * jitter();
      rot += cw.rot * c;
      z = c > 0.35 ? cw.z : 0;
    }
    if (look.spacing > 0.02 && !lat) {
      const k = f.num <= 6 ? f.num - 1 : 5;
      const sign = f.right ? -1 : 1;
      dx += sign * look.spacing * (0.9 + 0.75 * k);
    }
    const proj = g.project(s, upper, dx);
    if (!proj) continue;
    const { cx, p } = proj;
    let wApp = proj.wApp * (1 - 0.3 * Math.abs(Math.sin((rot * Math.PI) / 180)));
    const wt = ANT_WT[f.cls] ?? 0;
    const rise = g.rise(s) * g.S * p;
    const ob = look.overbite;
    const hMm = dim.h;
    const wearK = t.wear;
    const { vis } = crownMetrics(hMm, wearK);
    let hPx = vis * g.S * p;
    // crown seen on the ridge (pontic): the neck is lower
    let ridgeCut = 0;
    if (t.crown === 'pontic') ridgeCut = hPx * 0.2;
    const yOcc = g.Y0 - rise;
    let edgeY: number;
    if (upper) edgeY = yOcc + ob * wt * g.S * 0.5 + dy * g.S * p;
    else edgeY = yOcc - ob * wt * g.S * 0.5 - dy * g.S * p;
    if (t.crown === 'implantCrown' || t.crown === 'crown') {
      /* same height as a natural tooth */
    }
    if (!upper) edgeY += 0;
    hPx -= ridgeCut;
    const cerY = upper ? edgeY - hPx : edgeY + hPx;
    const present = shows(t);
    const cap = t.crown === 'healingCap';
    const drawn = present && !cap;
    if (!drawn) wApp = proj.wApp;
    out.push({
      fdi: s.fdi,
      t,
      upper,
      drawn,
      cap,
      cx,
      w: wApp,
      h: hPx,
      edgeY,
      cerY,
      tilt: rot * 0.3,
      z,
      depth: clamp(s.y / 55, 0, 1),
      slot: s,
      key: `${s.fdi}`,
      bridgeNext: false,
    });
  }
  out.sort((a, b) => a.cx - b.cx);
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i].drawn && out[i + 1].drawn && out[i].t.bridge && out[i + 1].t.bridge) out[i].bridgeNext = true;
  }
  return out;
}

// ------------------------------------------------------------------ drawing the teeth

function toothTransform(p: Placed): string {
  const sy = p.upper ? 1 : -1;
  const mx = p.cx;
  const my = (p.cerY + p.edgeY) / 2;
  return `translate(${n1(p.cx)} ${n1(p.cerY)})${p.tilt ? ` rotate(${n1(p.tilt)} 0 ${n1((p.edgeY - p.cerY) / 2)})` : ''}${sy === -1 ? ' scale(1 -1)' : ''}`.concat(mx + my === 0 ? '' : '');
}

function drawTeeth(list: Placed[], look: Look, defs: Defs, withShadow: boolean): { teeth: string; shadow: string } {
  const sorted = list
    .filter((p) => p.drawn)
    .sort((a, b) => a.z - b.z || Math.abs(b.slot.x) - Math.abs(a.slot.x));
  const teeth: string[] = [];
  const shadow: string[] = [];
  for (const p of sorted) {
    const t: ToothState =
      look.gingiva === 'recession' && p.t.crown === 'natural' ? { ...p.t, recession: Math.max(p.t.recession, 0.5) } : p.t;
    const height = Math.abs(p.edgeY - p.cerY);
    // path height is the visible height divided by the wear cap, so the tooth keeps its edge on the bite line
    const hPath = height / (1 - 0.2 * t.wear);
    const bracket = look.appliance === 'braces' && p.slot.fdi[1] <= '7';
    const body = buccalTooth(t, {
      w: p.w,
      h: hPath,
      upper: p.upper,
      whiteness: look.whiteness,
      depth: p.depth,
      calculus: look.calculus * (p.upper ? (p.t.fdi.num >= 6 ? 1 : 0.35) : p.t.fdi.num <= 3 ? 1 : 0.5),
      bracket,
      aligner: look.appliance === 'aligner',
      defs,
      key: `${p.key}`,
    });
    teeth.push(`<g data-fdi="${p.fdi}" data-layer="${p.upper ? 'upper' : 'lower'}" transform="${toothTransform(p)}">${body}</g>`);
    if (withShadow) {
      const d = crownPath(p.t.fdi.cls, p.upper, p.w, hPath, { wear: t.wear });
      shadow.push(`<path d="${d}" transform="${toothTransform(p)}" fill="#25100f"/>`);
    }
  }
  // Bridge connectors
  const conn: string[] = [];
  for (let i = 0; i < list.length - 1; i++) {
    const a = list[i];
    if (!a.bridgeNext) continue;
    const b = list[i + 1];
    const x1 = a.cx + a.w * 0.2;
    const x2 = b.cx - b.w * 0.2;
    const y0 = Math.min(a.cerY, a.edgeY) + Math.abs(a.edgeY - a.cerY) * 0.35;
    const y1 = Math.min(a.cerY, a.edgeY) + Math.abs(a.edgeY - a.cerY) * 0.72;
    conn.push(`<rect x="${n1(x1)}" y="${n1(y0)}" width="${n1(x2 - x1)}" height="${n1(y1 - y0)}" fill="#f4efe3"/>`);
  }
  return { teeth: teeth.join('') + conn.join(''), shadow: shadow.join('') };
}

// ------------------------------------------------------------------ gum

interface GumColors {
  light: string;
  mid: string;
  dark: string;
  margin: string;
}
function gumColors(h: Look['gingiva']): GumColors {
  switch (h) {
    case 'inflamed':
      return { light: '#e0626a', mid: '#cc4a57', dark: '#b73b4c', margin: '#a02c3d' };
    case 'mild':
      return { light: '#f0959a', mid: '#e5818a', dark: '#d46d78', margin: '#b9515c' };
    case 'recession':
      return { light: '#f5aeab', mid: '#eb9a9c', dark: '#dc8590', margin: '#c4696f' };
    default:
      return { light: '#f7b8b1', mid: '#f1a4a1', dark: '#e48f92', margin: '#c9757a' };
  }
}

function gumSvg(list: Placed[], upper: boolean, look: Look, defs: Defs, g: Geo, xMin: number, xMax: number, mgjMm: number): { svg: string; margin: string } {
  if (!list.length) return { svg: '', margin: '' };
  const dir = upper ? 1 : -1; // toward the biting edge
  const col = gumColors(look.gingiva);
  const items = list;
  const heights = items.map((p) => Math.abs(p.edgeY - p.cerY));
  const hAvg = heights.reduce((s, v) => s + v, 0) / heights.length;
  const rec = look.gingiva === 'recession' ? 0.16 : 0;
  // zenith per item
  const zen = items.map((p, i) => {
    if (p.drawn) {
      const rp = Math.max(p.t.recession, look.gingiva === 'recession' ? 0.5 : 0) * 0.2 * 1.6 * heights[i];
      return p.cerY - dir * rp;
    }
    return NaN;
  });
  // fill neighbours' zenith for gaps
  const zenFilled = zen.map((z, i) => {
    if (!Number.isNaN(z)) return z;
    let l = i - 1;
    while (l >= 0 && Number.isNaN(zen[l])) l--;
    let r = i + 1;
    while (r < zen.length && Number.isNaN(zen[r])) r++;
    const a = l >= 0 ? zen[l] : r < zen.length ? zen[r] : items[i].cerY;
    const b = r < zen.length ? zen[r] : a;
    return (a + b) / 2;
  });
  const papLen = hAvg * (look.gingiva === 'inflamed' ? 0.34 : look.gingiva === 'recession' ? 0.09 : look.gingiva === 'mild' ? 0.27 : 0.3 + rec);
  // tips between items
  const tipX: number[] = [];
  const tipY: number[] = [];
  for (let i = 0; i < items.length - 1; i++) {
    const a = items[i];
    const b = items[i + 1];
    const x = (a.cx * b.w + b.cx * a.w) / (a.w + b.w);
    tipX.push(x);
    const gapNear = !a.drawn || !b.drawn;
    const za = zenFilled[i];
    const zb = zenFilled[i + 1];
    const pl = (gapNear ? 0.7 : 1) * papLen * ((heights[i] + heights[i + 1]) / 2 / hAvg);
    tipY.push((za + zb) / 2 + dir * pl);
  }
  const firstL = items[0].cx - items[0].w / 2;
  const lastR = items[items.length - 1].cx + items[items.length - 1].w / 2;
  const x0 = Math.min(xMin, firstL - 40);
  const x1 = Math.max(xMax, lastR + 40);
  const pts: string[] = [];
  let cur: Pt = [x0, zenFilled[0] + dir * papLen * 0.3];
  let d = `M${n1(cur[0])} ${n1(cur[1])}`;
  const round = look.gingiva === 'inflamed' ? 0.5 : look.gingiva === 'mild' ? 0.22 : 0.08;
  const toTip = (tx: number, ty: number, zx: number, zy: number) => {
    // quadratic scallop passing through the zenith; small rounded tip
    const cxq = (cur[0] + tx) / 2 + (zx - (cur[0] + tx) / 2) * 0.6;
    const cyq = clamp(2 * zy - (cur[1] + ty) / 2, zy - papLen * 1.7, zy + papLen * 1.7);
    if (round > 0.1) {
      const r = (tx - cur[0]) * round * 0.35;
      d += `Q${n1(cxq)} ${n1(cyq)} ${n1(tx - r)} ${n1(ty - dir * r * 0.4)}`;
      d += `Q${n1(tx)} ${n1(ty + dir * r * 0.5)} ${n1(tx + r * 0.15)} ${n1(ty - dir * r * 0.25)}`;
      cur = [tx + r * 0.15, ty - dir * r * 0.25];
    } else {
      d += `Q${n1(cxq)} ${n1(cyq)} ${n1(tx)} ${n1(ty)}`;
      cur = [tx, ty];
    }
  };
  for (let i = 0; i < items.length; i++) {
    const p = items[i];
    const endX = i < items.length - 1 ? tipX[i] : x1;
    const endY = i < items.length - 1 ? tipY[i] : zenFilled[i] + dir * papLen * 0.3;
    if (p.drawn) {
      toTip(endX, endY, p.cx, zenFilled[i]);
    } else {
      // Healed ridge: the gum comes down to a rounded crest where the tooth was.
      const crest = zenFilled[i] + dir * hAvg * (p.t.implant ? 0.34 : 0.46);
      const gx0 = p.cx - p.w * 0.5;
      const gx1 = p.cx + p.w * 0.5;
      pts.push(`${n1(gx0)}`);
      const sx = clamp(gx0, cur[0] + 4, endX - 8);
      d += `C${n1(cur[0] + (sx - cur[0]) * 0.4)} ${n1(cur[1])} ${n1(sx - 6)} ${n1(crest - dir * hAvg * 0.1)} ${n1(sx + 10)} ${n1(crest)}`;
      const ex = clamp(gx1, sx + 14, endX - 6);
      d += `C${n1(sx + (ex - sx) * 0.4)} ${n1(crest + dir * hAvg * 0.04)} ${n1(sx + (ex - sx) * 0.6)} ${n1(crest + dir * hAvg * 0.04)} ${n1(ex)} ${n1(crest)}`;
      d += `C${n1(ex + 8)} ${n1(crest - dir * hAvg * 0.1)} ${n1(endX - 6)} ${n1(endY)} ${n1(endX)} ${n1(endY)}`;
      cur = [endX, endY];
    }
  }
  const marginD = d;
  // mucogingival line, wavy
  const base = zenFilled.reduce((s, v) => s + v, 0) / zenFilled.length;
  const mgj = base - dir * mgjMm * g.S;
  const r2 = rng(hashStr('mgj' + (upper ? 'u' : 'l')));
  const mp: Pt[] = [];
  for (let i = 0; i <= 8; i++) {
    const x = lerp(x1, x0, i / 8);
    mp.push([x, mgj + (r2() - 0.5) * g.S * 0.7 + Math.sin(i * 1.3) * g.S * 0.25]);
  }
  const mgjD = smooth(mp, false).replace(/^M/, 'L');
  const closed = `${marginD}L${n1(x1)} ${n1(mgj)}${mgjD}Z`;
  const gid = `gum${upper ? 'U' : 'L'}${look.gingiva}`;
  const fill = defs.lin(
    gid,
    [
      [0, col.light],
      [0.35, col.mid],
      [1, col.dark],
    ],
    0,
    base,
    0,
    mgj,
    false,
  );
  let svg = `<g data-role="gum" data-layer="gum-${upper ? 'upper' : 'lower'}"><path d="${closed}" fill="${fill}"/>`;
  // depth: shade near the margin, soft
  svg += `<path d="${marginD}" fill="none" stroke="${col.margin}" stroke-opacity="${look.gingiva === 'inflamed' ? 0.55 : 0.3}" stroke-width="${n1(g.S * (look.gingiva === 'inflamed' ? 0.34 : 0.1))}" stroke-linejoin="round" stroke-linecap="round"/>`;
  // rolled edge highlight, a little inside the gum
  svg += `<path d="${marginD}" transform="translate(0 ${n1(-dir * g.S * (look.gingiva === 'inflamed' ? 0.34 : 0.26))})" fill="none" stroke="#ffffff" stroke-opacity="${look.gingiva === 'inflamed' ? 0.4 : 0.34}" stroke-width="${n1(g.S * 0.1)}" stroke-linecap="round" clip-path="url(#clip${upper ? 'U' : 'L'}gum)"/>`;
  svg += '</g>';
  defs.add(`clip${upper ? 'U' : 'L'}gum`, `<clipPath id="clip${upper ? 'U' : 'L'}gum"><path d="${closed}"/></clipPath>`);
  // Healing caps on implants (middle phase)
  for (const p of items) {
    if (!p.cap) continue;
    const idx = items.indexOf(p);
    const crest = zenFilled[idx] + dir * hAvg * 0.34;
    svg += `<ellipse cx="${n1(p.cx)}" cy="${n1(crest)}" rx="${n1(p.w * 0.17)}" ry="${n1(g.S * 0.32)}" fill="${defs.lin('metal', [[0, '#f1f3f5'], [0.45, '#b9c0c8'], [1, '#8a939d']])}" stroke="#6d7680" stroke-opacity="0.5" stroke-width="1.2"/>`;
  }
  void pts;
  return { svg, margin: marginD };
}

// ------------------------------------------------------------------ scenes

function archwire(list: Placed[], upper: boolean, defs: Defs): string {
  const drawn = list.filter((p) => p.drawn && p.slot.fdi[1] <= '7');
  if (drawn.length < 3) return '';
  const pts: Pt[] = drawn.map((p) => [p.cx, p.cerY + (p.edgeY - p.cerY) * 0.46] as const);
  const dd = smooth(pts, false, 0.4);
  void defs;
  return `<g data-role="wire" data-layer="${upper ? 'upper' : 'lower'}"><path d="${dd}" fill="none" stroke="#6f7a85" stroke-width="5" stroke-linecap="round"/><path d="${dd}" fill="none" stroke="#e8edf1" stroke-opacity="0.8" stroke-width="1.8" stroke-linecap="round" transform="translate(0 -1.2)"/></g>`;
}

function mouthOverlay(look: Look, upperP: Placed[]): string {
  const parts: string[] = [];
  if (look.appliance === 'splint') {
    const mk = (list: Placed[]) => {
      const dr = list.filter((p) => p.drawn && p.slot.fdi[1] <= '7');
      if (dr.length < 4) return '';
      const pts: Pt[] = [];
      for (const p of dr) pts.push([p.cx, p.edgeY]);
      return `<path d="${smooth(pts, false, 0.4)}" fill="none" stroke="#e8f4fb" stroke-opacity="0.65" stroke-width="14" stroke-linecap="round"/>`;
    };
    parts.push(mk(upperP));
  }
  return parts.join('');
}

function frenum(cx: number, cerY: number, upper: boolean, S: number, col: GumColors): string {
  const dir = upper ? 1 : -1;
  const top = cerY - dir * S * 6.2;
  const bot = cerY + dir * S * 0.3;
  return `<path d="M${n1(cx - S * 0.55)} ${n1(top)}Q${n1(cx - S * 0.1)} ${n1((top + bot) / 2)} ${n1(cx - S * 0.03)} ${n1(bot)}L${n1(cx + S * 0.03)} ${n1(bot)}Q${n1(cx + S * 0.1)} ${n1((top + bot) / 2)} ${n1(cx + S * 0.55)} ${n1(top)}Z" fill="${mix(col.light, '#ffffff', 0.25)}" fill-opacity="0.38" filter="url(#softBlur2)"/>`;
}

function altOf(view: View, res: Resolved): { en: string; ar: string } {
  const ph = res.phase;
  const enPh = ph === 'before' ? 'before treatment' : ph === 'during' ? 'during treatment' : 'after treatment';
  const arPh = ph === 'before' ? 'قبل العلاج' : ph === 'during' ? 'أثناء العلاج' : 'بعد العلاج';
  const names: Record<View, [string, string]> = {
    retracted: ['Illustration of the teeth in a retracted frontal view', 'رسم للأسنان من الأمام مع إبعاد الشفتين'],
    smile: ['Illustration of a smile', 'رسم لابتسامة'],
    lateralRight: ['Illustration of the right side of the bite', 'رسم للجهة اليمنى من الإطباق'],
    lateralLeft: ['Illustration of the left side of the bite', 'رسم للجهة اليسرى من الإطباق'],
  };
  return { en: `${names[view][0]}, ${enPh}`, ar: `${names[view][1]}، ${arPh}` };
}

export function frontalDrawing(view: View, res: Resolved, lang: ArtLang): Drawing {
  const W = 1600;
  const H = 1067;
  const defs = new Defs();
  const look = res.look;
  const lateral = view === 'lateralRight' || view === 'lateralLeft';
  const smile = view === 'smile';
  const S = smile ? 26 : lateral ? 36 : 21;
  const X0 = W / 2;
  const Y0 = smile ? 560 : 540;

  // Reference y for lateral centring (centre of the second premolar region)
  const upperSlots = archSlots(true, res.upperOrder);
  const refY = (() => {
    const s = upperSlots.find((q) => q.fdi === (look ? '15' : '15')) ?? upperSlots[Math.floor(upperSlots.length / 2)];
    return s ? s.y : 25;
  })();
  const classShift = look.molarClass === 2 ? 3.4 : look.molarClass === 3 ? -3.4 : 0;

  const lowerShiftFn = (s: ArchSlot): number => {
    const f = parseFdi(s.fdi);
    const wt = f ? (ANT_WT[f.cls] ?? 0) : 0;
    return lerp(classShift, look.overjet, wt);
  };

  const geo: Geo = {
    S,
    X0,
    Y0,
    rise: (s) => 0.0011 * s.y * s.y * (lateral ? 1.3 : 1),
    lowerShift: lowerShiftFn,
    project: (s, upper, dx) => {
      const f = parseFdi(s.fdi)!;
      if (lateral) {
        const sh = upper ? 0 : lowerShiftFn(s);
        const yy = s.y + sh;
        const off = view === 'lateralRight' ? 1 : -1;
        const p = 1 / (1 + (28 - Math.abs(s.x)) / 220);
        const cx = X0 + off * (refY + 3 - yy) * S * 1.0 + off * dx * S * 0.5 * 0 + off * 60;
        const wApp = s.w * (0.2 + 0.8 * Math.abs(Math.sin(s.ang))) * S * p;
        return { cx: cx + (view === 'lateralRight' ? -1 : 1) * 0, wApp, p };
      }
      const sh = 0;
      const p = 1 / (1 + (s.y + sh) / 150);
      if (smile && (f.num >= 6 || (f.num === 5 && false))) return null;
      const widen = 1 + 0.3 * Math.min(1, s.y / 18);
      return { cx: X0 + (s.x * widen + dx) * S * p, wApp: s.w * (0.5 + 0.5 * Math.abs(Math.cos(s.ang))) * S * p, p };
    },
  };

  const upperP = layoutArch(res, true, geo, view);
  const lowerP = layoutArch(res, false, geo, view);

  const margin = 36;
  const scene = `<rect x="${margin}" y="${margin}" width="${W - 2 * margin}" height="${H - 2 * margin}" rx="46" ry="46"/>`;
  defs.add('sceneClip', `<clipPath id="sceneClip">${scene}</clipPath>`);
  defs.blur('softBlur', 7);
  defs.blur('softBlur2', 3);

  const body: string[] = [];
  const lowerT = drawTeeth(lowerP, look, defs, false);
  const upperT = drawTeeth(upperP, look, defs, true);

  const xMin = margin;
  const xMax = W - margin;
  const mgjU = smile ? 3 : 5.8;
  const mgjL = smile ? 3 : 4.6;
  const gumU = gumSvg(upperP, true, look, defs, geo, xMin, xMax, mgjU);
  const gumL = gumSvg(lowerP, false, look, defs, geo, xMin, xMax, mgjL);

  const colU = gumColors(look.gingiva);

  if (smile) {
    body.push(smileScene(res, upperP, lowerP, geo, defs, W, H, lowerT, upperT, gumU.svg, gumL.svg, lang));
  } else {
    const vest = defs.lin('vest', [
      [0, '#a9525f'],
      [0.28, '#c06370'],
      [0.5, '#b95b68'],
      [0.74, '#c06370'],
      [1, '#a9525f'],
    ]);
    const dark = defs.rad('mouthDark', [
      [0, '#2a1318'],
      [0.8, '#2f161b'],
      [1, '#3d1c22'],
    ]);
    const edgeLeft = Math.min(...upperP.concat(lowerP).map((p) => p.cx - p.w / 2)) - 10;
    const edgeRight = Math.max(...upperP.concat(lowerP).map((p) => p.cx + p.w / 2)) + 10;
    const yTop = Math.min(...upperP.map((p) => p.cerY)) - 10;
    const yBot = Math.max(...lowerP.map((p) => p.cerY)) + 10;
    const inner: string[] = [];
    inner.push(`<rect x="${margin}" y="${margin}" width="${W - 2 * margin}" height="${H - 2 * margin}" fill="${vest}"/>`);
    // mouth interior behind the teeth
    const ix0 = lateral ? margin : Math.max(margin, edgeLeft - S * 2.5);
    const ix1 = lateral ? W - margin : Math.min(W - margin, edgeRight + S * 2.5);
    inner.push(`<path d="M${n1(ix0)} ${n1(Y0 - 40)}Q${n1(ix0 + 10)} ${n1(yTop + 20)} ${n1(ix0 + 160)} ${n1(yTop)}L${n1(ix1 - 160)} ${n1(yTop)}Q${n1(ix1 - 10)} ${n1(yTop + 20)} ${n1(ix1)} ${n1(Y0 - 40)}L${n1(ix1)} ${n1(Y0 + 40)}Q${n1(ix1 - 10)} ${n1(yBot - 20)} ${n1(ix1 - 160)} ${n1(yBot)}L${n1(ix0 + 160)} ${n1(yBot)}Q${n1(ix0 + 10)} ${n1(yBot - 20)} ${n1(ix0)} ${n1(Y0 + 40)}Z" fill="${dark}"/>`);
    inner.push(lowerT.teeth);
    if (look.appliance === 'braces') inner.push(archwire(lowerP, false, defs));
    inner.push(gumL.svg);
    inner.push(`<g filter="url(#softBlur)" opacity="0.5">${`<g transform="translate(5 11)">${upperT.shadow}</g>`}</g>`);
    inner.push(upperT.teeth);
    inner.push(mouthOverlay(look, upperP));
    if (look.appliance === 'braces') inner.push(archwire(upperP, true, defs));
    inner.push(gumU.svg);
    if (!lateral) {
      const mu = upperP.filter((p) => p.drawn && (p.fdi === '11' || p.fdi === '21'));
      if (mu.length) {
        const cxm = mu.reduce((s, p) => s + p.cx, 0) / mu.length;
        const cm = mu.reduce((s, p) => s + p.cerY, 0) / mu.length;
        inner.push(frenum(cxm, cm, true, S, colU));
      }
    }
    // Cheek retractors or the soft vignette
    inner.push(retractors(W, H, margin, lateral, defs));
    body.push(`<g clip-path="url(#sceneClip)">${inner.join('')}</g>`);
  }
  body.push(`<rect x="${margin}" y="${margin}" width="${W - 2 * margin}" height="${H - 2 * margin}" rx="46" ry="46" fill="none" stroke="#c9c4bb" stroke-opacity="0.55" stroke-width="2"/>`);

  const alt = altOf(view, res);
  const svg = wrap({ w: W, h: H, defs, body: body.join(''), lang, bg: '#eceae6', title: lang === 'ar' ? alt.ar : alt.en });
  return { svg, w: W, h: H, alt };
}

function retractors(W: number, H: number, m: number, lateral: boolean, defs: Defs): string {
  const fill = defs.lin('retr', [
    [0, '#f4f8fa', 0.92],
    [1, '#cfdde5', 0.9],
  ], 0, 0, 1, 0);
  const vig = defs.rad('vignette', [
    [0.62, '#3a1a22', 0],
    [1, '#3a1a22', 0.34],
  ], 0.5, 0.5, 0.75);
  let s = `<rect x="${m}" y="${m}" width="${W - 2 * m}" height="${H - 2 * m}" fill="${vig}"/>`;
  if (lateral) return s;
  const side = (x: number, dir: 1 | -1) => {
    const x0 = x;
    const arc = `M${n1(x0)} ${n1(H * 0.17)}Q${n1(x0 - dir * 120)} ${n1(H * 0.5)} ${n1(x0)} ${n1(H * 0.83)}L${n1(x0 + dir * 46)} ${n1(H * 0.8)}Q${n1(x0 - dir * 64)} ${n1(H * 0.5)} ${n1(x0 + dir * 46)} ${n1(H * 0.2)}Z`;
    return `<path d="${arc}" fill="${fill}" stroke="#9fb2bd" stroke-opacity="0.6" stroke-width="2"/>`;
  };
  s += side(m + 52, 1) + side(W - m - 52, -1);
  return s;
}

// ------------------------------------------------------------------ the smile

function lipCurve(pts: Pt[]): string {
  return smooth(pts, false, 0.5);
}

function smileScene(
  res: Resolved,
  upperP: Placed[],
  lowerP: Placed[],
  g: Geo,
  defs: Defs,
  W: number,
  H: number,
  lowerT: { teeth: string; shadow: string },
  upperT: { teeth: string; shadow: string },
  gumU: string,
  gumL: string,
  lang: ArtLang,
): string {
  void res;
  void lang;
  const S = g.S;
  const cx = W / 2;
  const skin = defs.lin('skin', [
    [0, '#ecd0bd'],
    [0.5, '#e5c3ac'],
    [1, '#dbb59d'],
  ]);
  const lipCol = defs.lin('lipCol', [
    [0, '#c98a86'],
    [0.55, '#bd7679'],
    [1, '#a95f68'],
  ]);
  const lipLow = defs.lin('lipLow', [
    [0, '#c4807f'],
    [0.5, '#cf9490'],
    [1, '#d5a09a'],
  ]);
  const dark = defs.rad('mouthDark2', [
    [0, '#2b1519'],
    [1, '#3c1c22'],
  ]);
  const margin = 36;
  const up = upperP.filter((p) => p.drawn || true);
  const zenU = up.map((p) => ({ x: p.cx, y: p.cerY }));
  const lowEdge = lowerP.map((p) => ({ x: p.cx, y: p.edgeY, h: Math.abs(p.cerY - p.edgeY) }));
  // Mouth corners
  const halfW = Math.min(...[Math.abs(Math.min(...up.map((p) => p.cx)) - cx), Math.abs(Math.max(...up.map((p) => p.cx)) - cx)]) + S * 4.2;
  const yMid = g.Y0 - S * 1.2;
  const cornerL: Pt = [cx - halfW - S * 1.2, yMid + S * 0.8];
  const cornerR: Pt = [cx + halfW + S * 1.2, yMid + S * 0.8];

  // upper lip lower border: 1.6 mm of gum above the neck zenith
  const upperBorder: Pt[] = [cornerL];
  const sortedZ = zenU.slice().sort((a, b) => a.x - b.x);
  for (const z of sortedZ) upperBorder.push([z.x, z.y - S * 1.7 - Math.abs(z.x - cx) * 0.02]);
  upperBorder.push(cornerR);
  // lower lip upper border: covers the neck third of the lower teeth
  const lowerBorder: Pt[] = [cornerL];
  for (const e of lowEdge.slice().sort((a, b) => a.x - b.x)) lowerBorder.push([e.x, e.y + e.h * 0.62 + Math.abs(e.x - cx) * 0.01]);
  lowerBorder.push(cornerR);

  const upC = lipCurve(upperBorder);
  const loC = lipCurve(lowerBorder);
  const cavity = `${upC}L${n1(cornerR[0])} ${n1(cornerR[1])}${loC.replace(/^M[^C]*/, '').length ? '' : ''}`;
  void cavity;
  // Build the closed cavity path: upper border left to right then lower border right to left
  const rev = lowerBorder.slice().reverse();
  const cav = `${smooth(upperBorder, false, 0.5)}${smooth(rev, false, 0.5).replace(/^M[^C]*/, 'L' + n1(rev[0][0]) + ' ' + n1(rev[0][1]))}Z`;
  defs.add('cavClip', `<clipPath id="cavClip"><path d="${cav}"/></clipPath>`);

  const parts: string[] = [];
  parts.push(`<g clip-path="url(#sceneClip)">`);
  parts.push(`<rect x="${margin}" y="${margin}" width="${W - 2 * margin}" height="${H - 2 * margin}" fill="${skin}"/>`);
  // nose hint
  parts.push(`<ellipse cx="${n1(cx)}" cy="${n1(margin + 20)}" rx="${n1(S * 8)}" ry="${n1(S * 3.3)}" fill="#d6ab93" fill-opacity="0.55"/>`);
  parts.push(`<ellipse cx="${n1(cx - S * 2.1)}" cy="${n1(margin + S * 2.3)}" rx="${n1(S * 0.95)}" ry="${n1(S * 0.5)}" fill="#a2705d" fill-opacity="0.55"/>`);
  parts.push(`<ellipse cx="${n1(cx + S * 2.1)}" cy="${n1(margin + S * 2.3)}" rx="${n1(S * 0.95)}" ry="${n1(S * 0.5)}" fill="#a2705d" fill-opacity="0.55"/>`);
  parts.push(`<path d="M${n1(cx - S * 1.25)} ${n1(margin + S * 4.4)}L${n1(cx - S * 1.4)} ${n1(upperBorder[Math.floor(upperBorder.length / 2)][1] - S * 4.8)}M${n1(cx + S * 1.25)} ${n1(margin + S * 4.4)}L${n1(cx + S * 1.4)} ${n1(upperBorder[Math.floor(upperBorder.length / 2)][1] - S * 4.8)}" stroke="#c19a86" stroke-opacity="0.55" stroke-width="${n1(S * 0.2)}" stroke-linecap="round" fill="none"/>`);
  // nasolabial hints
  parts.push(`<path d="M${n1(cornerL[0] - S * 3.4)} ${n1(margin + S * 5)}Q${n1(cornerL[0] - S * 4)} ${n1(cornerL[1] - S * 6)} ${n1(cornerL[0] - S * 1.6)} ${n1(cornerL[1] - S * 1.2)}M${n1(cornerR[0] + S * 3.4)} ${n1(margin + S * 5)}Q${n1(cornerR[0] + S * 4)} ${n1(cornerR[1] - S * 6)} ${n1(cornerR[0] + S * 1.6)} ${n1(cornerR[1] - S * 1.2)}" fill="none" stroke="#c9a28d" stroke-opacity="0.45" stroke-width="${n1(S * 0.35)}" stroke-linecap="round"/>`);
  // chin crease
  const lowMidY = lowerBorder[Math.floor(lowerBorder.length / 2)][1];
  parts.push(`<path d="M${n1(cx - S * 7)} ${n1(lowMidY + S * 7.6)}Q${n1(cx)} ${n1(lowMidY + S * 6.2)} ${n1(cx + S * 7)} ${n1(lowMidY + S * 7.6)}" fill="none" stroke="#c19a86" stroke-opacity="0.5" stroke-width="${n1(S * 0.3)}" stroke-linecap="round"/>`);
  parts.push(`<ellipse cx="${n1(cx)}" cy="${n1(H - margin - 20)}" rx="${n1(S * 10)}" ry="${n1(S * 3.4)}" fill="#d3a890" fill-opacity="0.5"/>`);
  // mouth cavity
  parts.push(`<path d="${cav}" fill="${dark}"/>`);
  parts.push(`<g clip-path="url(#cavClip)">`);
  parts.push(lowerT.teeth);
  parts.push(gumL);
  parts.push(`<g filter="url(#softBlur)" opacity="0.5"><g transform="translate(4 10)">${upperT.shadow}</g></g>`);
  parts.push(upperT.teeth);
  parts.push(gumU);
  parts.push(`</g>`);
  // soft shading inside the corners of the mouth
  parts.push(`<path d="${cav}" fill="none" stroke="#2b1519" stroke-opacity="0.35" stroke-width="${n1(S * 0.5)}" clip-path="url(#cavClip)"/>`);

  // Lips
  const upperOuter: Pt[] = upperBorder.map(([x, y], i) => {
    const t = (x - cx) / (halfW + S * 1.2);
    const bow = Math.abs(t) < 0.18 ? -S * 0.9 * (1 - Math.abs(t) / 0.18) : 0;
    const lift = S * (4.8 - 1.2 * Math.abs(t));
    return [x, y - lift + bow + (i === 0 || i === upperBorder.length - 1 ? lift * 0.85 : 0)] as const;
  });
  const lowerOuter: Pt[] = lowerBorder.map(([x, y], i) => {
    const t = (x - cx) / (halfW + S * 1.2);
    const drop = S * (5.6 - 2.6 * Math.abs(t));
    return [x, y + drop - (i === 0 || i === lowerBorder.length - 1 ? drop * 0.85 : 0)] as const;
  });
  const upLip = `${smooth(upperBorder, false, 0.5)}${smooth(upperOuter.slice().reverse(), false, 0.5).replace(/^M[^C]*/, 'L' + n1(upperOuter[upperOuter.length - 1][0]) + ' ' + n1(upperOuter[upperOuter.length - 1][1]))}Z`;
  const loLip = `${smooth(lowerBorder, false, 0.5)}${smooth(lowerOuter.slice().reverse(), false, 0.5).replace(/^M[^C]*/, 'L' + n1(lowerOuter[lowerOuter.length - 1][0]) + ' ' + n1(lowerOuter[lowerOuter.length - 1][1]))}Z`;
  parts.push(`<path d="${loLip}" fill="${lipLow}"/>`);
  parts.push(`<path d="${upLip}" fill="${lipCol}"/>`);
  // lip edge shading and highlights
  parts.push(`<path d="${smooth(upperBorder, false, 0.5)}" fill="none" stroke="#7a3d47" stroke-opacity="0.45" stroke-width="${n1(S * 0.2)}" stroke-linecap="round"/>`);
  parts.push(`<path d="${smooth(lowerBorder, false, 0.5)}" fill="none" stroke="#8a4a50" stroke-opacity="0.4" stroke-width="${n1(S * 0.2)}" stroke-linecap="round"/>`);
  const hl = lowerBorder.map(([x, y]) => [x * 0.84 + cx * 0.16, y + S * 1.7] as const);
  parts.push(`<path d="${smooth(hl.slice(1, -1), false, 0.5)}" fill="none" stroke="#ffffff" stroke-opacity="0.28" stroke-width="${n1(S * 0.55)}" stroke-linecap="round"/>`);
  parts.push(`</g>`);
  return parts.join('');
}
