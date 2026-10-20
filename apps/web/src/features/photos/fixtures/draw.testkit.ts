/**
 * Test-only: drawn stand-ins for the photos a dentist adds (faces in several skin tones and lights, head scarves, smiles, a side view,
 * mouth views, X-rays), made as SVG, rasterised with `sharp` (Node) and reduced to the same 60×60 pixel grid the app analyses.
 * No real photo (and no patient) is ever used. Imported only by tests and the accuracy report; it is never part of the app.
 */
import sharp from 'sharp';

export type RGB = [number, number, number];

export const hex = (c: RGB): string => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
export const mul = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

/** Skin tones (the main colour in daylight): light, medium/olive, brown, dark. */
export const SKIN: Record<'light' | 'olive' | 'brown' | 'dark', RGB> = {
  light: [243, 205, 178],
  olive: [205, 160, 118],
  brown: [150, 98, 65],
  dark: [98, 62, 44],
};

/** A light colour cast: a gain on each channel (a warm room light, a cool one, a daylight window). */
export const CAST: Record<'none' | 'warm' | 'cool' | 'harshWarm' | 'harshCool', RGB> = {
  none: [1, 1, 1],
  warm: [1.08, 1, 0.88],
  cool: [0.92, 0.99, 1.1],
  harshWarm: [1.14, 1, 0.8],
  harshCool: [0.86, 0.98, 1.16],
};

export interface FaceOpts {
  skin: RGB;
  /** 'hair' = dark hair; otherwise the colour of a head scarf. */
  cover: RGB | 'hair';
  view?: 'front' | 'profile';
  smile?: boolean;
  /** Wall colour. */
  wall?: RGB;
  /** Clothing colour. */
  top?: RGB;
  /** Portrait (phone) or landscape. */
  landscape?: boolean;
  /** 1 = head and shoulders, 1.6 = tight close-up of the face. */
  zoom?: number;
}

const lipOf = (skin: RGB): RGB => [Math.min(220, skin[0] * 0.8 + 30), skin[1] * 0.42, skin[2] * 0.52 + 12];

