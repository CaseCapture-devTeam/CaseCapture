import { useEffect, useState } from 'react';
import { hexToHsl, hslToHex, hueDistance, rgbToHex, rgbToHsl } from './color';

/** The two colours the clinic's logo is known by. */
export interface BrandPalette {
  primary: string;
  accent: string;
  /** false when the logo had only one usable colour and the accent was derived from the primary. */
  accentFromLogo: boolean;
}

interface Cluster {
  n: number;
  r: number;
  g: number;
  b: number;
  hue: number;
  light: number;
}

/**
 * Pick the primary and accent colours of a picture, from its RGBA pixels (as a canvas gives them). Pure.
 *
 * Quantises to 4 bits per channel, ignores see-through pixels, near-white, near-black and greys (backgrounds, outlines and text
 * are never the brand colour), groups what is left into colours of similar hue and lightness, and takes the biggest group as the
 * primary and the biggest clearly different group as the accent. Returns null when no usable colour is left (a black-and-white
 * logo, or an empty picture): the caller then falls back to the default look.
 */
export function extractPalette(data: ArrayLike<number>): BrandPalette | null {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  let counted = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const [, s, l] = rgbToHsl([r, g, b]);
    if (l > 0.92 || l < 0.1 || s < 0.22) continue;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const cur = buckets.get(key);
    if (cur) {
      cur.n++;
      cur.r += r;
      cur.g += g;
      cur.b += b;
    } else buckets.set(key, { n: 1, r, g, b });
    counted++;
  }
  if (counted < 12) return null;

  // Greedy grouping: biggest buckets first; a bucket joins a group close to it in hue and lightness.
  const clusters: Cluster[] = [];
  for (const bk of [...buckets.values()].sort((a, b) => b.n - a.n)) {
    const [h, , l] = rgbToHsl([bk.r / bk.n, bk.g / bk.n, bk.b / bk.n]);
    const home = clusters.find((c) => hueDistance(c.hue, h) < 20 && Math.abs(c.light - l) < 0.28);
    if (home) {
      home.n += bk.n;
      home.r += bk.r;
      home.g += bk.g;
      home.b += bk.b;
      [home.hue, , home.light] = rgbToHsl([home.r / home.n, home.g / home.n, home.b / home.n]);
    } else clusters.push({ n: bk.n, r: bk.r, g: bk.g, b: bk.b, hue: h, light: l });
  }
  clusters.sort((a, b) => b.n - a.n);
  const hexOf = (c: Cluster) => rgbToHex([c.r / c.n, c.g / c.n, c.b / c.n]);
  const primary = clusters[0];
  const second = clusters.slice(1).find((c) => c.n >= counted * 0.04 && (hueDistance(c.hue, primary.hue) >= 25 || Math.abs(c.light - primary.light) >= 0.25));
  if (second) return { primary: hexOf(primary), accent: hexOf(second), accentFromLogo: true };
  // One colour only: the accent is its neighbour on the colour wheel, a little brighter.
  const [h, s, l] = hexToHsl(hexOf(primary));
  return { primary: hexOf(primary), accent: hslToHex([h + 28, Math.min(1, s), Math.min(0.6, Math.max(0.4, l))]), accentFromLogo: false };
}

/* ---------- reading the logo (browser only) ---------- */

const MAX_SIDE = 96;

async function loadPixels(dataUrl: string): Promise<Uint8ClampedArray | null> {
  if (typeof document === 'undefined' || !dataUrl) return null;
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = dataUrl;
    await img.decode();
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round((img.naturalWidth || 1) * k));
    const h = Math.max(1, Math.round((img.naturalHeight || 1) * k));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(img, 0, 0, w, h);
    return g.getImageData(0, 0, w, h).data;
  } catch {
    return null;
  }
}

/** Cheap fingerprint of a data URL for the cache key (length plus a sample of its characters). */
function logoKey(dataUrl: string): string {
  let h = 5381;
  const step = Math.max(1, Math.floor(dataUrl.length / 512));
  for (let i = 0; i < dataUrl.length; i += step) h = (Math.imul(h, 33) + dataUrl.charCodeAt(i)) | 0;
  return `${dataUrl.length}:${(h >>> 0).toString(36)}`;
}

const cache = new Map<string, BrandPalette | null>();
const pending = new Map<string, Promise<BrandPalette | null>>();

/** The brand colours of a logo, worked out on this device and remembered per logo. null = no logo or no usable colour. */
export function paletteForLogo(dataUrl: string | null | undefined): Promise<BrandPalette | null> {
  if (!dataUrl) return Promise.resolve(null);
  const key = logoKey(dataUrl);
  if (cache.has(key)) return Promise.resolve(cache.get(key)!);
  let p = pending.get(key);
  if (!p) {
    p = loadPixels(dataUrl)
      .then((px) => (px ? extractPalette(px) : null))
      .then((pal) => {
        cache.set(key, pal);
        pending.delete(key);
        return pal;
      });
    pending.set(key, p);
  }
  return p;
}

/** The cached palette, if this logo was already read (no work). */
export function cachedPalette(dataUrl: string | null | undefined): BrandPalette | null | undefined {
  return dataUrl ? cache.get(logoKey(dataUrl)) : null;
}

export function clearPaletteCache() {
  cache.clear();
  pending.clear();
}

/** React: the palette of the clinic logo, read once per logo. `ready` is false while the logo is still being read. */
export function useBrandPalette(logoDataUrl: string | null | undefined): { palette: BrandPalette | null; ready: boolean } {
  const [state, setState] = useState<{ key: string; palette: BrandPalette | null } | null>(() => {
    const hit = cachedPalette(logoDataUrl);
    return hit === undefined || !logoDataUrl ? null : { key: logoKey(logoDataUrl), palette: hit };
  });
  useEffect(() => {
    let live = true;
    if (!logoDataUrl) return;
    void paletteForLogo(logoDataUrl).then((palette) => {
      if (live) setState({ key: logoKey(logoDataUrl), palette });
    });
    return () => {
      live = false;
    };
  }, [logoDataUrl]);
  if (!logoDataUrl) return { palette: null, ready: true };
  const current = state && state.key === logoKey(logoDataUrl);
  return { palette: current ? state.palette : null, ready: !!current };
}
