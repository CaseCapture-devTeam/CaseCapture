import { SUPPORT_IMAGE_MAX_BYTES, type SupportContextMeta, type SupportLang } from '@casecapture/shared';

/**
 * Screenshots for the support chat.
 *
 * Privacy first: a capture is taken ONCE and two copies are made from it. The "hidden" copy has every patient photo
 * pixelated and every patient name / file number covered on the finished picture itself, so it does not depend on how
 * the capture library treats a changed page. The dentist can switch to the real screen in the preview; the hidden copy is
 * the default. Nothing here ever leaves the device until the dentist presses Send.
 */

/** Marks that must stay in sync with the components: photos and patient text are tagged with these attributes. */
export const PATIENT_PHOTO_ATTR = 'data-patient-photo';
export const PATIENT_FIELD_ATTR = 'data-patient-field';
/** The support panel and its bubble carry this attribute so a capture never shows them. */
export const SUPPORT_UI_ATTR = 'data-support-ui';

export const MAX_EDGE = 1600;
export const MAX_RENDER_SCALE = 2;
const COVER_TEXT = '••••';

// ---------------------------------------------------------------- pure helpers

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The image is a screen capture (hidden by default) or a picture the dentist chose (nothing to hide automatically). */
export type PictureKind = 'capture' | 'attached';

/** Only a capture can be masked; an attached picture is sent as chosen (the dentist gets a reminder instead). */
export const shouldMask = (kind: PictureKind, hidePatientData: boolean): boolean => kind === 'capture' && hidePatientData;

/** Scale (width, height) down so the longer side is at most `max`; never enlarges. Whole pixels. */
export function fitSize(width: number, height: number, max = MAX_EDGE): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= max || longest <= 0) return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  const k = max / longest;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** Next JPEG quality to try when the file is still too big; null = give up lowering (shrink the picture instead). */
export function nextQuality(current: number): number | null {
  const next = Math.round((current - 0.1) * 100) / 100;
  return next >= 0.4 ? next : null;
}

/**
 * Remove everything from a page path that could identify something: a segment with a digit, a very long segment, or
 * anything that is not letters becomes "item"; what is left only has letters, slashes and hyphens (max 80).
 */
export function stripIds(pathname: string): string {
  const parts = pathname
    .split('?')[0]!
    .split('#')[0]!
    .split('/')
    .filter((p) => p !== '')
    .map((p) => (/^[A-Za-z]+(?:-[A-Za-z]+)*$/.test(p) && p.length <= 24 ? p : 'item'));
  const path = `/${parts.join('/')}`;
  return path.length <= 80 ? path : path.slice(0, 80).replace(/\/[^/]*$/, '') || '/';
}

export interface ContextEnv {
  appVersion: string;
  lang: SupportLang;
  theme: 'light' | 'dark';
  viewport: { width: number; height: number };
  online: boolean;
  plan: string;
}

/** What staff may see about where the dentist was: no ids, no names, nothing typed. */
export function buildContextMeta(location: { pathname: string }, env: ContextEnv): SupportContextMeta {
  const clean = (s: string, fallback: string) => (/^[\w.+-]{1,32}$/.test(s) ? s : fallback);
  return {
    path: stripIds(location.pathname),
    appVersion: clean(env.appVersion, '0.0.0'),
    lang: env.lang === 'ar' ? 'ar' : 'en',
    theme: env.theme === 'dark' ? 'dark' : 'light',
    viewport: `${Math.max(10, Math.round(env.viewport.width))}x${Math.max(10, Math.round(env.viewport.height))}`,
    online: env.online,
    plan: clean(env.plan, 'unknown'),
  };
}

/** Boxes of tagged elements, clipped to the captured area and scaled to the picture's pixels; empty or off-screen ones are dropped. */
export function toMaskRects(boxes: Rect[], view: { width: number; height: number }, scale: number): Rect[] {
  const out: Rect[] = [];
  for (const b of boxes) {
    const x0 = Math.max(0, b.x);
    const y0 = Math.max(0, b.y);
    const x1 = Math.min(view.width, b.x + b.width);
    const y1 = Math.min(view.height, b.y + b.height);
    if (x1 - x0 < 1 || y1 - y0 < 1) continue;
    out.push({ x: Math.floor(x0 * scale), y: Math.floor(y0 * scale), width: Math.ceil((x1 - x0) * scale), height: Math.ceil((y1 - y0) * scale) });
  }
  return out;
}

// ---------------------------------------------------------------- capture

export interface Captured {
  /** Patient photos pixelated, patient names and file numbers covered. */
  masked: HTMLCanvasElement;
  /** The screen exactly as it was. */
  unmasked: HTMLCanvasElement;
}

const rectsOf = (selector: string, root: ParentNode = document): Rect[] =>
  Array.from(root.querySelectorAll<HTMLElement>(selector)).map((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  });

function copyOf(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = canvas.width;
  c.height = canvas.height;
  c.getContext('2d')!.drawImage(canvas, 0, 0);
  return c;
}

