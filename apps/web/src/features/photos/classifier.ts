/**
 * Photo auto-sorting. Features are computed from a 60×60 downsample: colour vs grayscale (after a white-balance step, so a warm or cool
 * light does not change what a photo is), skin, gum/mucosa and teeth (found by colour, teeth only counted when they sit beside gum), edge
 * density and aspect ratio. `sortPhoto` turns them (and, when the browser could run it, a face check, see faceDetect.ts) into a kind AND
 * an honest "sure / not sure": a photo the rules cannot place goes to "Not sorted yet" instead of a wrong category.
 */

export interface ImageStats {
  gr: number;
  redness: number;
  /** Gum / mucosa / lip red-pink pixels (NOT skin). Alone it says little: see `gumTeethFrac`. */
  oralFrac: number;
  /** Skin pixels: any tone, light or dark, found with a white-balanced YCbCr + hue test. */
  skinFrac: number;
  whiteFrac: number;
  /** Share of pixels with real colour AFTER the white-balance step (a photo of an X-ray on a tinted screen is still grayscale). */
  colorFrac: number;
  edgeFrac: number;
  w: number;
  h: number;
  /** Teeth-like pixels (bright, hardly coloured). */
  teethFrac?: number;
  /** Teeth-like pixels that sit right beside gum / mucosa: the mark of a real mouth view (a white wall or a white scarf is not). */
  gumTeethFrac?: number;
  /** Mean colourfulness after the white-balance step (0 for a pure gray picture). */
  chroma?: number;
  /** Skin pixels in the middle of the frame, as a share of the middle (a face is there; the frame of a desk or a wall is not). */
  skinCenterFrac?: number;
  /** Mean colourfulness after a FULL gray-world correction (an X-ray photographed from a tinted screen is gray again), and the share of such pixels with real colour. */
  grayChroma?: number;
  grayColorFrac?: number;
  /** Share of very dark pixels (the black of a film). */
  darkFrac?: number;
  /** Share of the frame's border pixels that have the border's own most common colour: a 3D scan render sits on one flat background, a photo's border is cheek, lips, a retractor, a wall. */
  borderUniform?: number;
  /** Share of neighbouring pixel pairs inside the picture that are nearly equal: a rendered scan's surfaces are plastic-smooth, a photo has texture and grain. */
  smoothFrac?: number;
}

