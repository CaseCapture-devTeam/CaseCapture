import { useSyncExternalStore } from 'react';

/** Width in points of `text` set at `sizePt`. Same contract as pdf-lib's `widthOfTextAtSize`. */
export type Measure = (text: string, sizePt: number, bold: boolean, italic: boolean) => number;

/**
 * The font the preview draws with and measures with. Calibri first because that is what a PowerPoint file opens in
 * on most office computers; the others are look-alikes and the fonts the app itself ships (Latin and Arabic).
 */
export const PREVIEW_FONT_STACK = `Calibri, Carlito, 'Inter Variable', Inter, 'IBM Plex Sans Arabic', Arial, sans-serif`;

/* ---------- deterministic fallback (tests, browsers without canvas) ---------- */

const NARROW = new Set('iljtfrI.,:;\'"!|()[]{}`/\\ '.split(''));
const WIDE = new Set('mwMW@%'.split(''));

/** Width of one character as a fraction of the font size. Roughly Helvetica; stable everywhere. */
function charEm(ch: string): number {
  if (NARROW.has(ch)) return 0.28;
  if (WIDE.has(ch)) return 0.82;
  if (ch >= 'A' && ch <= 'Z') return 0.66;
  if (ch >= '0' && ch <= '9') return 0.56;
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 0x0600 && code <= 0x06ff) return 0.5; // Arabic: shaped letters average about half an em
  if (code > 0x2e80) return 1; // CJK and wide symbols
  return 0.52;
}

/** Deterministic estimate that needs no fonts. Bold is a little wider. */
export const approxMeasure: Measure = (text, sizePt, bold) => {
  let em = 0;
  for (const ch of text) em += charEm(ch);
  return em * sizePt * (bold ? 1.06 : 1);
};

/* ---------- real measurement with a cached canvas ---------- */

const REF = 100;
const MAX_CACHE = 6000;
interface MeasureCtx {
  measureText(text: string): { width: number };
  font: string;
}
let canvasCtx: MeasureCtx | null | undefined;
const cache = new Map<string, number>();
let epoch = 0;
const listeners = new Set<() => void>();

function getCanvasCtx() {
  if (canvasCtx !== undefined) return canvasCtx;
  canvasCtx = null;
  try {
    // jsdom has no canvas (and prints a "not implemented" error when asked): use the fallback there.
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return canvasCtx;
    const el = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : typeof document !== 'undefined' ? document.createElement('canvas') : null;
    const c = el?.getContext('2d') as MeasureCtx | null | undefined;
    if (c && typeof c.measureText === 'function') canvasCtx = c;
  } catch {
    canvasCtx = null;
  }
  return canvasCtx;
}

/** Measures with the browser's real fonts through an offscreen canvas. Null when canvas is not available. */
export function canvasMeasure(): Measure | null {
  const c = getCanvasCtx();
  if (!c) return null;
  return (text, sizePt, bold, italic) => {
    const key = `${bold ? 'b' : ''}${italic ? 'i' : ''}|${text}`;
    let w = cache.get(key);
    if (w === undefined) {
      c.font = `${italic ? 'italic ' : ''}${bold ? 700 : 400} ${REF}px ${PREVIEW_FONT_STACK}`;
      w = c.measureText(text).width;
      if (cache.size >= MAX_CACHE) cache.clear();
      cache.set(key, w);
    }
    return (w * sizePt) / REF;
  };
}

/** The best measurer available: real fonts in a browser, the deterministic estimate elsewhere. */
export function getMeasure(): Measure {
  return canvasMeasure() ?? approxMeasure;
}

/* ---------- font loading: re-measure when web fonts arrive ---------- */

/** Forget measured widths and tell the slides to redraw (called when a web font finishes loading). */
export function bumpFontEpoch() {
  cache.clear();
  epoch++;
  listeners.forEach((l) => l());
}

let watching = false;
function watchFonts() {
  if (watching || typeof document === 'undefined' || !document.fonts) return;
  watching = true;
  try {
    document.fonts.addEventListener?.('loadingdone', bumpFontEpoch);
    void document.fonts.ready?.then(bumpFontEpoch).catch(() => undefined);
  } catch {
    /* fonts API missing: widths from the first measurement stay */
  }
}

const subscribe = (cb: () => void) => {
  watchFonts();
  listeners.add(cb);
  return () => listeners.delete(cb);
};

/** Changes whenever fonts load, so memoised slides know to redraw. */
export function useFontEpoch(): number {
  return useSyncExternalStore(subscribe, () => epoch, () => 0);
}
