import { analyzePixels, statsToFeatures, type ImageStats } from './classifier';
import { peekSize } from './peekSize';
import { BlankPictureError, isBlankPictureError, looksFlat } from './flat';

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

/**
 * Decodes a picture no bigger than `maxLong` pixels on its long side. A big photo is decoded straight to that size (the browser scales while it decodes), so the
 * full-size picture (48 MB for a 12-megapixel photo) is never held in memory. When the size cannot be told, the browser cannot resize while decoding, or the
 * result looks wrong (the shape is not the picture's shape), the plain decode is used.
 */
/** Pictures that were decoded smaller than the file really is (their file must not be kept as the export copy). */
const reduced = new WeakSet<object>();

export async function decodeAtMost(file: Blob, maxLong: number): Promise<Source> {
  if (typeof createImageBitmap !== 'undefined') {
    const size = await peekSize(file);
    if (size && Math.max(size.w, size.h) > maxLong) {
      const k = maxLong / Math.max(size.w, size.h);
      const w = Math.max(1, Math.round(size.w * k));
      const h = Math.max(1, Math.round(size.h * k));
      try {
        const bmp = await createImageBitmap(file, { imageOrientation: 'from-image', resizeWidth: w, resizeHeight: h, resizeQuality: 'high' } as ImageBitmapOptions);
        // the shape must be the picture's own (a browser that resizes before it turns the picture would squash it): then it is decoded again the plain way
        if (Math.abs(bmp.width / bmp.height - size.w / size.h) / (size.w / size.h) < 0.02) {
          reduced.add(bmp);
          return bmp;
        }
        bmp.close();
      } catch {
        /* resizing while decoding is not available here: the plain decode below */
      }
    }
  }
  return decode(file);
}

export function dims(src: Source) {
  return 'naturalWidth' in src ? { w: src.naturalWidth, h: src.naturalHeight } : { w: src.width, h: src.height };
}

/**
 * `refuseFlat`: a result that came out as one flat colour (the browser drew nothing over the background, see flat.ts) is refused with `BlankPictureError` instead of being
 * returned. Used where a NEW photo is made, so an empty picture is never kept as the photo.
 */
export async function drawResized(src: Source, max: number, type: string, q: number, opts: { refuseFlat?: boolean } = {}) {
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
  if (opts.refuseFlat && looksFlat(c)) throw new BlankPictureError();
  return { blob: await toBlob(c, type, q), w: cw, h: ch };
}

interface ProcessOptions {
  /** Decode no bigger than this on the long side (the retry after a failure passes a smaller number). */
  decodeMax?: number;
  /** Decode the plain way (no resizing while decoding), then draw smaller: the last try for a picture that came out empty. */
  plain?: boolean;
}

/** A short pause before a picture that came out empty is made again (a browser short of memory often draws it fine a moment later). */
const BLANK_RETRY_WAIT_MS = 300;
/** The largest picture the last try decodes whole (about 2560 x 1920: 20 MB in memory). A WhatsApp photo (1600 x 1200 or less) always fits. */
const PLAIN_MAX_PIXELS = 2560 * 1920;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The smaller size the picture is decoded at when the first try failed (an out-of-memory decode, most often). */
const RETRY_DECODE_MAX = 1600;

/**
 * `processImage`, and when it fails once, again at a smaller decode: the second try needs a fraction of the memory. It stays where it is called (a worker, or the page
 * when there is no worker): a failure is never handed over to another thread to be tried there with the whole picture loaded a second time.
 */
export async function processWithRetry(file: Blob): Promise<ProcessedImage> {
  try {
    return await processImage(file);
  } catch (first) {
    if (isBlankPictureError(first)) await wait(BLANK_RETRY_WAIT_MS);
    try {
      return await processImage(file, { decodeMax: RETRY_DECODE_MAX });
    } catch (second) {
      // Empty again: once more, decoded the plain way. Still empty, `BlankPictureError` goes to the caller, which keeps the dentist's original file instead (service.ts).
      if (!isBlankPictureError(second)) throw second;
      // (only a picture small enough to hold whole: a big one decoded whole on a device short of memory would stop the worker; it goes to the caller as empty instead)
      const size = await peekSize(file);
      if (!size || size.w * size.h > PLAIN_MAX_PIXELS) throw second;
      await wait(BLANK_RETRY_WAIT_MS);
      return processImage(file, { decodeMax: RETRY_DECODE_MAX, plain: true });
    }
  }
}

/**
 * Normalise one uploaded image: an export copy (≤2560px; JPEG unless it is already a small PNG),
 * a 480px thumbnail and classifier features. Runs inside a Web Worker when available.
 */
async function processImage(file: Blob, opts: ProcessOptions = {}): Promise<ProcessedImage> {
  const src = opts.plain ? await decode(file) : await decodeAtMost(file, opts.decodeMax ?? EXPORT_MAX);
  try {
    return await processDecoded(file, src);
  } finally {
    if ('close' in src) src.close();
  }
}

async function processDecoded(file: Blob, src: Source): Promise<ProcessedImage> {
  const { w, h } = dims(src);
  const keepPng = !reduced.has(src) && file.type === 'image/png' && file.size < 1.5e6 && Math.max(w, h) <= EXPORT_MAX;
  // (an empty result is refused here: see flat.ts and processWithRetry)
  const full = keepPng ? { blob: file, w, h } : await drawResized(src, EXPORT_MAX, 'image/jpeg', 0.86, { refuseFlat: true });
  const thumb = await drawResized(src, THUMB_MAX, 'image/jpeg', 0.8, { refuseFlat: true });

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
