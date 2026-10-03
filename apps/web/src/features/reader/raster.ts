/**
 * Pixels behind a page, prepared for the text reader. `RasterSource` is the one door to the pixels: the browser implementation
 * (below) draws on a canvas; the tests and the real-engine harness use a Node implementation (sharp) that implements the same
 * interface and is never imported by app code. The planning and the coordinate maths are pure and shared by both.
 *
 * Conventions: a positive `rotateDeg` turns the picture CLOCKWISE (like the tilt `estimateSkew` reports, so to straighten a page
 * you render it with `rotateDeg: -skew`). A rotated render is on a canvas big enough to hold the whole turned crop.
 * `RenderedImage` carries everything needed to map a box found in the render back to the source picture (`unmapBox`).
 */
import { preprocessForOcr, type PreprocessOptions, type Rect } from '../photos/ocrImage';
import type { Word } from './types';

export type { Rect } from '../photos/ocrImage';

/** What the engine accepts: an encoded picture (PNG / JPEG ...). */
export type EngineImage = Blob | Uint8Array;

export interface RasterRenderOptions {
  /** The part of the source to draw (source pixels). Default: all of it. */
  rect?: Rect;
  /** Enlargement of the crop (1 = as is). Reduced automatically when the result would pass `maxPixels`. */
  scale: number;
  /** Clockwise turn in degrees, about the centre of the crop. Default 0. */
  rotateDeg?: number;
  /** Grayscale / polarity / contrast / black-and-white. Omit to keep the colours untouched. */
  prep?: PreprocessOptions;
  /** Upper bound for the size of the result. Default 12 million pixels (phones refuse bigger canvases). */
  maxPixels?: number;
}

export interface RenderedImage {
  image: EngineImage;
  /** Size of the rendered picture. */
  width: number;
  height: number;
  /** The crop that was drawn (source pixels), the scale and turn actually used. */
  rect: Rect;
  scale: number;
  rotateDeg: number;
  /** Whether the polarity was flipped by the preparation. */
  inverted?: boolean;
}

export interface SheetOptions {
  /** Height every cell is drawn at (px). Default 44. */
  cellHeight?: number;
  /** Grayscale / polarity / contrast of the whole sheet (applied after the cells are placed). */
  prep?: PreprocessOptions;
  /** Upper bound for the size of the sheet. Default 6 million pixels. */
  maxPixels?: number;
}

export interface SheetResult {
  image: EngineImage;
  width: number;
  height: number;
  /** The band of each cell on the sheet (y0 .. y1), in the order the cells were given. */
  lines: { y0: number; y1: number }[];
}

export interface RasterSource {
  width: number;
  height: number;
  render(opts: RasterRenderOptions): Promise<RenderedImage>;
  /**
   * Optional: all of these small parts of the source on ONE picture, one per line, each enlarged to the same height with plenty of
   * white around it (a "value sheet": the engine reads a column of separate numbers far more steadily than the same cells inside a table).
   */
  sheet?(rects: Rect[], opts?: SheetOptions): Promise<SheetResult>;
  /** A small picture of a part of the source, to show the dentist what was read (a JPEG, at most `maxW` wide). */
  strip(rect: Rect, maxW?: number): Promise<Blob>;
  /** Free the pixels. */
  close(): void;
}

// ---- pure planning and coordinates ----------------------------------------------------------------------------------------

const DEFAULT_MAX_PIXELS = 12_000_000;

export function clampRect(rect: Rect | undefined, width: number, height: number): Rect {
  const r = rect ?? { x: 0, y: 0, w: width, h: height };
  const x = Math.max(0, Math.min(width - 1, Math.floor(r.x)));
  const y = Math.max(0, Math.min(height - 1, Math.floor(r.y)));
  const w = Math.max(1, Math.min(width - x, Math.ceil(r.w)));
  const h = Math.max(1, Math.min(height - y, Math.ceil(r.h)));
  return { x, y, w, h };
}