/** A head-and-shoulders portrait on a 600×800 canvas (or 800×600). */
export function faceSvg(o: FaceOpts): { svg: string; w: number; h: number; faceArea: number } {
  const { skin, cover } = o;
  const wall = o.wall ?? [226, 222, 214];
  const top = o.top ?? [52, 74, 104];
  const z = o.zoom ?? 1;
  const W = o.landscape ? 800 : 600;
  const H = o.landscape ? 600 : 800;
  const cx = W / 2;
  const cy = H * 0.45;
  const rx = 120 * z;
  const ry = 160 * z;
  const lip = lipOf(skin);
  const shade = mul(skin, 0.86);
  const coverCol = cover === 'hair' ? ([32, 24, 20] as RGB) : cover;
  const profile = o.view === 'profile';
  const parts: string[] = [];
  parts.push(`<rect width="${W}" height="${H}" fill="${hex(wall)}"/>`);
  // shoulders
  parts.push(`<path d="M ${cx - 330 * z} ${H} Q ${cx - 300 * z} ${cy + ry + 60 * z} ${cx - 90 * z} ${cy + ry + 20 * z} L ${cx + 90 * z} ${cy + ry + 20 * z} Q ${cx + 300 * z} ${cy + ry + 60 * z} ${cx + 330 * z} ${H} Z" fill="${hex(top)}"/>`);
  // neck
  parts.push(`<rect x="${cx - 55 * z}" y="${cy + ry - 40 * z}" width="${110 * z}" height="${90 * z}" fill="${hex(shade)}"/>`);
  if (profile) {
    // head in side view: a rounded back, face looking to the right with nose, lips and chin
    const x0 = cx - rx;
    const x1 = cx + rx * 0.95;
    parts.push(`<path d="M ${x0} ${cy} C ${x0} ${cy - ry * 1.2} ${x1 - 40 * z} ${cy - ry * 1.15} ${x1 - 10 * z} ${cy - ry * 0.35} L ${x1 + 22 * z} ${cy + 6 * z} L ${x1 - 6 * z} ${cy + 24 * z} L ${x1 + 2 * z} ${cy + 52 * z} L ${x1 - 8 * z} ${cy + 64 * z} L ${x1 - 2 * z} ${cy + 80 * z} L ${x1 - 36 * z} ${cy + ry * 0.98} C ${x0 + 60 * z} ${cy + ry * 1.05} ${x0} ${cy + ry * 0.5} ${x0} ${cy} Z" fill="${hex(skin)}"/>`);
    // scarf / hair over the back and top of the head
    parts.push(`<path d="M ${x0 - 12 * z} ${cy + ry * 0.75} C ${x0 - 30 * z} ${cy - ry * 1.3} ${x1 - 30 * z} ${cy - ry * 1.3} ${x1 - 34 * z} ${cy - ry * 0.3} C ${cx + 10 * z} ${cy - ry * 0.2} ${cx - 20 * z} ${cy + ry * 0.2} ${cx - 10 * z} ${cy + ry * 0.7} Z" fill="${hex(coverCol)}"/>`);
    parts.push(`<ellipse cx="${cx - 6 * z}" cy="${cy + 20 * z}" rx="${14 * z}" ry="${24 * z}" fill="${hex(shade)}"/>`);
    parts.push(`<ellipse cx="${x1 - 38 * z}" cy="${cy - 8 * z}" rx="${7 * z}" ry="${5 * z}" fill="#2a1d18"/>`);
    parts.push(`<path d="M ${x1 - 10 * z} ${cy + 58 * z} q ${12 * z} ${4 * z} ${4 * z} ${12 * z}" stroke="${hex(lip)}" stroke-width="${7 * z}" fill="none" stroke-linecap="round"/>`);
  } else {
    // head scarf / hair behind and around the face
    if (cover === 'hair') parts.push(`<ellipse cx="${cx}" cy="${cy - ry * 0.18}" rx="${rx * 1.18}" ry="${ry * 1.14}" fill="${hex(coverCol)}"/>`);
    else {
      parts.push(`<path d="M ${cx - rx * 1.35} ${cy + ry * 1.25} C ${cx - rx * 1.7} ${cy - ry * 1.5} ${cx + rx * 1.7} ${cy - ry * 1.5} ${cx + rx * 1.35} ${cy + ry * 1.25} L ${cx + rx * 0.7} ${cy + ry * 1.05} L ${cx - rx * 0.7} ${cy + ry * 1.05} Z" fill="${hex(coverCol)}"/>`);
    }
    parts.push(`<defs><radialGradient id="fg" cx="50%" cy="42%" r="62%"><stop offset="0" stop-color="${hex(mul(skin, 1.05))}"/><stop offset="1" stop-color="${hex(mul(skin, 0.84))}"/></radialGradient></defs>`);
    parts.push(`<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#fg)"/>`);
    if (cover !== 'hair') parts.push(`<path d="M ${cx - rx * 1.02} ${cy - ry * 0.2} Q ${cx} ${cy - ry * 1.12} ${cx + rx * 1.02} ${cy - ry * 0.2} Q ${cx} ${cy - ry * 0.62} ${cx - rx * 1.02} ${cy - ry * 0.2} Z" fill="${hex(coverCol)}"/>`);
    else parts.push(`<path d="M ${cx - rx} ${cy - ry * 0.25} Q ${cx} ${cy - ry * 1.1} ${cx + rx} ${cy - ry * 0.25} Q ${cx} ${cy - ry * 0.7} ${cx - rx} ${cy - ry * 0.25} Z" fill="${hex(coverCol)}"/>`);
    const ey = cy - ry * 0.12;
    for (const s of [-1, 1]) {
      parts.push(`<ellipse cx="${cx + s * rx * 0.42}" cy="${ey}" rx="${19 * z}" ry="${10 * z}" fill="#f3efe9"/>`);
      parts.push(`<circle cx="${cx + s * rx * 0.42}" cy="${ey}" r="${8 * z}" fill="#2b1c14"/>`);
      parts.push(`<path d="M ${cx + s * rx * 0.42 - 24 * z} ${ey - 24 * z} h ${48 * z}" stroke="#2a1d18" stroke-width="${6 * z}" stroke-linecap="round"/>`);
    }
    parts.push(`<path d="M ${cx} ${ey + 10 * z} L ${cx - 12 * z} ${cy + ry * 0.3} L ${cx + 14 * z} ${cy + ry * 0.3}" stroke="${hex(mul(skin, 0.72))}" stroke-width="${6 * z}" fill="none" stroke-linecap="round"/>`);
    const my = cy + ry * 0.55;
    if (o.smile) {
      parts.push(`<path d="M ${cx - 52 * z} ${my} Q ${cx} ${my + 44 * z} ${cx + 52 * z} ${my} Q ${cx} ${my + 8 * z} ${cx - 52 * z} ${my} Z" fill="${hex(lip)}"/>`);
      parts.push(`<path d="M ${cx - 44 * z} ${my + 3 * z} Q ${cx} ${my + 34 * z} ${cx + 44 * z} ${my + 3 * z} Q ${cx} ${my + 10 * z} ${cx - 44 * z} ${my + 3 * z} Z" fill="#f6f1e4"/>`);
    } else {
      parts.push(`<path d="M ${cx - 38 * z} ${my} Q ${cx} ${my + 14 * z} ${cx + 38 * z} ${my} Q ${cx} ${my - 12 * z} ${cx - 38 * z} ${my} Z" fill="${hex(lip)}"/>`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join('')}</svg>`;
  return { svg, w: W, h: H, faceArea: Math.min(1, (Math.PI * rx * ry) / (W * H)) };
}

/** A mouth view with cheek retractors (a frontal intraoral photo): teeth, gum, dark mouth corners, a little lip and skin at the edges. */
export function retractorSvg(o: { teeth?: RGB; gum?: RGB; skinEdge?: RGB; skinShare?: number; w?: number; h?: number }): { svg: string; w: number; h: number } {
  const W = o.w ?? 800;
  const H = o.h ?? 600;
  const teeth = o.teeth ?? [238, 228, 205];
  const gum = o.gum ?? [214, 108, 118];
  const skinEdge = o.skinEdge ?? SKIN.olive;
  const edge = Math.round(H * (o.skinShare ?? 0.06));
  const parts: string[] = [`<rect width="${W}" height="${H}" fill="#2b0f12"/>`];
  parts.push(`<rect y="0" width="${W}" height="${edge}" fill="${hex(lipOf(skinEdge))}"/>`);
  parts.push(`<rect y="${H - edge}" width="${W}" height="${edge}" fill="${hex(lipOf(skinEdge))}"/>`);
  parts.push(`<rect y="${edge}" width="${W}" height="${H * 0.26}" fill="${hex(gum)}"/>`);
  parts.push(`<rect y="${H - edge - H * 0.26}" width="${W}" height="${H * 0.26}" fill="${hex(gum)}"/>`);
  const n = 10;
  for (let i = 0; i < n; i++) {
    const x = W * 0.08 + (i * W * 0.84) / n;
    parts.push(`<rect x="${x}" y="${edge + H * 0.22}" width="${(W * 0.84) / n - 6}" height="${H * 0.2}" rx="14" fill="${hex(teeth)}"/>`);
    parts.push(`<rect x="${x}" y="${H - edge - H * 0.42}" width="${(W * 0.84) / n - 6}" height="${H * 0.2}" rx="14" fill="${hex(mul(teeth, 0.97))}"/>`);
  }
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join('')}</svg>`, w: W, h: H };
}

/** The upper arch seen in a mouth mirror: a black field, a round mirror with palate and teeth. */
export function mirrorSvg(): { svg: string; w: number; h: number } {
  const W = 800;
  const H = 600;
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#050505"/><ellipse cx="400" cy="300" rx="330" ry="260" fill="#c9726f"/><path d="M 130 320 Q 400 -40 670 320" stroke="#efe6cf" stroke-width="64" fill="none" stroke-linecap="round" stroke-dasharray="40 8"/><ellipse cx="400" cy="300" rx="150" ry="120" fill="#b25a5d"/></svg>`,
    w: W,
    h: H,
  };
}

