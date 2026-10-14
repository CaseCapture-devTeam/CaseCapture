/**
 * A close view of the mouth lining with one lesion (white lacy pattern, ulcer, red patch or white plaque) for oral medicine.
 * Soft tissue only: a calm pink field, the surface texture of the site, and the lesion in the middle.
 */
import { Defs, clamp, hashStr, n1, rng, smooth, wrap, type Pt } from './common';
import type { ArtInput, ArtLang, Drawing, MouthLook, Phase } from './types';

type Lesion = NonNullable<MouthLook['lesion']>;

const DEFAULT: Lesion = { kind: 'whiteNet', site: 'buccal', size: 14 };

function altL(l: Lesion, ph: string): { en: string; ar: string } {
  const e = ph === 'before' ? 'before treatment' : ph === 'during' ? 'during treatment' : 'after treatment';
  const a = ph === 'before' ? 'قبل العلاج' : ph === 'during' ? 'أثناء العلاج' : 'بعد العلاج';
  const kind: Record<Lesion['kind'], [string, string]> = {
    whiteNet: ['a white lacy pattern', 'نمط أبيض شبكي'],
    ulcer: ['an ulcer', 'قرحة'],
    redPatch: ['a red patch', 'بقعة حمراء'],
    whitePlaque: ['a white plaque', 'لويحة بيضاء'],
  };
  const site: Record<Lesion['site'], [string, string]> = {
    buccal: ['the cheek lining', 'بطانة الخد'],
    gingiva: ['the gum', 'اللثة'],
    tongue: ['the tongue', 'اللسان'],
    palate: ['the palate', 'الحنك'],
  };
  return {
    en: `Illustration of ${kind[l.kind][0]} on ${site[l.site][0]}, ${e}`,
    ar: `رسم يُظهر ${kind[l.kind][1]} على ${site[l.site][1]}، ${a}`,
  };
}

const blob = (cx: number, cy: number, rx: number, ry: number, seed: number, wob = 0.18, n = 14): string => {
  const r = rng(seed);
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + (r() - 0.5) * 2 * wob;
    pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
  }
  return smooth(pts, true, 0.5);
};

