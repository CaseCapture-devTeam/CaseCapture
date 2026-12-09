/**
 * PDF pages as reader pages, on the device. pdf.js is loaded on demand (its "legacy" build: the modern one needs
 * `Promise.withResolvers`, missing on older Safari) and so is its worker, which is bundled with the app (a hashed file of our own,
 * precached by the service worker): no CDN, so reading a PDF also works offline.
 *
 * A page with a real text layer gives its words directly (exact, no reading mistakes, `source: 'pdf-text'`); a scanned page (almost
 * no text) is painted to a canvas about 2400 px wide and handed over as a picture for the text reader (`source: 'ocr'`, with a
 * `raster`). Both kinds use the same page pixel space (2400 px wide), so layout code does not care where the words came from.
 * At most 6 pages are read.
 */
import { createCanvasRaster, type RasterSource } from './raster';
import type { DocPage, Word } from './types';

export const PDF_MAX_PAGES = 6;
/** Working width of a page (px). Matches what the text reader gets for pictures. */
export const PDF_PAGE_WIDTH = 2400;
/** Fewer letters and digits than this on a page: treat it as a scan. */
export const PDF_MIN_TEXT_CHARS = 20;
const MAX_CANVAS_PIXELS = 16_000_000;

// ---- text items -> words (pure) ---------------------------------------------------------------------------------------------

/** The part of a pdf.js text item we use. */
export interface PdfTextItem {
  str: string;
  /** PDF user space: [a b c d e f], (e, f) is the start of the baseline. */
  transform: number[];
  /** Advance width in user-space units. */
  width: number;
  height?: number;
  dir?: string;
}

export interface PdfViewportLike {
  width: number;
  height: number;
  /** User space -> pixels of the page (top-left origin). */
  transform: number[];
}