/** A mean-gray film with bright structure: a stand-in for an X-ray photographed from a screen. `tint` adds a screen colour cast. */
export function filmSvg(o: { w: number; h: number; tint?: RGB }): { svg: string; w: number; h: number } {
  const { w, h } = o;
  const t = o.tint ?? [1, 1, 1];
  const g = (v: number) => hex([v * t[0], v * t[1], v * t[2]]);
  const parts = [`<rect width="${w}" height="${h}" fill="${g(24)}"/>`];
  parts.push(`<ellipse cx="${w / 2}" cy="${h * 0.5}" rx="${w * 0.4}" ry="${h * 0.38}" fill="${g(96)}"/>`);
  parts.push(`<ellipse cx="${w / 2}" cy="${h * 0.55}" rx="${w * 0.28}" ry="${h * 0.2}" fill="${g(150)}"/>`);
  for (let i = 0; i < 12; i++) parts.push(`<rect x="${w * 0.3 + i * w * 0.033}" y="${h * 0.5}" width="${w * 0.022}" height="${h * 0.12}" rx="4" fill="${g(225)}"/>`);
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${parts.join('')}</svg>`, w, h };
}

/** A colour photo of something that is none of the above (a printed form, a plaster model on a desk, a poster). */
export function objectSvg(o: { w: number; h: number; paper: RGB; ink: RGB }): { svg: string; w: number; h: number } {
  const { w, h } = o;
  const parts = [`<rect width="${w}" height="${h}" fill="${hex([120, 96, 70])}"/>`, `<rect x="${w * 0.1}" y="${h * 0.06}" width="${w * 0.8}" height="${h * 0.88}" fill="${hex(o.paper)}"/>`];
  for (let i = 0; i < 14; i++) parts.push(`<rect x="${w * 0.16}" y="${h * (0.12 + i * 0.058)}" width="${w * (0.4 + ((i * 37) % 30) / 100)}" height="${h * 0.014}" fill="${hex(o.ink)}"/>`);
  parts.push(`<rect x="${w * 0.6}" y="${h * 0.1}" width="${w * 0.24}" height="${h * 0.14}" fill="${hex([40, 110, 170])}"/>`);
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${parts.join('')}</svg>`, w, h };
}