/** Replace a rectangle with a coarse mosaic of itself (works in every browser, unlike canvas blur filters). */
function pixelate(canvas: HTMLCanvasElement, r: Rect) {
  const ctx = canvas.getContext('2d')!;
  const block = Math.max(12, Math.round(Math.min(r.width, r.height) / 6));
  const w = Math.max(1, Math.round(r.width / block));
  const h = Math.max(1, Math.round(r.height / block));
  const tiny = document.createElement('canvas');
  tiny.width = w;
  tiny.height = h;
  const tctx = tiny.getContext('2d')!;
  tctx.imageSmoothingEnabled = true;
  tctx.drawImage(canvas, r.x, r.y, r.width, r.height, 0, 0, w, h);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tiny, 0, 0, w, h, r.x, r.y, r.width, r.height);
  ctx.restore();
}

/** Cover a rectangle with a plain box and a row of dots. */
function cover(canvas: HTMLCanvasElement, r: Rect, scale: number) {
  const ctx = canvas.getContext('2d')!;
  ctx.save();
  ctx.fillStyle = '#d6dbe3';
  ctx.fillRect(r.x, r.y, r.width, r.height);
  ctx.fillStyle = '#4b5563';
  ctx.font = `600 ${Math.max(10, Math.min(r.height * 0.55, 18 * scale))}px sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillText(COVER_TEXT, r.x + Math.min(8 * scale, r.width / 4), r.y + r.height / 2, Math.max(10, r.width - 8));
  ctx.restore();
}

const CAPTURE_TIMEOUT_MS = 12_000;

/** Reject if `promise` takes longer than `ms` (the caller then shows the "use Attach a picture" fallback). */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('capture_timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/**
 * Take a picture of what the dentist sees (the visible part of the page, without the support panel or bubble).
 * The capture engine is loaded only now, so it is not part of the app's first download.
 */
export async function captureScreen(): Promise<Captured> {
  const { default: html2canvas } = await import('html2canvas-pro');
  const scale = Math.min(Math.max(window.devicePixelRatio || 1, 1), MAX_RENDER_SCALE);
  const view = { width: window.innerWidth, height: window.innerHeight };
  // Measure the tagged elements before rendering: the picture is of this exact moment.
  const photos = toMaskRects(rectsOf(`[${PATIENT_PHOTO_ATTR}]`), view, scale);
  const fields = toMaskRects(rectsOf(`[${PATIENT_FIELD_ATTR}]`), view, scale);
  // Some phones and browsers stall while rendering a whole page; never leave the dentist waiting on a spinner.
  const render = html2canvas(document.documentElement, {
    scale,
    x: window.scrollX,
    y: window.scrollY,
    width: view.width,
    height: view.height,
    windowWidth: view.width,
    windowHeight: view.height,
    useCORS: true,
    logging: false,
    backgroundColor: getComputedStyle(document.body).backgroundColor || '#ffffff',
    ignoreElements: (el) => el.hasAttribute(SUPPORT_UI_ATTR) || el.hasAttribute('data-support-bubble'),
  });
  const base = await withTimeout(render, CAPTURE_TIMEOUT_MS);
  const masked = copyOf(base);
  for (const r of photos) pixelate(masked, r);
  for (const r of fields) cover(masked, r, scale);
  return { masked, unmasked: base };
}

// ---------------------------------------------------------------- shrinking

export interface Shrunk {
  blob: Blob;
  width: number;
  height: number;
}

async function toBitmapSource(source: HTMLCanvasElement | Blob): Promise<{ draw: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (source instanceof HTMLCanvasElement) return { draw: source, width: source.width, height: source.height, close: () => undefined };
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(source);
      return { draw: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      /* fall through to an <img> */
    }
  }
  const url = URL.createObjectURL(source);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { draw: img, width: img.naturalWidth, height: img.naturalHeight, close: () => undefined };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const toBlob = (canvas: HTMLCanvasElement, quality: number): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/jpeg', quality));

/**
 * A JPEG of at most 1600 px on the longer side and at most 1.5 MB: quality starts at 0.8 and drops until it fits,
 * then the picture itself shrinks. A picture chosen from the gallery goes through here too (it is often several MB).
 */
export async function downscale(source: HTMLCanvasElement | Blob, opts: { maxEdge?: number; maxBytes?: number } = {}): Promise<Shrunk> {
  const maxBytes = opts.maxBytes ?? SUPPORT_IMAGE_MAX_BYTES;
  const src = await toBitmapSource(source);
  try {
    let edge = opts.maxEdge ?? MAX_EDGE;
    for (let round = 0; round < 6; round++) {
      const size = fitSize(src.width, src.height, edge);
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d')!;
      // A flat white base: a transparent PNG would turn black as a JPEG.
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size.width, size.height);
      ctx.drawImage(src.draw, 0, 0, size.width, size.height);
      let quality: number | null = 0.8;
      while (quality !== null) {
        const blob = await toBlob(canvas, quality);
        if (blob.size <= maxBytes) return { blob, width: size.width, height: size.height };
        quality = nextQuality(quality);
      }
      edge = Math.round(edge * 0.8);
    }
    throw new Error('Could not make the picture small enough.');
  } finally {
    src.close();
  }
}