/** Matrix product m1 x m2 in the PDF [a b c d e f] form (what pdf.js `Util.transform` does). */
export function multiplyMatrix(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

const NARROW = /[.,:;'`|!ilIjtf()[\]{}/\\-]/;
const WIDE = /[mwMW@%]/;
/** Rough width of a character relative to an average one: the text of an item is cut into words in proportion to these. */
const charWeight = (ch: string): number => (/\s/.test(ch) ? 0.5 : NARROW.test(ch) ? 0.5 : WIDE.test(ch) ? 1.5 : 1);

const isItem = (v: unknown): v is PdfTextItem =>
  !!v && typeof v === 'object' && typeof (v as PdfTextItem).str === 'string' && Array.isArray((v as PdfTextItem).transform);

/**
 * Words with boxes (page pixels, top-left origin) from pdf.js text items. An item is often a whole phrase or table cell; it is cut at
 * its spaces and each word is placed in proportion to the widths of the characters before it. Vertical text is ignored.
 */
export function wordsFromTextItems(items: unknown[], viewport: PdfViewportLike): Word[] {
  const scale = Math.hypot(viewport.transform[0], viewport.transform[1]) || 1;
  const words: Word[] = [];
  for (const item of items) {
    if (!isItem(item) || !item.str.trim()) continue;
    const t = multiplyMatrix(viewport.transform, item.transform);
    if (Math.abs(t[1]) > Math.abs(t[0])) continue; // vertical text
    const fontHeight = Math.hypot(t[2], t[3]) || (item.height ?? 0) * scale;
    const baseline = t[5];
    const y0 = baseline - 0.78 * fontHeight;
    const y1 = baseline + 0.22 * fontHeight;
    const advance = (item.width || 0) * scale * (t[0] < 0 ? -1 : 1);
    const chars = [...item.str];
    const total = chars.reduce((n, ch) => n + charWeight(ch), 0) || 1;
    const rtl = item.dir === 'rtl';
    let acc = 0;
    let i = 0;
    while (i < chars.length) {
      if (/\s/.test(chars[i])) {
        acc += charWeight(chars[i++]);
        continue;
      }
      const start = acc;
      let text = '';
      while (i < chars.length && !/\s/.test(chars[i])) {
        text += chars[i];
        acc += charWeight(chars[i++]);
      }
      // distance from the item's start, along the direction the text runs
      const a = rtl ? total - acc : start;
      const b = rtl ? total - start : acc;
      const xa = t[4] + (advance * a) / total;
      const xb = t[4] + (advance * b) / total;
      words.push({ text, conf: 100, x0: Math.min(xa, xb), x1: Math.max(xa, xb), y0, y1 });
    }
  }
  return words;
}

/** Letters and digits in the words (to tell a real text layer from a stray label on a scan). */
export function textCharCount(words: Word[]): number {
  let n = 0;
  for (const w of words) for (const ch of w.text) if (/[\p{L}\p{N}]/u.test(ch)) n++;
  return n;
}

// ---- pages ------------------------------------------------------------------------------------------------------------------

export interface PdfPageLike {
  getViewport(o: { scale: number }): PdfViewportLike;
  getTextContent(): Promise<{ items: unknown[] }>;
  cleanup?(): void;
}

export interface PdfDocLike {
  numPages: number;
  getPage(n: number): Promise<PdfPageLike>;
  destroy(): Promise<void> | void;
}

export interface PdfReadOptions {
  maxPages?: number;
  /** Working width of the pages. Default 2400 px. */
  pageWidth?: number;
  /** Paint a page to a raster (browser: a canvas). Replaceable for tests. */
  paint?(page: PdfPageLike, viewport: PdfViewportLike): Promise<RasterSource>;
}

/** Paint a pdf.js page on a canvas and wrap it as a raster. */
async function paintOnCanvas(page: PdfPageLike, viewport: PdfViewportLike): Promise<RasterSource> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas-unavailable');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const task = (page as unknown as { render(p: { canvas: HTMLCanvasElement; viewport: unknown }): { promise: Promise<void> } }).render({ canvas, viewport });
  await task.promise;
  return createCanvasRaster(canvas, canvas.width, canvas.height, () => {
    canvas.width = 0; // lets the browser free the pixels at once
    canvas.height = 0;
  });
}

/** The pages of an opened pdf.js document (up to `maxPages`) as reader pages. */
export async function pagesFromPdfDoc(doc: PdfDocLike, options: PdfReadOptions = {}): Promise<DocPage[]> {
  const { maxPages = PDF_MAX_PAGES, pageWidth = PDF_PAGE_WIDTH, paint = paintOnCanvas } = options;
  const pages: DocPage[] = [];
  const count = Math.min(doc.numPages, maxPages);
  try {
    for (let n = 1; n <= count; n++) {
      const page = await doc.getPage(n);
      try {
        const base = page.getViewport({ scale: 1 });
        let scale = Math.max(0.25, Math.min(6, pageWidth / Math.max(1, base.width)));
        if (base.width * base.height * scale * scale > MAX_CANVAS_PIXELS) scale = Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height));
        const viewport = page.getViewport({ scale });
        const width = Math.round(viewport.width);
        const height = Math.round(viewport.height);
        const words = wordsFromTextItems((await page.getTextContent()).items, viewport);
        if (textCharCount(words) >= PDF_MIN_TEXT_CHARS) {
          pages.push({ width, height, words, source: 'pdf-text' });
        } else {
          pages.push({ width, height, words: [], source: 'ocr', raster: await paint(page, viewport) });
        }
      } finally {
        page.cleanup?.();
      }
    }
  } catch (e) {
    for (const p of pages) p.raster?.close();
    throw e;
  } finally {
    await doc.destroy();
  }
  return pages;
}

async function loadPdfjs(): Promise<typeof import('pdfjs-dist')> {
  // the legacy build (older Safari lacks Promise.withResolvers); its worker is a file of ours, so there is no CDN call
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs as unknown as typeof import('pdfjs-dist');
}

/** Read a PDF file (bytes) into reader pages. Rejects when the file is not a readable PDF (or needs a password). */
export async function readPdfPages(data: ArrayBuffer | Uint8Array, options: PdfReadOptions = {}): Promise<DocPage[]> {
  const pdfjs = await loadPdfjs();
  // pdf.js hands the buffer to its worker (and empties it): give it a copy
  const bytes = data instanceof Uint8Array ? data.slice() : new Uint8Array(data.slice(0));
  const task = pdfjs.getDocument({ data: bytes, verbosity: 0 });
  const doc = await task.promise;
  // the document proxy has no destroy of its own: the loading task ends the worker's copy of the file
  return pagesFromPdfDoc(adaptPdfDocument(doc, () => task.destroy()), options);
}

/** A pdf.js document as the small interface the page reader uses. */
export function adaptPdfDocument(doc: { numPages: number; getPage(n: number): Promise<unknown> }, destroy: () => Promise<void> | void): PdfDocLike {
  return { numPages: doc.numPages, getPage: (n) => doc.getPage(n) as Promise<PdfPageLike>, destroy };
}