/** Deterministic noise (a small seeded generator), so a test never flickers. */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export interface Raster {
  /** RGBA of the 60×60 grid the analysis reads. */
  grid: Uint8ClampedArray;
  /** Original pixel size of the drawing (the aspect ratio the app sees). */
  w: number;
  h: number;
  /** The picture at about 256 px on its long side (RGB, for the embedding tests and for a look). */
  small: { data: Uint8Array; w: number; h: number };
}

/** SVG → the 60×60 grid. `cast` multiplies the channels (a coloured light), `noise` adds camera noise (0..12). */
export async function rasterise(svg: string, w: number, h: number, opts: { cast?: RGB; noise?: number; seed?: number } = {}): Promise<Raster> {
  const k = 256 / Math.max(w, h);
  const sw = Math.max(1, Math.round(w * k));
  const sh = Math.max(1, Math.round(h * k));
  const { data } = await sharp(Buffer.from(svg), { density: 72 }).resize(sw, sh, { fit: 'fill' }).flatten({ background: '#ffffff' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const cast = opts.cast ?? [1, 1, 1];
  const rnd = rng(opts.seed ?? 7);
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 3) {
    const n = ((rnd() + rnd() + rnd()) / 3 - 0.5) * 2 * (opts.noise ?? 0);
    for (let c = 0; c < 3; c++) out[i + c] = Math.max(0, Math.min(255, data[i + c] * cast[c] + n));
  }
  // box-average to 60×60 (the same "stretch the whole picture onto the grid" the app's canvas does)
  const S = 60;
  const grid = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const x0 = Math.floor((x * sw) / S), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / S));
      const y0 = Math.floor((y * sh) / S), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / S));
      let r = 0, g = 0, b = 0, c = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * sw + xx) * 3;
          r += out[i]; g += out[i + 1]; b += out[i + 2]; c++;
        }
      const o = (y * S + x) * 4;
      grid[o] = r / c; grid[o + 1] = g / c; grid[o + 2] = b / c; grid[o + 3] = 255;
    }
  return { grid, w, h, small: { data: out, w: sw, h: sh } };
}
