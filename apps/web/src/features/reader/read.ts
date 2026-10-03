/**
 * Read the words of a picture page: render the pixels, run the engine, and, when the page is tilted, straighten it and read again.
 * All boxes returned are in the pixels of the SOURCE picture (not of the enlarged or turned render the engine saw), so layout code and
 * the "show what was read" strips can use them directly.
 *
 * This is the shared building block for the two readers (ceph report values, patient details from X-rays); it knows nothing about what
 * the words mean. It works with any RasterSource (canvas in the browser, sharp in the test harness) and any Engine.
 */
import type { PreprocessOptions } from '../photos/ocrImage';
import { getEngine, type Engine, type EngineLayout, type EngineLine } from './engine';
import { estimateSkew } from './layout';
import { unmapWord, type RasterSource, type Rect, type RenderedImage } from './raster';
import type { DocPage, Word } from './types';

export interface ReadRasterOptions {
  /** Language data, e.g. 'eng' or 'eng+ara'. Default 'eng'. */
  langs?: string;
  /**
   * Default 'sparse'. Measured on the table fixtures: the engine's automatic page analysis ('auto') is fragile (the same picture reads
   * 11/11 values at one enlargement and 0/11 at another), while 'sparse' and 'block' stay steady across enlargements.
   */
  layout?: EngineLayout;
  /** Part of the picture to read (picture pixels). Default: all. */
  rect?: Rect;
  /** Enlargement of the render. Default: enough to reach about 2400 px wide, at most 3 and at least 1. */
  scale?: number;
  prep?: PreprocessOptions;
  whitelist?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  /**
   * Straighten a tilted page and read again. 'auto' (default): when the first reading shows a tilt of half a degree or more (and at most
   * 10). false: never. A number: turn the page by exactly that many degrees clockwise (to straighten, pass minus the tilt).
   */
  deskew?: 'auto' | boolean | number;
  engine?: Engine;
}

export interface ReadRasterResult {
  words: Word[];
  lines: EngineLine[];
  text: string;
  /** Tilt found in the first reading, degrees (positive: downhill to the right). 0 when it was not measured. */
  skew: number;
  /** True when the words come from the straightened second reading. */
  deskewed: boolean;
  /** Engine passes made (1 or 2). */
  passes: number;
  /** Engine time in ms, all passes together. */
  ms: number;
}

const TARGET_WIDTH = 2400;
export const DESKEW_MIN_DEG = 0.5;
export const DESKEW_MAX_DEG = 10;

const letters = (words: Word[]) => words.reduce((n, w) => n + (w.text.match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0);

function mapLine(l: EngineLine, r: RenderedImage): EngineLine {
  const box = unmapWord(r, l);
  return { ...l, x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1, words: l.words.map((w) => unmapWord(r, w)) };
}

export async function recognizeRaster(raster: RasterSource, opts: ReadRasterOptions = {}): Promise<ReadRasterResult> {
  const engine = opts.engine ?? getEngine();
  const langs = opts.langs ?? 'eng';
  const rect = opts.rect;
  const scale = opts.scale ?? Math.min(3, Math.max(1, TARGET_WIDTH / Math.max(1, rect?.w ?? raster.width)));
  const run = async (rotateDeg: number) => {
    const rendered = await raster.render({ rect, scale, rotateDeg, prep: opts.prep });
    const result = await engine.recognize(langs, rendered.image, {
      layout: opts.layout ?? 'sparse',
      whitelist: opts.whitelist,
      signal: opts.signal,
      timeoutMs: opts.timeoutMs,
    });
    return { rendered, result };
  };

  const first = await run(typeof opts.deskew === 'number' ? opts.deskew : 0);
  let best = first;
  let skew = 0;
  let deskewed = typeof opts.deskew === 'number' && opts.deskew !== 0;
  let passes = 1;
  let ms = first.result.ms;
  if (opts.deskew === undefined || opts.deskew === 'auto' || opts.deskew === true) {
    skew = estimateSkew(first.result.words);
    if (Math.abs(skew) >= DESKEW_MIN_DEG && Math.abs(skew) <= DESKEW_MAX_DEG) {
      const second = await run(-skew);
      passes = 2;
      ms += second.result.ms;
      // keep the straightened reading unless it lost a good part of the text (a wrong tilt estimate)
      if (letters(second.result.words) >= 0.9 * letters(first.result.words)) {
        best = second;
        deskewed = true;
      }
    }
  }
  return {
    words: best.result.words.map((w) => unmapWord(best.rendered, w)),
    lines: best.result.lines.map((l) => mapLine(l, best.rendered)),
    text: best.result.text,
    skew,
    deskewed,
    passes,
    ms,
  };
}

/** A page with its words: a text-layer page is returned as is; a picture page is read (its raster stays attached). */
export async function readPage(page: DocPage, opts: ReadRasterOptions = {}): Promise<DocPage> {
  if (page.source === 'pdf-text' || !page.raster) return page;
  const r = await recognizeRaster(page.raster, opts);
  return { ...page, words: r.words, source: 'ocr' };
}
