import type { EditRecipe } from '@casecapture/shared';
import { decode, dims, makeCanvas, toBlob, type AnyCanvas, type Source } from '../process';
import { ensureFonts, paintEdited } from './draw';
import { EXPORT_MAX, THUMB_MAX, identityRecipe, isIdentityRecipe, outputSize } from './recipe';

/**
 * Renders an edited picture at full size: the saved `blob`, its 480px `thumb`, and the dimensions. Runs in the image worker when it
 * can (`renderInBackground` in pipeline.ts), or on the page. Nothing here touches the database.
 */

export interface Rendered {
  blob: Blob;
  thumb: Blob;
  w: number;
  h: number;
  mime: string;
}

export interface RenderOptions {
  /** Longest side of the saved picture (default 2560, the export size). */
  max?: number;
  thumbMax?: number;
}

/** Marks with words need the page's fonts, which a worker does not have. */
export const needsPageFonts = (r: EditRecipe): boolean => r.annotations.some((a) => a.type === 'text');

/** Frees a canvas's memory right away (iPhones keep canvases alive far longer than they should). */
function release(c: AnyCanvas | null) {
  if (!c) return;
  try {
    c.width = 0;
    c.height = 0;
  } catch {
    /* nothing to free */
  }
}

/**
 * `source` is the untouched picture (a Blob, normally; or an already decoded bitmap). The picture is never scaled up and its long
 * side is at most `max`. JPEG at 0.86, except a small PNG stays a PNG (same rule as every other photo in the app).
 * One working canvas at a time: the big canvas is encoded and drawn down to the thumbnail, then freed.
 */
export async function renderEdited(source: Blob | Source, recipe: EditRecipe, opts: RenderOptions = {}): Promise<Rendered> {
  const max = opts.max ?? EXPORT_MAX;
  const thumbMax = opts.thumbMax ?? THUMB_MAX;
  const isBlob = typeof Blob !== 'undefined' && source instanceof Blob;
  const src: Source = isBlob ? await decode(source as Blob) : (source as Source);
  let canvas: AnyCanvas | null = null;
  try {
    const size = dims(src);
    const out = outputSize(size, recipe, max);
    const fromPng = isBlob && (source as Blob).type === 'image/png' && (source as Blob).size < 1.5e6;
    const keepPng = fromPng && Math.max(out.w, out.h) <= EXPORT_MAX;
    const mime = keepPng ? 'image/png' : 'image/jpeg';
    const text = needsPageFonts(recipe);
    if (text) await ensureFonts();

    canvas = makeCanvas(out.w, out.h, text);
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    paintEdited(ctx, src as CanvasImageSource, size, recipe, out.w, out.h, { background: keepPng ? undefined : '#ffffff' });
    const blob = await toBlob(canvas, mime, 0.86);

    const k = Math.min(1, thumbMax / Math.max(out.w, out.h));
    const tw = Math.max(1, Math.round(out.w * k));
    const th = Math.max(1, Math.round(out.h * k));
    const small = makeCanvas(tw, th);
    const sctx = small.getContext('2d') as CanvasRenderingContext2D;
    sctx.fillStyle = '#ffffff';
    sctx.fillRect(0, 0, tw, th);
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(canvas as CanvasImageSource, 0, 0, tw, th);
    release(canvas);
    canvas = null;
    const thumb = await toBlob(small, 'image/jpeg', 0.8);
    release(small);
    return { blob, thumb, w: out.w, h: out.h, mime };
  } finally {
    release(canvas);
    // A bitmap we decoded ourselves is ours to free; one that was handed in belongs to the caller.
    if (isBlob && 'close' in src) src.close();
  }
}

/**
 * A recipe that changes nothing, for a Blob that is already export size: the picture is kept byte for byte (no second JPEG
 * compression), only the thumbnail is made.
 */
export async function renderOriginal(source: Blob, opts: RenderOptions = {}): Promise<Rendered> {
  const src = await decode(source);
  try {
    const size = dims(src);
    const max = opts.max ?? EXPORT_MAX;
    const thumbMax = opts.thumbMax ?? THUMB_MAX;
    if (Math.max(size.w, size.h) > max) {
      // Oversized (not made by this app): the normal path scales it down.
      if ('close' in src) src.close();
      return renderEdited(source, identityRecipe(), opts);
    }
    const k = Math.min(1, thumbMax / Math.max(size.w, size.h));
    const tw = Math.max(1, Math.round(size.w * k));
    const th = Math.max(1, Math.round(size.h * k));
    const small = makeCanvas(tw, th);
    const sctx = small.getContext('2d') as CanvasRenderingContext2D;
    sctx.fillStyle = '#ffffff';
    sctx.fillRect(0, 0, tw, th);
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(src, 0, 0, tw, th);
    const thumb = await toBlob(small, 'image/jpeg', 0.8);
    release(small);
    return { blob: source, thumb, w: size.w, h: size.h, mime: source.type || 'image/jpeg' };
  } finally {
    if ('close' in src) src.close();
  }
}

/** Render a recipe, using the byte-for-byte original when the recipe changes nothing. */
export const renderRecipe = (source: Blob, recipe: EditRecipe, opts: RenderOptions = {}): Promise<Rendered> =>
  isIdentityRecipe(recipe) ? renderOriginal(source, opts) : renderEdited(source, recipe, opts);
