/**
 * Shared helpers of the illustration code: numbers, a seeded random, colours, smooth curves, the SVG wrapper and the small
 * "Illustration" mark. Everything here is pure and deterministic.
 */
import type { ArtLang } from './types';

/** Round for SVG output (one decimal keeps the files small and the curves smooth). */
export const n1 = (v: number): string => {
  const r = Math.round(v * 10) / 10;
  return Object.is(r, -0) ? '0' : String(r);
};

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Small deterministic random generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = (seed | 0) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable number from a string (so every tooth keeps its own tiny variation). */
export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ---------------------------------------------------------------- colours

type RGB = [number, number, number];
export const hex2rgb = (h: string): RGB => {
  const s = h.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
};
export const rgb2hex = ([r, g, b]: RGB): string =>
  '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
export const mix = (a: string, b: string, t: number): string => {
  const x = hex2rgb(a);
  const y = hex2rgb(b);
  return rgb2hex([lerp(x[0], y[0], t), lerp(x[1], y[1], t), lerp(x[2], y[2], t)]);
};
/** Piecewise mix over three colours at 0, 0.5 and 1. */
export const mix3 = (c0: string, c1: string, c2: string, t: number): string =>
  t < 0.5 ? mix(c0, c1, t * 2) : mix(c1, c2, (t - 0.5) * 2);

// ---------------------------------------------------------------- geometry

export type Pt = readonly [number, number];

/** Catmull-Rom through the points, as a path (closed or open). Smooth, and passes through every point. */
export function smooth(pts: readonly Pt[], closed: boolean, tension = 0.5): string {
  const p = pts;
  const len = p.length;
  if (len < 2) return '';
  const at = (i: number): Pt => (closed ? p[((i % len) + len) % len] : p[clamp(i, 0, len - 1)]);
  let d = `M${n1(p[0][0])} ${n1(p[0][1])}`;
  const segs = closed ? len : len - 1;
  const k = tension / 3 * 2;
  for (let i = 0; i < segs; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const c1x = p1[0] + ((p2[0] - p0[0]) * k) / 2;
    const c1y = p1[1] + ((p2[1] - p0[1]) * k) / 2;
    const c2x = p2[0] - ((p3[0] - p1[0]) * k) / 2;
    const c2y = p2[1] - ((p3[1] - p1[1]) * k) / 2;
    d += `C${n1(c1x)} ${n1(c1y)} ${n1(c2x)} ${n1(c2y)} ${n1(p2[0])} ${n1(p2[1])}`;
  }
  return closed ? d + 'Z' : d;
}

export const poly = (pts: readonly Pt[], closed = true): string =>
  'M' + pts.map((q) => `${n1(q[0])} ${n1(q[1])}`).join('L') + (closed ? 'Z' : '');

// ---------------------------------------------------------------- defs registry

/** Collects gradients/filters once by id, in insertion order (deterministic output). */
export class Defs {
  private map = new Map<string, string>();
  add(id: string, xml: string): string {
    if (!this.map.has(id)) this.map.set(id, xml);
    return `url(#${id})`;
  }
  has(id: string): boolean {
    return this.map.has(id);
  }
  /** Linear gradient, objectBoundingBox units by default. stops: [offset, colour, opacity?]. */
  lin(id: string, stops: ReadonlyArray<readonly [number, string, number?]>, x1 = 0, y1 = 0, x2 = 0, y2 = 1, units = true): string {
    if (this.map.has(id)) return `url(#${id})`;
    const s = stops.map(([o, c, op]) => `<stop offset="${n1(o * 100)}%" stop-color="${c}"${op !== undefined && op !== 1 ? ` stop-opacity="${op}"` : ''}/>`).join('');
    return this.add(id, `<linearGradient id="${id}"${units ? '' : ' gradientUnits="userSpaceOnUse"'} x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${s}</linearGradient>`);
  }
  rad(id: string, stops: ReadonlyArray<readonly [number, string, number?]>, cx = 0.5, cy = 0.5, r = 0.5, fx?: number, fy?: number): string {
    if (this.map.has(id)) return `url(#${id})`;
    const s = stops.map(([o, c, op]) => `<stop offset="${n1(o * 100)}%" stop-color="${c}"${op !== undefined && op !== 1 ? ` stop-opacity="${op}"` : ''}/>`).join('');
    const f = fx !== undefined ? ` fx="${fx}" fy="${fy ?? cy}"` : '';
    return this.add(id, `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}"${f}>${s}</radialGradient>`);
  }
  blur(id: string, sd: number): string {
    return this.add(id, `<filter id="${id}" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${sd}"/></filter>`);
  }
  toString(): string {
    return [...this.map.values()].join('');
  }
}

// ---------------------------------------------------------------- the SVG wrapper and the mark

export const MARK_TEXT: Record<ArtLang, string> = { en: 'Illustration', ar: 'رسم توضيحي' };

export interface Frame {
  w: number;
  h: number;
  defs: Defs;
  body: string;
  lang: ArtLang;
  /** Dark picture (X-rays): the mark uses light text. */
  dark?: boolean;
  /** Page background of the picture. */
  bg: string;
  title: string;
}

const FONT = "system-ui,'Segoe UI',Tahoma,Arial,sans-serif";

/** The tiny corner mark: bottom-left in English, bottom-right in Arabic. Never covers the drawing (the scenes keep the corners free). */
export function markSvg(w: number, h: number, lang: ArtLang, dark: boolean): string {
  const fs = Math.round(w * 0.0145);
  const text = MARK_TEXT[lang];
  const pw = lang === 'ar' ? fs * 5.6 : fs * 6.2;
  const ph = fs * 1.9;
  const m = Math.round(w * 0.016);
  const x = lang === 'ar' ? w - m - pw : m;
  const y = h - m - ph;
  const fill = dark ? '#0b0e12' : '#ffffff';
  const tc = dark ? '#aeb8c4' : '#5d6672';
  return (
    `<g data-role="mark"><rect x="${n1(x)}" y="${n1(y)}" width="${n1(pw)}" height="${n1(ph)}" rx="${n1(ph / 2)}" fill="${fill}" opacity="0.62"/>` +
    `<text x="${n1(x + pw / 2)}" y="${n1(y + ph / 2 + fs * 0.35)}" text-anchor="middle" font-family="${FONT}" font-size="${fs}" fill="${tc}"${lang === 'ar' ? ' direction="rtl"' : ''}>${text}</text></g>`
  );
}

export function wrap(f: Frame): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f.w} ${f.h}" width="${f.w}" height="${f.h}" role="img" aria-label="${f.title}"${f.dark ? ' data-dark="1"' : ''}>` +
    `<title>${f.title}</title><defs>${f.defs.toString()}</defs>` +
    `<rect width="${f.w}" height="${f.h}" fill="${f.bg}"/>` +
    f.body +
    markSvg(f.w, f.h, f.lang, !!f.dark) +
    `</svg>`
  );
}

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Make every id in one SVG unique inside a page that holds several drawings (the contact sheet): prefix ids and their references. */
export function scopeIds(svg: string, prefix: string): string {
  return svg.replace(/\sid="([^"]+)"/g, (_m, id) => ` id="${prefix}-${id}"`).replace(/url\(#([^)]+)\)/g, (_m, id) => `url(#${prefix}-${id})`);
}