export function statsToFeatures(s: ImageStats): number[] {
  return [s.gr, s.redness / 100, s.oralFrac, s.skinFrac, s.whiteFrac, s.colorFrac, s.edgeFrac, Math.log(s.w / s.h)];
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

const NONE = 0;
const SKIN = 1;
const MUCOSA = 2;
const TEETH = 3;

/**
 * What one (white-balanced) pixel is. Skin: YCbCr range (Cr 133–173, Cb 77–127) with an orange hue guard, any skin tone from very light to
 * very dark. Mucosa (gum, lip, tongue, palate): red-pink hue (it is NOT orange, which keeps brown skin out). Teeth: bright and hardly coloured.
 */
export function pixelClass(R: number, G: number, B: number): number {
  const mx = Math.max(R, G, B);
  const mn = Math.min(R, G, B);
  const ch = mx - mn;
  const sat = mx > 0 ? ch / mx : 0;
  const Y = 0.299 * R + 0.587 * G + 0.114 * B;
  let hue = 0;
  if (ch > 0) {
    if (mx === R) hue = 60 * (((G - B) / ch + 6) % 6);
    else if (mx === G) hue = 60 * ((B - R) / ch + 2);
    else hue = 60 * ((R - G) / ch + 4);
  }
  if (Y >= 175 && sat <= 0.2 && (sat < 0.06 || (hue >= 15 && hue <= 75))) return TEETH;
  const Cb = 128 - 0.168736 * R - 0.331264 * G + 0.5 * B;
  const Cr = 128 + 0.5 * R - 0.418688 * G - 0.081312 * B;
  if (Y >= 40 && Cb >= 77 && Cb <= 127 && Cr >= 133 && Cr <= 173 && hue >= 5 && hue <= 50 && sat >= 0.1 && sat <= 0.75) return SKIN;
  if (R >= 80 && Y >= 30 && Y <= 215 && sat >= 0.25 && (hue >= 330 || hue <= 12)) return MUCOSA;
  return NONE;
}

/** Bright and not very coloured: could be a tooth (also one lit by a warm lamp, which the strict TEETH class leaves to skin). Only used beside gum, see `analyzePixels`. */
function toothLike(R: number, G: number, B: number): boolean {
  const mx = Math.max(R, G, B);
  const mn = Math.min(R, G, B);
  const Y = 0.299 * R + 0.587 * G + 0.114 * B;
  const sat = mx > 0 ? (mx - mn) / mx : 0;
  if (Y < 185 || sat > 0.34) return false;
  if (sat < 0.06) return true;
  return R >= G && G >= B && (G - B) / (mx - mn || 1) >= 0.3; // yellowish-white or ivory, not pink and not blue
}

/** Pixel analysis on RGBA data of an S×S downsample. */
export function analyzePixels(d: Uint8ClampedArray, S: number, w: number, h: number): ImageStats {
  const n = d.length / 4;
  let sr = 0, sg = 0, sb = 0, white = 0;
  // White balance: the average tint of the NEUTRAL pixels (walls, teeth, sclera, X-ray gray) says what the light did. A frame full of
  // skin has few neutral pixels, so it is left alone; the correction is limited, so it can never turn skin gray.
  let nr = 0, ng = 0, nb = 0, nn = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    sr += r; sg += g; sb += b;
    const lum = (r + g + b) / 3;
    if (lum > 224) white++;
    if (Math.max(r, g, b) - Math.min(r, g, b) < 30 && lum > 40 && lum < 250) {
      nr += r; ng += g; nb += b; nn++;
    }
  }
  let kr = 1, kg = 1, kb = 1;
  if (nn >= n * 0.08) {
    const m = (nr + ng + nb) / 3;
    kr = clamp(m / nr, 0.8, 1.25);
    kg = clamp(m / ng, 0.8, 1.25);
    kb = clamp(m / nb, 0.8, 1.25);
  }
  const cls = new Uint8Array(n);
  const loose = new Uint8Array(n);
  // Full gray-world gains, only for the "is this a gray picture under a tinted light?" question.
  const mr = sr / n || 1, mg = sg / n || 1, mb = sb / n || 1;
  const mm = (mr + mg + mb) / 3;
  let skin = 0, oral = 0, teeth = 0, colored = 0, chromaSum = 0, skinCentre = 0, grayChromaSum = 0, grayColored = 0, dark = 0;
  for (let p = 0, i = 0; i < d.length; i += 4, p++) {
    {
      const r = d[i] * (mm / mr), g = d[i + 1] * (mm / mg), b = d[i + 2] * (mm / mb);
      const gc = Math.max(r, g, b) - Math.min(r, g, b);
      grayChromaSum += gc;
      if (gc > 28) grayColored++;
      if ((d[i] + d[i + 1] + d[i + 2]) / 3 < 45) dark++;
    }
    const R = clamp(d[i] * kr, 0, 255), G = clamp(d[i + 1] * kg, 0, 255), B = clamp(d[i + 2] * kb, 0, 255);
    const ch = Math.max(R, G, B) - Math.min(R, G, B);
    chromaSum += ch;
    if (ch > 28) colored++;
    const c = pixelClass(R, G, B);
    cls[p] = c;
    if (c !== MUCOSA && toothLike(R, G, B)) loose[p] = 1;
    if (c === SKIN) {
      skin++;
      const x = p % S, y = (p - x) / S;
      if (x >= S * 0.2 && x < S * 0.8 && y >= S * 0.1 && y < S * 0.9) skinCentre++;
    } else if (c === MUCOSA) oral++;
    else if (c === TEETH) teeth++;
  }
  // Tooth-like pixels that have gum within 3 pixels (a 7×7 window) of them.
  let gumTeeth = 0;
  if (oral > 0) {
    const W = S + 1;
    const ii = new Int32Array(W * W);
    for (let y = 0; y < S; y++) {
      let row = 0;
      for (let x = 0; x < S; x++) {
        row += cls[y * S + x] === MUCOSA ? 1 : 0;
        ii[(y + 1) * W + x + 1] = ii[y * W + x + 1] + row;
      }
    }
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        if (!loose[y * S + x]) continue;
        const x0 = Math.max(0, x - 3), x1 = Math.min(S, x + 4), y0 = Math.max(0, y - 3), y1 = Math.min(S, y + 4);
        const cnt = ii[y1 * W + x1] - ii[y0 * W + x1] - ii[y1 * W + x0] + ii[y0 * W + x0];
        if (cnt >= 2) gumTeeth++;
      }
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
  // the border: how much of it is ONE colour (quantised to 16 levels per channel, the most common bin and its neighbours count)
  const bins = new Map<number, number>();
  let borderN = 0;
  const binOf = (i: number) => ((d[i]! >> 4) << 8) | ((d[i + 1]! >> 4) << 4) | (d[i + 2]! >> 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      if (x > 1 && x < S - 2 && y > 1 && y < S - 2) continue;
      const k = binOf((y * S + x) * 4);
      bins.set(k, (bins.get(k) ?? 0) + 1);
      borderN++;
    }
  let topBin = -1;
  let topCount = 0;
  for (const [k, v] of bins) if (v > topCount) [topBin, topCount] = [k, v];
  let near = 0;
  if (topBin >= 0)
    for (const [k, v] of bins) {
      const dr = Math.abs((k >> 8) - (topBin >> 8)), dg = Math.abs(((k >> 4) & 15) - ((topBin >> 4) & 15)), db = Math.abs((k & 15) - (topBin & 15));
      if (dr <= 1 && dg <= 1 && db <= 1) near += v;
    }
  // smoothness inside the frame: neighbouring pixels within 2 levels of each other, among those that are not on an edge
  let pairs = 0, flat = 0;
  for (let y = 2; y < S - 2; y++)
    for (let x = 2; x < S - 3; x++) {
      const i = (y * S + x) * 4;
      const dl = Math.abs(gl(i) - gl(i + 4));
      if (dl > 20) continue;
      pairs++;
      if (dl <= 2) flat++;
    }
  return {
    borderUniform: borderN ? near / borderN : 0,
    smoothFrac: pairs ? flat / pairs : 0,
    gr: sg / n / (sr / n || 1),
    redness: (sr - (sg + sb) / 2) / n,
    oralFrac: oral / n,
    skinFrac: skin / n,
    whiteFrac: white / n,
    colorFrac: colored / n,
    edgeFrac: edges / n,
    w: w || 1,
    h: h || 1,
    teethFrac: teeth / n,
    gumTeethFrac: gumTeeth / n,
    chroma: chromaSum / n,
    skinCenterFrac: skinCentre / (S * 0.6 * S * 0.8),
    grayChroma: grayChromaSum / n,
    grayColorFrac: grayColored / n,
    darkFrac: dark / n,
  };
}

