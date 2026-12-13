/** Test-only: the sorter as it was before the 2026-10-20 fix (kept so the accuracy report can show before and after on the same pictures). */
import { classifyByName } from '../classifier';

export interface OldStats {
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

/** Pixel analysis on RGBA data of an SxS downsample. */
export function oldAnalyzePixels(d: Uint8ClampedArray, S: number, w: number, h: number): OldStats {
  let n = 0, sr = 0, sg = 0, sb = 0, oral = 0, skin = 0, white = 0, colored = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    sr += r; sg += g; sb += b;
    if (chroma > 28) colored++;
    if ((r + g + b) / 3 > 224) white++;
        // ORAL (gums / mucosa / lips): red-dominant AND magenta-ish (g about b, not orange)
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

/** Returns a photo *kind* (face/intra/opg/ceph/rad/during/final). */
export function oldClassify(name: string, stats: OldStats | null): string {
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

