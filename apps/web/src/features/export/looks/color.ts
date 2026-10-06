/**
 * Small, pure colour toolkit for the export looks: hex <-> RGB/HSL, WCAG contrast, and "nudge the lightness until the text is
 * readable". No DOM, no globals, so it is trivial to test. Colours are 6-digit hex strings without the "#" (what PowerPoint wants).
 */

export type Rgb = [number, number, number];
export type Hsl = [number, number, number];

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

export function hexToRgb(hex: string): Rgb {
  let h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return [0, 0, 0];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function rgbToHex([r, g, b]: Rgb): string {
  const x = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  return (x(r) + x(g) + x(b)).toUpperCase();
}

/** Hue 0-360, saturation and lightness 0-1. */
export function rgbToHsl([r, g, b]: Rgb): Hsl {
  const rr = r / 255, gg = g / 255, bb = b / 255;
  const max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === rr) h = ((gg - bb) / d) % 6;
  else if (max === gg) h = (bb - rr) / d + 2;
  else h = (rr - gg) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, clamp(s), l];
}

export function hslToRgb([h, s, l]: Hsl): Rgb {
  const hh = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b]: Rgb = hh < 60 ? [c, x, 0] : hh < 120 ? [x, c, 0] : hh < 180 ? [0, c, x] : hh < 240 ? [0, x, c] : hh < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

export const hexToHsl = (hex: string): Hsl => rgbToHsl(hexToRgb(hex));
export const hslToHex = (hsl: Hsl): string => rgbToHex(hslToRgb(hsl));

/** WCAG relative luminance (0 black .. 1 white). */
export function luminance(hex: string): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/** WCAG contrast ratio, 1 (identical) .. 21 (black on white). */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a), lb = luminance(b);
  const hi = Math.max(la, lb), lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/** The WCAG thresholds the looks aim for: normal text and large text (18pt, or 14pt bold, and up). */
export const TEXT_CONTRAST = 4.5;
export const LARGE_TEXT_CONTRAST = 3;

/**
 * Move `fg` towards darker or lighter (hue and saturation kept) until it reaches `min` contrast against `bg`. Goes away from the
 * background (darker on a light background, lighter on a dark one). If even the extreme is not enough (it cannot happen for a
 * contrast up to 7 against any colour) black or white is returned, whichever reads better.
 */
export function ensureContrast(fg: string, bg: string, min = TEXT_CONTRAST): string {
  if (contrastRatio(fg, bg) >= min) return fg.toUpperCase();
  const [h, s, l] = hexToHsl(fg);
  const darker = luminance(bg) > 0.18;
  const step = darker ? -0.01 : 0.01;
  for (let L = l; L >= 0 && L <= 1; L = Math.round((L + step) * 100) / 100) {
    const cand = hslToHex([h, s, L]);
    if (contrastRatio(cand, bg) >= min) return cand;
  }
  const bw = contrastRatio('000000', bg) >= contrastRatio('FFFFFF', bg) ? '000000' : 'FFFFFF';
  return bw;
}

/** Mix two colours: t = 0 gives `a`, 1 gives `b`. */
export function mix(a: string, b: string, t: number): string {
  const x = hexToRgb(a), y = hexToRgb(b);
  return rgbToHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

/** Same colour with a new lightness (and optionally saturation). */
export function withLightness(hex: string, l: number, s?: number): string {
  const [h, s0] = hexToHsl(hex);
  return hslToHex([h, s ?? s0, clamp(l)]);
}

/** Distance between two hues in degrees (0-180). */
export const hueDistance = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/** The candidate that reads best on `bg` (the highest contrast ratio; the first one wins a tie). */
export function bestOn(bg: string, candidates: readonly string[]): string {
  return candidates.reduce((best, c) => (contrastRatio(c, bg) > contrastRatio(best, bg) ? c : best), candidates[0]!);
}
