/**
 * Photo auto-sorting — ported from the v1 prototype and extended with learned corrections.
 * Features are computed from a 60×60 downsample: colour vs grayscale, gum/mucosa vs skin, whiteness,
 * edge density and aspect ratio.
 */

export interface ImageStats {
  gr: number;
  redness: number;
  oralFrac: number;
  skinFrac: number;
  whiteFrac: number;
  colorFrac: number;
  edgeFrac: number;
  w: number;
  h: number;
}

export function statsToFeatures(s: ImageStats): number[] {
  return [s.gr, s.redness / 100, s.oralFrac, s.skinFrac, s.whiteFrac, s.colorFrac, s.edgeFrac, Math.log(s.w / s.h)];
}

/** Pixel analysis on RGBA data of an S×S downsample. */
export function analyzePixels(d: Uint8ClampedArray, S: number, w: number, h: number): ImageStats {
  let n = 0, sr = 0, sg = 0, sb = 0, oral = 0, skin = 0, white = 0, colored = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    sr += r; sg += g; sb += b;
    if (chroma > 28) colored++;
    if ((r + g + b) / 3 > 224) white++;
    // ORAL (gums / mucosa / lips): red-dominant AND magenta-ish (g≈b, not orange)
    if (r > 85 && r - g > 22 && g - b < 16) oral++;
    // SKIN: red-dominant but clearly ORANGE (g notably > b)
    else if (r > 100 && r > g && g > b && g - b >= 16 && r - g >= 20 && r - g < 80) skin++;
    n++;
  }
  let edges = 0;
  const gl = (i: number) => (d[i] + d[i + 1] + d[i + 2]) / 3;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const gx = x < S - 1 ? Math.abs(gl(i) - gl(i + 4)) : 0;
      const gy = y < S - 1 ? Math.abs(gl(i) - gl(i + S * 4)) : 0;
      if (gx + gy > 55) edges++;
    }
  return {
    gr: sg / n / (sr / n || 1),
    redness: (sr - (sg + sb) / 2) / n,
    oralFrac: oral / n,
    skinFrac: skin / n,
    whiteFrac: white / n,
    colorFrac: colored / n,
    edgeFrac: edges / n,
    w: w || 1,
    h: h || 1,
  };
}

/** Strong filename hints only (null when the name isn't descriptive). */
export function classifyByName(name: string): string | null {
  const n = (name || '').toLowerCase();
  if (/opg|pano|orthopan|\bdpt\b|\bopt\b|panoram/.test(n)) return 'opg';
  if (/ceph|lateral|\blat\b/.test(n)) return 'ceph';
  if (/trac|superimp|\bpa\b.?ceph|cbct|periapical|\bpa\b|bitewing|\bbw\b|radiograph|xray|x-ray|working.?length/.test(n)) return 'rad';
  if (/final|debond|\bafter\b|result|post.?ttt|end.?ttt|post.?op/.test(n)) return 'final';
  if (/during|progress|mid.?ttt|pre.?op|before/.test(n)) return 'during';
  if (/occlus|buccal|intra|overjet|\bob\b|\boj\b|shade/.test(n)) return 'intra';
  if (/profile|portrait|smile|\brest\b|3\s*[/-]\s*4|three.?quarter|extraoral|\bface\b/.test(n)) return 'face';
  return null;
}

/** Returns a photo *kind* (face/intra/opg/ceph/rad/during/final). */
export function classify(name: string, stats: ImageStats | null): string {
  const byName = classifyByName(name);
  if (byName) return byName;
  if (!stats) return 'face';
  const ar = stats.w / stats.h;
  if (stats.oralFrac >= 0.16 && stats.oralFrac >= stats.skinFrac * 0.9) return 'intra';
  if (stats.oralFrac >= 0.1 && stats.oralFrac > stats.skinFrac && stats.redness > 35) return 'intra';
  if (stats.skinFrac >= 0.12) return 'face';
  if ((stats.colorFrac > 0.025 || stats.whiteFrac > 0.4) && stats.oralFrac < 0.1) return 'rad';
  if (ar >= 1.2) return 'opg';
  if (ar <= 0.95) return 'ceph';
  return 'rad';
}

export interface Correction {
  features: number[];
  nameHint: string;
  to: string;
}

/**
 * Words that cameras, phones and chat apps put in EVERY file name ("IMG_2031", "IMG-20260928-WA0027", "Screenshot_2026…", "PXL_…").
 * A name made only of these says nothing about the photo, so it must never teach the sorter: one correction of a WhatsApp photo
 * would otherwise send every later WhatsApp photo to the same category, whatever it shows.
 */
const GENERIC_WORDS = new Set([
  'img', 'image', 'photo', 'pic', 'picture', 'dsc', 'dscn', 'dcim', 'pxl', 'screenshot', 'screen', 'shot', 'whatsapp', 'wa', 'scan', 'file',
  'jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'cam', 'camera', 'mvimg', 'received', 'download', 'downloads', 'copy', 'edited', 'new', 'untitled',
  'snapshot', 'capture', 'export', 'p', 'e',
  // filler words in chat-app names ("WhatsApp Image 2026-09-28 at 10.12.03")
  'at', 'am', 'pm', 'on', 'in', 'of', 'the', 'a', 'and',
]);

/** Does this name hint carry no real word (only camera / chat-app boilerplate, or too short to mean anything)? */
export function isGenericHint(hint: string): boolean {
  if (hint.length < 3) return true;
  return hint.split(' ').every((w) => GENERIC_WORDS.has(w));
}

/** Filename stem without numbers/extension — "IMG_2031.jpg" → "img", "front smile 2.png" → "front smile". */
export function nameHint(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, '')
    .replace(/[\d_\-.()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Nearest-neighbour override from the dentist's own corrections: if this photo has the same descriptive
 * filename as one they previously moved, or looks almost identical, use the category they chose.
 */
export function correctedCategory(features: number[] | null, name: string, corrections: Correction[]): string | null {
  const hint = nameHint(name);
  if (!isGenericHint(hint)) {
    const same = corrections.filter((c) => c.nameHint === hint);
    if (same.length) return same[same.length - 1].to;
  }
  if (!features) return null;
  let best: Correction | null = null;
  let bestD = Infinity;
  for (const c of corrections) {
    let d = 0;
    for (let i = 0; i < Math.min(features.length, c.features.length); i++) d += (features[i] - c.features[i]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best && bestD < 0.004 ? best.to : null;
}
