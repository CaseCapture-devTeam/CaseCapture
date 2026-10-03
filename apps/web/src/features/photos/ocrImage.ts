/**
 * Image preparation for the on-device text reader (tesseract). Everything here runs on the device; nothing is uploaded.
 *
 * Two layers:
 *  - pure helpers on {@link PixelImage} (the same shape as the browser's ImageData): grayscale, contrast stretch, automatic
 *    inversion, binarisation, region maths, scale planning. They are unit-tested with synthetic pixels.
 *  - a thin canvas wrapper ({@link loadImage}, {@link renderRegion}, {@link prepareRegionBlob}) that crops a region of a photo,
 *    scales it up, runs the helpers and hands back a PNG ready for the reader.
 *
 * Reusable: the X-ray header reader and the ceph-report reader both use it (X-ray overlays are light text on black and get
 * inverted automatically; printed reports are dark text on white and are left alone).
 */

/** Same shape as the browser's ImageData, so tests can use plain objects. RGBA, 4 bytes per pixel. */
export interface PixelImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export type OcrRegion = 'top' | 'bottom' | 'left' | 'right' | 'corner-tl' | 'corner-tr' | 'corner-bl' | 'corner-br' | 'full';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LumaStats {
  mean: number;
  median: number;
  /** Low / high percentile of brightness (0-255). */
  low: number;
  high: number;
  /** Fraction of pixels darker than 96 / brighter than 160. */
  darkShare: number;
  lightShare: number;
}

/** How to treat the polarity of the picture. 'auto' decides from the pixels; 'opposite' flips the automatic decision. */
export type InvertMode = 'auto' | 'opposite' | boolean;

export interface PreprocessOptions {
  invert?: InvertMode;
  /** Stretch the brightness range to fill 0-255. Default true. */
  contrast?: boolean;
  /** Reduce to pure black and white with an automatic (Otsu) threshold. Default false. */
  binarize?: boolean;
}

export interface PreprocessResult {
  image: PixelImage;
  inverted: boolean;
  threshold?: number;
}

export function makeImage(width: number, height: number, pixel: (x: number, y: number) => number | [number, number, number] = () => 255): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = pixel(x, y);
      const [r, g, b] = typeof p === 'number' ? [p, p, p] : p;
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/** Grayscale copy (transparent pixels are treated as white). Output has r = g = b = brightness. */
export function toGrayscale(img: PixelImage): PixelImage {
  const out = new Uint8ClampedArray(img.data.length);
  for (let i = 0; i < img.data.length; i += 4) {
    const a = img.data[i + 3] / 255;
    const r = img.data[i] * a + 255 * (1 - a);
    const g = img.data[i + 1] * a + 255 * (1 - a);
    const b = img.data[i + 2] * a + 255 * (1 - a);
    const v = Math.round(luma(r, g, b));
    out[i] = out[i + 1] = out[i + 2] = v;
    out[i + 3] = 255;
  }
  return { data: out, width: img.width, height: img.height };
}

/** Brightness histogram (256 bins) of an image (uses the red channel when the image is already gray). */
export function histogram(img: PixelImage): Uint32Array {
  const h = new Uint32Array(256);
  for (let i = 0; i < img.data.length; i += 4) {
    h[Math.round(luma(img.data[i], img.data[i + 1], img.data[i + 2]))]++;
  }
  return h;
}

function percentile(h: Uint32Array, total: number, frac: number): number {
  const target = total * frac;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += h[v];
    if (acc >= target) return v;
  }
  return 255;
}

export function lumaStats(img: PixelImage): LumaStats {
  const h = histogram(img);
  const total = Math.max(1, img.width * img.height);
  let sum = 0;
  let dark = 0;
  let light = 0;
  for (let v = 0; v < 256; v++) {
    sum += v * h[v];
    if (v < 96) dark += h[v];
    if (v > 160) light += h[v];
  }
  return {
    mean: sum / total,
    median: percentile(h, total, 0.5),
    low: percentile(h, total, 0.01),
    high: percentile(h, total, 0.99),
    darkShare: dark / total,
    lightShare: light / total,
  };
}

/**
 * Should this region be inverted? True when it is mostly dark and the (smaller) light part is real content, i.e. the typical
 * X-ray overlay: white or yellow text on a black background. A mostly bright region (a printed report) is never inverted.
 */
export function shouldInvert(img: PixelImage): boolean {
  const s = lumaStats(img);
  const mostlyDark = s.median < 105 && s.mean < 125 && s.darkShare > 0.55;
  const hasLightContent = s.high - s.median >= 40;
  return mostlyDark && hasLightContent;
}

export function invertImage(img: PixelImage): PixelImage {
  const out = new Uint8ClampedArray(img.data.length);
  for (let i = 0; i < img.data.length; i += 4) {
    out[i] = 255 - img.data[i];
    out[i + 1] = 255 - img.data[i + 1];
    out[i + 2] = 255 - img.data[i + 2];
    out[i + 3] = 255;
  }
  return { data: out, width: img.width, height: img.height };
}

/** Linear stretch of the 1st..99th brightness percentile to 0..255. Flat images are returned unchanged. */
export function stretchContrast(img: PixelImage, lowFrac = 0.01, highFrac = 0.99): PixelImage {
  const h = histogram(img);
  const total = Math.max(1, img.width * img.height);
  const lo = percentile(h, total, lowFrac);
  const hi = percentile(h, total, highFrac);
  if (hi - lo < 16) return img;
  const out = new Uint8ClampedArray(img.data.length);
  const k = 255 / (hi - lo);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.max(0, Math.min(255, Math.round((luma(img.data[i], img.data[i + 1], img.data[i + 2]) - lo) * k)));
    out[i] = out[i + 1] = out[i + 2] = v;
    out[i + 3] = 255;
  }
  return { data: out, width: img.width, height: img.height };
}

