import { analyzePixels, statsToFeatures, type ImageStats } from './classifier';

export interface ProcessedImage {
  blob: Blob;
  thumb: Blob;
  mime: string;
  w: number;
  h: number;
  stats: ImageStats | null;
  features: number[] | null;
}

export const EXPORT_MAX = 2560;
export const THUMB_MAX = 480;

export type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
export type Source = ImageBitmap | HTMLImageElement;

/** `preferDom`: use a real canvas element when there is a page (the page's web fonts are certain to be there for text). */
export function makeCanvas(w: number, h: number, preferDom = false): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined' && !(preferDom && typeof document !== 'undefined')) return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function toBlob(c: AnyCanvas, type: string, q: number): Promise<Blob> {
  if ('convertToBlob' in c) return c.convertToBlob({ type, quality: q });
  return new Promise((res, rej) =>
    (c as HTMLCanvasElement).toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), type, q),
  );
}

export async function decode(file: Blob): Promise<Source> {
  if (typeof createImageBitmap !== 'undefined') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
    } catch {
      /* fall through (e.g. an unsupported codec) */
    }
  }
  if (typeof document === 'undefined') throw new Error('Cannot decode image');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function dims(src: Source) {
  return 'naturalWidth' in src ? { w: src.naturalWidth, h: src.naturalHeight } : { w: src.width, h: src.height };
}

export async function drawResized(src: Source, max: number, type: string, q: number) {
  const { w, h } = dims(src);
  const k = Math.min(1, max / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * k));
  const ch = Math.max(1, Math.round(h * k));
  const c = makeCanvas(cw, ch);
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  if (type === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, cw, ch);
  return { blob: await toBlob(c, type, q), w: cw, h: ch };
}

/**
 * Normalise one uploaded image: an export copy (≤2560px; JPEG unless it is already a small PNG),
 * a 480px thumbnail and classifier features. Runs inside a Web Worker when available.
 */
export async function processImage(file: Blob): Promise<ProcessedImage> {
  const src = await decode(file);
  const { w, h } = dims(src);
  const keepPng = file.type === 'image/png' && file.size < 1.5e6 && Math.max(w, h) <= EXPORT_MAX;
  const full = keepPng ? { blob: file, w, h } : await drawResized(src, EXPORT_MAX, 'image/jpeg', 0.86);
  const thumb = await drawResized(src, THUMB_MAX, 'image/jpeg', 0.8);

  let stats: ImageStats | null;
  try {
    const S = 60;
    const c = makeCanvas(S, S);
    const ctx = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
    ctx.drawImage(src, 0, 0, S, S);
    stats = analyzePixels(ctx.getImageData(0, 0, S, S).data, S, w, h);
  } catch {
    stats = null;
  }
  if ('close' in src) src.close();
  return {
    blob: full.blob,
    thumb: thumb.blob,
    mime: keepPng ? 'image/png' : 'image/jpeg',
    w: full.w,
    h: full.h,
    stats,
    features: stats ? statsToFeatures(stats) : null,
  };
}