export interface SheetCell {
  /** The part of the source (clamped to the picture). */
  rect: Rect;
  /** Where it is drawn on the sheet. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SheetPlan {
  cells: SheetCell[];
  width: number;
  height: number;
  lines: { y0: number; y1: number }[];
}

export const SHEET_MARGIN = 28;
export const SHEET_GAP = 22;

/** Where each part goes on a value sheet (pure, shared by the browser and the Node raster). Shrinks the whole sheet to fit `maxPixels`. */
export function planSheet(srcW: number, srcH: number, rects: Rect[], opts: SheetOptions = {}): SheetPlan {
  const target = opts.cellHeight ?? 44;
  const cap = opts.maxPixels ?? 6_000_000;
  const build = (cellH: number): SheetPlan => {
    let y = SHEET_MARGIN;
    let widest = 0;
    const cells: SheetCell[] = [];
    const lines: { y0: number; y1: number }[] = [];
    for (const r of rects) {
      const rect = clampRect(r, srcW, srcH);
      const s = Math.max(0.3, Math.min(8, cellH / rect.h));
      const w = Math.max(1, Math.round(rect.w * s));
      const h = Math.max(1, Math.round(rect.h * s));
      cells.push({ rect, x: SHEET_MARGIN, y, w, h });
      lines.push({ y0: y - SHEET_GAP / 2, y1: y + h + SHEET_GAP / 2 });
      widest = Math.max(widest, w);
      y += h + SHEET_GAP;
    }
    return { cells, width: Math.max(160, widest + 2 * SHEET_MARGIN), height: Math.max(40, y + SHEET_MARGIN - SHEET_GAP), lines };
  };
  let plan = build(target);
  if (plan.width * plan.height > cap) plan = build(Math.max(20, target * Math.sqrt(cap / (plan.width * plan.height))));
  return plan;
}

/** Size of the canvas that holds a w x h picture turned by `deg` degrees. */
export function rotatedSize(w: number, h: number, deg: number): { width: number; height: number } {
  const a = (Math.abs(deg) * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  // (the small subtraction keeps float noise such as cos(90 deg) = 6e-17 from adding a pixel)
  return { width: Math.max(1, Math.ceil(w * c + h * s - 1e-6)), height: Math.max(1, Math.ceil(w * s + h * c - 1e-6)) };
}

export interface RenderPlan {
  rect: Rect;
  scale: number;
  rotateDeg: number;
  /** The scaled crop, before turning. */
  cropW: number;
  cropH: number;
  /** The final picture. */
  width: number;
  height: number;
}

export function planRender(srcW: number, srcH: number, opts: RasterRenderOptions): RenderPlan {
  const rect = clampRect(opts.rect, srcW, srcH);
  const rotateDeg = opts.rotateDeg ?? 0;
  let scale = Math.max(0.05, opts.scale > 0 ? opts.scale : 1);
  const cap = opts.maxPixels ?? DEFAULT_MAX_PIXELS;
  const size = (s: number) => rotatedSize(Math.round(rect.w * s), Math.round(rect.h * s), rotateDeg);
  let out = size(scale);
  if (out.width * out.height > cap) {
    scale *= Math.sqrt(cap / (out.width * out.height));
    out = size(scale);
  }
  return {
    rect,
    scale,
    rotateDeg,
    cropW: Math.max(1, Math.round(rect.w * scale)),
    cropH: Math.max(1, Math.round(rect.h * scale)),
    width: out.width,
    height: out.height,
  };
}

/** A point of a render, back in the source picture's pixels. */
export function unmapPoint(r: Pick<RenderedImage, 'width' | 'height' | 'rect' | 'scale' | 'rotateDeg'>, x: number, y: number): { x: number; y: number } {
  const a = (r.rotateDeg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const dx = x - r.width / 2;
  const dy = y - r.height / 2;
  // undo the clockwise turn (in y-down coordinates a clockwise turn by a is [cos -sin; sin cos])
  const ux = dx * cos + dy * sin;
  const uy = -dx * sin + dy * cos;
  const cropW = Math.max(1, Math.round(r.rect.w * r.scale));
  const cropH = Math.max(1, Math.round(r.rect.h * r.scale));
  return { x: r.rect.x + (ux + cropW / 2) / r.scale, y: r.rect.y + (uy + cropH / 2) / r.scale };
}

/** A word box of a render, back in the source picture's pixels (the box around the turned corners). */
export function unmapWord<T extends Pick<Word, 'x0' | 'y0' | 'x1' | 'y1'>>(r: Parameters<typeof unmapPoint>[0], w: T): T {
  if (r.scale === 1 && r.rotateDeg === 0 && r.rect.x === 0 && r.rect.y === 0) return w;
  const pts = [unmapPoint(r, w.x0, w.y0), unmapPoint(r, w.x1, w.y0), unmapPoint(r, w.x0, w.y1), unmapPoint(r, w.x1, w.y1)];
  return {
    ...w,
    x0: Math.min(...pts.map((p) => p.x)),
    y0: Math.min(...pts.map((p) => p.y)),
    x1: Math.max(...pts.map((p) => p.x)),
    y1: Math.max(...pts.map((p) => p.y)),
  };
}

// ---- browser implementation ----------------------------------------------------------------------------------------------

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function makeCanvas(w: number, h: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function context(c: AnyCanvas): Ctx {
  const ctx = c.getContext('2d', { willReadFrequently: true }) as Ctx | null;
  if (!ctx) throw new Error('canvas-unavailable');
  return ctx;
}

function encode(c: AnyCanvas, type: 'image/png' | 'image/jpeg', quality?: number): Promise<Blob> {
  if ('convertToBlob' in c) return c.convertToBlob({ type, quality });
  return new Promise((res, rej) => (c as HTMLCanvasElement).toBlob((b) => (b ? res(b) : rej(new Error('encode-failed'))), type, quality));
}

/** A raster over anything a canvas can draw (a decoded picture, a canvas a PDF page was painted on). */
export function createCanvasRaster(source: CanvasImageSource, width: number, height: number, onClose?: () => void): RasterSource {
  let closed = false;
  const alive = () => {
    if (closed) throw new Error('raster-closed');
  };
  return {
    width,
    height,
    async render(opts) {
      alive();
      const plan = planRender(width, height, opts);
      const canvas = makeCanvas(plan.width, plan.height);
      const ctx = context(canvas);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, plan.width, plan.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.save();
      ctx.translate(plan.width / 2, plan.height / 2);
      if (plan.rotateDeg) ctx.rotate((plan.rotateDeg * Math.PI) / 180);
      ctx.drawImage(source, plan.rect.x, plan.rect.y, plan.rect.w, plan.rect.h, -plan.cropW / 2, -plan.cropH / 2, plan.cropW, plan.cropH);
      ctx.restore();
      let inverted: boolean | undefined;
      if (opts.prep) {
        const px = ctx.getImageData(0, 0, plan.width, plan.height);
        const done = preprocessForOcr(px, opts.prep);
        inverted = done.inverted;
        ctx.putImageData(new ImageData(new Uint8ClampedArray(done.image.data), done.image.width, done.image.height), 0, 0);
      }
      const image = await encode(canvas, 'image/png');
      return { image, width: plan.width, height: plan.height, rect: plan.rect, scale: plan.scale, rotateDeg: plan.rotateDeg, inverted };
    },
    async sheet(rects, opts = {}) {
      alive();
      const plan = planSheet(width, height, rects, opts);
      const canvas = makeCanvas(plan.width, plan.height);
      const ctx = context(canvas);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, plan.width, plan.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      for (const c of plan.cells) ctx.drawImage(source, c.rect.x, c.rect.y, c.rect.w, c.rect.h, c.x, c.y, c.w, c.h);
      if (opts.prep) {
        const px = ctx.getImageData(0, 0, plan.width, plan.height);
        const done = preprocessForOcr(px, opts.prep);
        ctx.putImageData(new ImageData(new Uint8ClampedArray(done.image.data), done.image.width, done.image.height), 0, 0);
      }
      return { image: await encode(canvas, 'image/png'), width: plan.width, height: plan.height, lines: plan.lines };
    },
    async strip(rect, maxW = 640) {
      alive();
      const r = clampRect(rect, width, height);
      const s = Math.min(1, maxW / r.w);
      const w = Math.max(1, Math.round(r.w * s));
      const h = Math.max(1, Math.round(r.h * s));
      const canvas = makeCanvas(w, h);
      const ctx = context(canvas);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, w, h);
      return encode(canvas, 'image/jpeg', 0.85);
    },
    close() {
      if (closed) return;
      closed = true;
      onClose?.();
    },
  };
}

/** Decode a picture file (honouring its EXIF turn) into a raster. */
export async function createBrowserRaster(blob: Blob): Promise<RasterSource> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    // older browsers know no 'from-image' option (they already apply the turn by default)
    bitmap = await createImageBitmap(blob);
  }
  return createCanvasRaster(bitmap, bitmap.width, bitmap.height, () => bitmap.close());
}