/** A file name that says it is an intraoral SCAN (the scanner brands and their export words). */
export const SCAN_NAME = /\bscan|\bstl\b|\bply\b|\bobj\b|3shape|trios|itero|medit|primescan|carestream|exocad|dentalwings|intra.?oral.?scan/i;

/**
 * Is this picture an INTRAORAL SCAN (a 3D model rendered by the scanner's software) rather than a camera photo? Cheap clues only, no model:
 *   - colour (a scan is never gray), no skin, some tooth or gum colour;
 *   - the border is one flat background (renders sit on black, white, gray or a soft gradient), most of the frame is plastic-smooth;
 *   - no camera in the file (the scanner software exports with no maker; a phone photo names its maker, and then it is never a scan).
 * `sure` only when the clues are strong; a WhatsApp photo has lost its camera too, so a missing camera never decides alone.
 */
export function looksLikeScan(name: string, stats: ImageStats | null, camera: boolean | null | undefined): { scan: boolean; sure: boolean; why: string } {
  if (SCAN_NAME.test(name || '') && !/scan(ned)?[ _-]?(doc|page|report|letter)/i.test(name || '')) return { scan: true, sure: true, why: 'file name of a scan' };
  const no = { scan: false, sure: false, why: '' };
  if (!stats || camera === true || isGrayscale(stats) || stats.skinFrac >= 0.04) return no;
  const tissue = (stats.teethFrac ?? 0) + stats.oralFrac + stats.whiteFrac;
  const border = stats.borderUniform ?? 0;
  const smooth = stats.smoothFrac ?? 0;
  if (border >= 0.75 && smooth >= 0.55 && tissue >= 0.08) return { scan: true, sure: border >= 0.85 && smooth >= 0.65, why: 'flat background, smooth surfaces, no camera' };
  return no;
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

/** What a face check found in a photo (see faceDetect.ts). Where a verdict is asked for, `null`/`undefined` = the check did not run (no detector in this browser, or it could not load). */
export interface FaceEvidence {
  /** A face was found. */
  found: boolean;
  /** 0..1 */
  score: number;
  /** How much of the picture the face covers, 0..1. */
  areaFrac: number;
  /** A side view (only one eye, or the eyes very close together). */
  sideways: boolean;
}

/** What `sortPhoto` decided. `sure: false` = the evidence is weak or disagrees: the photo should wait in "Not sorted yet" with `kind` only as the best guess. */
export interface Verdict {
  kind: string;
  sure: boolean;
  /** Short English reason, for tests, the issue log and reports; never shown to the dentist. */
  why: string;
  /** What decided: the file name, the face check, the gray-picture rules (X-ray), the colour rules, or nothing (not sure). The learned parts (the dentist's own corrections, the shared sorter) come in decide.ts. */
  source: 'name' | 'face' | 'xray' | 'colour' | 'none';
}

/** A picture with (almost) no colour of its own: an X-ray, also one photographed from a tinted screen. */
export function isGrayscale(s: ImageStats): boolean {
  if (s.skinFrac >= 0.03 || s.oralFrac >= 0.03) return false;
  if ((s.chroma ?? 99) < 11 && s.colorFrac < 0.06) return true;
  // under a tinted light the plain test fails; a film still has a big black part, and is gray once the tint is taken out
  return (s.grayChroma ?? 99) < 9 && (s.grayColorFrac ?? 1) < 0.05 && (s.darkFrac ?? 0) >= 0.12;
}

/**
 * The kind of a photo and whether the sorter is sure. Order: a descriptive file name; a face the detector found; X-ray (gray only);
 * mouth view (gum AND teeth AND a mouth-filled frame); face (skin-dominant, little mouth); everything else is not sure.
 * A photo with real colour can never be an X-ray kind (opg / ceph / rad): those are gray.
 */
export function sortPhoto(name: string, stats: ImageStats | null, face?: FaceEvidence | null): Verdict {
  const byName = classifyByName(name);
  // an X-ray word in the name of a COLOUR photo is a coincidence (a "PA" in a patient's initials, "lateral" for a side view): the colours win, a photo with colour is never an X-ray
  const xrayName = byName === 'opg' || byName === 'ceph' || byName === 'rad';
  // (a coloured ceph tracing keeps its name: only a picture that clearly shows a mouth or a face is a photo)
  const clearlyColour = !!stats && !isGrayscale(stats) && stats.oralFrac + stats.skinFrac >= 0.15;
  if (byName && !(xrayName && clearlyColour)) return { kind: byName, sure: true, why: 'file name', source: 'name' };
  if (!stats) return face?.found ? { kind: 'face', sure: true, why: 'face found', source: 'face' } : { kind: 'face', sure: false, why: 'pixels unreadable', source: 'none' };
  const ar = stats.w / stats.h;
  const skin = stats.skinFrac;
  const oral = stats.oralFrac;
  const gumTeeth = stats.gumTeethFrac ?? 0;
  // a mouth-filled frame: gum + teeth together (most of the teeth sit beside gum: a white wall does not), mouth tissue not smaller than skin
  const teeth = stats.teethFrac ?? 0;
  const mouthFrame = oral >= 0.1 && gumTeeth >= 0.03 && gumTeeth >= teeth * 0.3 && oral >= skin * 0.8;

  // a face of some size beats everything colour can say; a small "face" inside a mouth view is a lip or a reflection, not a face. A picture made of mouth tissue (gum, palate, tongue) with
  // no skin at all is a mouth view, whatever the face finder thought it saw in the teeth (a real face has a little lip and a lot of skin). With no skin to confirm it, a face needs a high score.
  const mouthTissueOnly = oral >= 0.2 && skin < 0.05;
  const confirmed = skin >= 0.02 || (face?.score ?? 0) >= 0.8;
  // a weak "face" in a LANDSCAPE mouth view is the mouth itself (lips and teeth fool the finder): it fills most of the frame or is a small blob. Real faces score high, or sit in a
  // portrait-like frame at a face's size. (Measured on real photos: faces 0.84-0.95; mouths taken for faces 0.53-0.63, covering 0.67-0.71 or 0.13 of a landscape frame.)
  const weakFace = !!face && face.score < 0.75;
  const mouthLike = weakFace && mouthFrame && ar >= 1.25 && (face!.areaFrac >= 0.55 || face!.areaFrac < 0.18);
  if (face?.found && face.score >= 0.55 && face.areaFrac >= (mouthFrame ? 0.08 : 0.02) && !mouthTissueOnly && !mouthLike && confirmed && !isGrayscale(stats)) {
    return { kind: 'face', sure: true, why: face.sideways ? 'face found (side view)' : 'face found', source: 'face' };
  }

  if (isGrayscale(stats)) {
    if (ar >= 1.7) return { kind: 'opg', sure: true, why: 'gray and wide', source: 'xray' };
    // a lateral skull film, upright or landscape, with a big black background around the skull (a periapical or a bite-wing is filled by the teeth, with little black)
    if (ar >= 1.1 && ar < 1.7 && (stats.darkFrac ?? 0) >= 0.28) return { kind: 'ceph', sure: true, why: 'gray, a skull-film shape on a dark background', source: 'xray' };
    // otherwise a lateral skull film, a periapical and a bite-wing look alike: the picture alone cannot tell them apart
    if (ar >= 1.05) return { kind: 'ceph', sure: false, why: 'gray, the shape fits a skull film or a small film', source: 'xray' };
    return { kind: 'rad', sure: false, why: 'gray and tall', source: 'xray' };
  }

  if (mouthFrame && (skin < 0.12 || oral >= skin * 1.5)) return { kind: 'intra', sure: true, why: 'gum and teeth fill the frame', source: 'colour' };
  // a landscape mouth view with no real face: an intraoral photo, even when warm flash light makes the teeth read as skin
  if (mouthFrame && ar >= 1.25 && !(face?.found && face.score >= 0.75)) return { kind: 'intra', sure: true, why: 'landscape mouth view, no face', source: 'colour' };
  if (mouthFrame) return { kind: 'intra', sure: false, why: 'mouth view with a lot of skin (a close-up smile?)', source: 'colour' };
  // mouth tissue (gum, palate, tongue, cheek inside) fills most of the frame and clearly beats the skin (lips, a finger, a retractor read as skin), and no face was found:
  // an intraoral photo, even when the teeth are hard to read (shadow, flash, an occlusal mirror view)
  const faceSeen = !!face?.found && face.score >= 0.7;
  if (oral >= 0.35 && oral >= skin * 2 && !faceSeen) return { kind: 'intra', sure: true, why: 'mouth tissue fills the frame, no face', source: 'colour' };
  if (oral >= 0.3 && oral >= skin * 1.5 && !faceSeen) return { kind: 'intra', sure: false, why: 'mostly mouth tissue', source: 'colour' };
  const centred = (stats.skinCenterFrac ?? 1) >= 0.2;
  // a working face check that saw NO face disagrees with "skin means face" (a desk, a hand, a plaster model): then the colour alone is not enough
  const noFace = !!face && !face.found;
  if (skin >= 0.1 && oral < 0.06 && centred) {
    return noFace ? { kind: 'face', sure: false, why: 'skin, but the face check found no face', source: 'colour' } : { kind: 'face', sure: true, why: 'skin fills the middle of the frame, no mouth view', source: 'colour' };
  }
  if (skin >= 0.05 && oral < 0.06) return { kind: 'face', sure: false, why: centred ? 'a little skin, weak' : 'skin only at the edges of the frame', source: 'colour' };
  if (skin >= 0.05) return { kind: oral > skin ? 'intra' : 'face', sure: false, why: 'skin and mouth tissue together', source: 'colour' };
  if (oral >= 0.2 && skin < 0.03) return { kind: 'intra', sure: gumTeeth >= 0.03 && gumTeeth >= teeth * 0.3, why: 'mouth tissue, no skin', source: 'colour' };
  return { kind: stats.whiteFrac > 0.15 || teeth > 0.1 ? 'intra' : 'face', sure: false, why: 'colour photo with no clear evidence', source: 'none' };
}

/** Returns a photo *kind* (face/intra/opg/ceph/rad/during/final): the best guess, even when `sortPhoto` is not sure. */
function classify(name: string, stats: ImageStats | null, face?: FaceEvidence | null): string {
  return sortPhoto(name, stats, face).kind;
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