export function lesionDrawing(input: ArtInput, phase: Phase, lang: ArtLang): Drawing {
  const W = 1600;
  const H = 1067;
  const defs = new Defs();
  defs.blur('lb6', 6);
  defs.blur('lb14', 14);
  const les = input.look.lesion ?? DEFAULT;
  const seed = (input.look.seed ?? 5) + hashStr(les.kind + les.site);
  const r = rng(seed);
  const cx = W / 2;
  const cy = H / 2 + 20;
  const S = 24;
  // After treatment the lesion is smaller or gone (the drawing shows healing mucosa with a faint scar).
  const heal = phase === 'after' ? 0.12 : phase === 'during' ? 0.62 : 1;
  const rad = clamp(les.size, 3, 30) * S * 0.5 * heal;
  const margin = 36;
  const body: string[] = [];
  defs.add('lclip', `<clipPath id="lclip"><rect x="${margin}" y="${margin}" width="${W - 2 * margin}" height="${H - 2 * margin}" rx="46"/></clipPath>`);
  const inner: string[] = [];
  const base: Record<Lesion['site'], [string, string, string]> = {
    buccal: ['#e9a6a3', '#d98786', '#b9606c'],
    gingiva: ['#f2b3ac', '#e59a99', '#c5707a'],
    tongue: ['#e08e92', '#d37a84', '#a9505f'],
    palate: ['#efb4ae', '#e29a9b', '#bd6772'],
  };
  const [c0, c1, c2] = base[les.site];
  inner.push(`<rect x="${margin}" y="${margin}" width="${W - 2 * margin}" height="${H - 2 * margin}" fill="${defs.rad('lbase' + les.site, [[0, c0], [0.6, c1], [1, c2]], 0.5, 0.45, 0.8)}"/>`);

  // site texture
  if (les.site === 'buccal') {
    // a pale line of the bite (linea alba) and a few fine vessels
    inner.push(`<path d="M${margin} ${n1(cy - 250)}Q${n1(cx)} ${n1(cy - 290)} ${W - margin} ${n1(cy - 230)}" fill="none" stroke="#f6cdc7" stroke-opacity="0.55" stroke-width="22" filter="url(#lb14)"/>`);
    for (let i = 0; i < 9; i++) {
      const x = r() * W;
      const y = r() * H;
      inner.push(`<path d="M${n1(x)} ${n1(y)}q${n1(40 + r() * 60)} ${n1(-20 + r() * 40)} ${n1(90 + r() * 90)} ${n1(-30 + r() * 60)}" fill="none" stroke="#c4616d" stroke-opacity="0.2" stroke-width="2.4" stroke-linecap="round"/>`);
    }
  } else if (les.site === 'tongue') {
    for (let i = 0; i < 420; i++) {
      const x = margin + r() * (W - 2 * margin);
      const y = margin + r() * (H - 2 * margin);
      inner.push(`<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(2.5 + r() * 3)}" fill="#f4b8b8" fill-opacity="0.45"/>`);
    }
    inner.push(`<path d="M${n1(cx - 120)} ${margin}Q${n1(cx - 100)} ${n1(H / 2)} ${n1(cx - 130)} ${H - margin}" fill="none" stroke="#a9505f" stroke-opacity="0.4" stroke-width="12" filter="url(#lb6)"/>`);
  } else if (les.site === 'palate') {
    for (let i = 0; i < 4; i++) {
      const y = 190 + i * 220;
      inner.push(`<path d="M${margin} ${y + 60}Q${n1(cx)} ${y - 60} ${W - margin} ${y + 60}" fill="none" stroke="#f8cdc7" stroke-opacity="0.7" stroke-width="40" filter="url(#lb6)"/>`);
      inner.push(`<path d="M${margin} ${y + 90}Q${n1(cx)} ${y - 30} ${W - margin} ${y + 90}" fill="none" stroke="#b9606c" stroke-opacity="0.22" stroke-width="22" filter="url(#lb6)"/>`);
    }
  } else {
    // gingiva: crown edges at the top, a scalloped margin, and the gum below
    inner.push(`<rect x="${margin}" y="${margin}" width="${W - 2 * margin}" height="330" fill="#2f161b"/>`);
    for (let i = 0; i < 5; i++) {
      const x = 170 + i * 310;
      inner.push(`<path d="M${x} ${margin}L${x + 270} ${margin}L${x + 262} 250Q${x + 135} 340 ${x + 8} 250Z" fill="${defs.lin('lt', [[0, '#f4ecda'], [1, '#e8dcc0']])}" stroke="#bfa985" stroke-opacity="0.4" stroke-width="2"/>`);
    }
    inner.push(`<path d="M${margin} 300Q${n1(cx - 600)} 250 ${n1(cx - 520)} 330Q${n1(cx - 300)} 190 ${n1(cx - 210)} 330Q${n1(cx)} 200 ${n1(cx + 110)} 330Q${n1(cx + 330)} 200 ${n1(cx + 420)} 330Q${n1(cx + 640)} 240 ${W - margin} 300L${W - margin} ${H - margin}L${margin} ${H - margin}Z" fill="${defs.lin('lgum', [[0, '#f6b9b2'], [1, '#e08d90']])}"/>`);
  }

  // the lesion
  const seedB = seed + 3;
  const cxl = cx + (r() - 0.5) * 60;
  const cyl = (les.site === 'gingiva' ? cy + 150 : cy) + (r() - 0.5) * 40;
  const rx = rad * 1.15;
  const ry = rad * 0.9;
  switch (les.kind) {
    case 'whiteNet': {
      // erythematous haze, then branching white striae
      inner.push(`<path d="${blob(cxl, cyl, rx * 1.2, ry * 1.2, seedB, 0.22)}" fill="#d9566a" fill-opacity="${n1(0.22 * heal)}" filter="url(#lb14)"/>`);
      const lines: string[] = [];
      const clipId = 'netClip';
      defs.add(clipId, `<clipPath id="${clipId}"><path d="${blob(cxl, cyl, rx, ry, seedB, 0.2, 16)}"/></clipPath>`);
      const strands = (angle: number, count: number, wid: number) => {
        const ca = Math.cos(angle);
        const sa = Math.sin(angle);
        for (let i = 0; i < count; i++) {
          const off = ((i + 0.5) / count - 0.5) * 2 * Math.max(rx, ry) * 1.05 + (r() - 0.5) * 10;
          const len = Math.max(rx, ry) * 1.2;
          const px = cxl - sa * off;
          const py = cyl + ca * off;
          const wob = (r() - 0.5) * 50;
          const x0 = px - ca * len;
          const y0 = py - sa * len;
          const x1 = px + ca * len;
          const y1 = py + sa * len;
          const mx = px - sa * wob;
          const my = py + ca * wob;
          lines.push(`<path d="M${n1(x0)} ${n1(y0)}Q${n1(mx)} ${n1(my)} ${n1(x1)} ${n1(y1)}" fill="none" stroke="#fdf7f3" stroke-opacity="${n1(0.35 + 0.55 * heal)}" stroke-width="${n1(wid * (0.7 + r() * 0.7))}" stroke-linecap="round"/>`);
        }
      };
      const a0 = -0.35 + (r() - 0.5) * 0.3;
      strands(a0, Math.round(7 + rad / 22), 4.6);
      strands(a0 + 1.0, Math.round(6 + rad / 26), 3.6);
      strands(a0 - 0.9, Math.round(4 + rad / 30), 2.8);
      void clamp;
      lines.unshift(`<g clip-path="url(#${clipId})">`);
      lines.push('</g>');
      inner.push(lines.join(''));
      inner.push(`<path d="${blob(cxl, cyl, rx * 0.9, ry * 0.9, seedB + 1, 0.2)}" fill="#fff5f1" fill-opacity="${n1(0.16 * heal)}" filter="url(#lb6)"/>`);
      break;
    }
    case 'ulcer': {
      inner.push(`<path d="${blob(cxl, cyl, rx * 1.55, ry * 1.55, seedB, 0.12)}" fill="#c93a52" fill-opacity="${n1(0.5 * heal)}" filter="url(#lb14)"/>`);
      inner.push(`<path d="${blob(cxl, cyl, rx * 1.1, ry * 1.1, seedB, 0.1)}" fill="#cf4a5e" fill-opacity="${n1(0.75 * heal)}"/>`);
      inner.push(`<path d="${blob(cxl, cyl, rx * 0.86, ry * 0.86, seedB + 2, 0.1)}" fill="${defs.rad('ulc', [[0, '#fbf1d4'], [0.75, '#f0dca6'], [1, '#e2c27a']], 0.45, 0.4, 0.6)}" fill-opacity="${n1(heal > 0.2 ? 1 : 0)}"/>`);
      inner.push(`<path d="${blob(cxl - rx * 0.12, cyl - ry * 0.18, rx * 0.4, ry * 0.2, seedB + 4, 0.2)}" fill="#ffffff" fill-opacity="${n1(0.4 * heal)}" filter="url(#lb6)"/>`);
      break;
    }
    case 'redPatch': {
      inner.push(`<path d="${blob(cxl, cyl, rx * 1.2, ry * 1.2, seedB, 0.3)}" fill="#d63a52" fill-opacity="${n1(0.3 * heal)}" filter="url(#lb14)"/>`);
      inner.push(`<path d="${blob(cxl, cyl, rx, ry, seedB, 0.3, 18)}" fill="${defs.rad('rp', [[0, '#c4243f'], [0.8, '#d43a52'], [1, '#e0687a']], 0.5, 0.5, 0.55)}" fill-opacity="${n1(0.95 * heal)}"/>`);
      inner.push(`<path d="${blob(cxl - rx * 0.1, cyl - ry * 0.2, rx * 0.5, ry * 0.3, seedB + 1, 0.3)}" fill="#ffffff" fill-opacity="${n1(0.18 * heal)}" filter="url(#lb6)"/>`);
      break;
    }
    case 'whitePlaque': {
      const d = blob(cxl, cyl, rx, ry, seedB, 0.32, 18);
      inner.push(`<path d="${d}" fill="#fff7f2" fill-opacity="${n1(0.55 * heal)}" filter="url(#lb14)" transform="scale(1.06)" transform-origin="${n1(cxl)} ${n1(cyl)}"/>`);
      inner.push(`<path d="${d}" fill="${defs.rad('wp', [[0, '#fffaf6'], [0.8, '#f4e9e1'], [1, '#ecd9d2']], 0.5, 0.5, 0.6)}" fill-opacity="${n1(0.97 * heal)}"/>`);
      let cr = '';
      for (let i = 0; i < 10; i++) {
        const a = r() * Math.PI * 2;
        const l = (0.3 + r() * 0.5) * rx;
        const x0 = cxl + Math.cos(a) * l * 0.2;
        const y0 = cyl + Math.sin(a) * l * 0.2;
        cr += `M${n1(x0)} ${n1(y0)}l${n1(Math.cos(a + 0.4) * l * 0.5)} ${n1(Math.sin(a + 0.4) * l * 0.5)}l${n1(Math.cos(a - 0.3) * l * 0.4)} ${n1(Math.sin(a - 0.3) * l * 0.4)}`;
      }
      inner.push(`<path d="${cr}" fill="none" stroke="#d3bcb2" stroke-opacity="${n1(0.7 * heal)}" stroke-width="2.6" stroke-linecap="round"/>`);
      break;
    }
  }
  // gentle light
  inner.push(`<rect x="${margin}" y="${margin}" width="${W - 2 * margin}" height="${H - 2 * margin}" fill="${defs.rad('lglow', [[0.3, '#ffffff', 0.1], [1, '#3a1a22', 0.32]], 0.5, 0.45, 0.78)}"/>`);
  body.push(`<g clip-path="url(#lclip)">${inner.join('')}</g>`);
  body.push(`<rect x="${margin}" y="${margin}" width="${W - 2 * margin}" height="${H - 2 * margin}" rx="46" fill="none" stroke="#c9c4bb" stroke-opacity="0.55" stroke-width="2"/>`);
  const alt = altL(les, phase);
  return { svg: wrap({ w: W, h: H, defs, body: body.join(''), lang, bg: '#eceae6', title: lang === 'ar' ? alt.ar : alt.en }), w: W, h: H, alt };
}