/** Otsu's method: the threshold that best separates dark text from light background (or the reverse). */
export function otsuThreshold(img: PixelImage): number {
  const h = histogram(img);
  const total = img.width * img.height;
  if (!total) return 128;
  let sumAll = 0;
  for (let v = 0; v < 256; v++) sumAll += v * h[v];
  let wB = 0;
  let sumB = 0;
  let best = 0;
  let bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += h[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * h[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) {
      bestVar = between;
      best = t;
    }
  }
  return best;
}

export function binarize(img: PixelImage, threshold = otsuThreshold(img)): PixelImage {
  const out = new Uint8ClampedArray(img.data.length);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = luma(img.data[i], img.data[i + 1], img.data[i + 2]) > threshold ? 255 : 0;
    out[i] = out[i + 1] = out[i + 2] = v;
    out[i + 3] = 255;
  }
  return { data: out, width: img.width, height: img.height };
}

/** Grayscale, decide polarity, stretch contrast, optionally binarise. */
export function preprocessForOcr(img: PixelImage, opts: PreprocessOptions = {}): PreprocessResult {
  const mode = opts.invert ?? 'auto';
  let image = toGrayscale(img);
  const auto = shouldInvert(image);
  const inverted = mode === 'auto' ? auto : mode === 'opposite' ? !auto : mode;
  if (inverted) image = invertImage(image);
  if (opts.contrast !== false) image = stretchContrast(image);
  if (opts.binarize) {
    const threshold = otsuThreshold(image);
    return { image: binarize(image, threshold), inverted, threshold };
  }
  return { image, inverted };
}

/** The part of a picture each region covers. Fractions are of the full width / height. */
const REGION_FRACTIONS: Record<OcrRegion, [number, number, number, number]> = {
  top: [0, 0, 1, 0.28],
  bottom: [0, 0.74, 1, 0.26],
  // Halves overlap a little so a table cut by the middle is whole in one of them.
  left: [0, 0, 0.55, 1],
  right: [0.45, 0, 0.55, 1],
  'corner-tl': [0, 0, 0.42, 0.32],
  'corner-tr': [0.58, 0, 0.42, 0.32],
  'corner-bl': [0, 0.68, 0.42, 0.32],
  'corner-br': [0.58, 0.68, 0.42, 0.32],
  full: [0, 0, 1, 1],
};

export function regionRect(region: OcrRegion, width: number, height: number): Rect {
  const [fx, fy, fw, fh] = REGION_FRACTIONS[region];
  const x = Math.min(width - 1, Math.round(width * fx));
  const y = Math.min(height - 1, Math.round(height * fy));
  const w = Math.max(1, Math.min(width - x, Math.round(width * fw)));
  const h = Math.max(1, Math.min(height - y, Math.round(height * fh)));
  return { x, y, w, h };
}

export interface ScaleOptions {
  /** Aim for at least this width (px) after scaling. */
  targetWidth?: number;
  /** ...and at least this height. */
  targetHeight?: number;
  maxScale?: number;
  /** Never produce more pixels than this (keeps the reader fast and memory safe). */
  maxPixels?: number;
}

/** How much to enlarge a crop of w x h so small overlay text becomes legible, without exploding the pixel count. */
export function planScale(w: number, h: number, o: ScaleOptions = {}): number {
  const { targetWidth = 1600, targetHeight = 500, maxScale = 3, maxPixels = 6_000_000 } = o;
  let s = Math.max(targetWidth / Math.max(1, w), targetHeight / Math.max(1, h), 1);
  s = Math.min(s, maxScale);
  const px = w * h * s * s;
  if (px > maxPixels) s = Math.sqrt(maxPixels / (w * h));
  return Math.max(0.1, s);
}

// ---- canvas wrapper (browser only) -------------------------------------------------------------------------------

export interface LoadedImage {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  close(): void;
}

export async function loadImage(blob: Blob): Promise<LoadedImage> {
  const bitmap = await createImageBitmap(blob);
  return { bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
}

export interface RenderOptions extends PreprocessOptions, ScaleOptions {}

/** Crop, scale (white background) and preprocess one region. Returns the canvas and whether it was inverted. */
export function renderRegion(img: LoadedImage, region: OcrRegion, opts: RenderOptions = {}): { canvas: HTMLCanvasElement; inverted: boolean } {
  const r = regionRect(region, img.width, img.height);
  const scale = planScale(r.w, r.h, opts);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(r.w * scale));
  canvas.height = Math.max(1, Math.round(r.h * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('canvas-unavailable');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img.bitmap, r.x, r.y, r.w, r.h, 0, 0, canvas.width, canvas.height);
  const px = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { image, inverted } = preprocessForOcr(px, opts);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  return { canvas, inverted };
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode-failed'))), 'image/png'));
}

/** One-shot: decode a photo, prepare one region, return a PNG blob. */
export async function prepareRegionBlob(source: Blob, region: OcrRegion, opts: RenderOptions = {}): Promise<{ blob: Blob; inverted: boolean }> {
  const img = await loadImage(source);
  try {
    const { canvas, inverted } = renderRegion(img, region, opts);
    return { blob: await canvasToBlob(canvas), inverted };
  } finally {
    img.close();
  }
}
