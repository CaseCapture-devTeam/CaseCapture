import { describe, expect, it, vi } from 'vitest';
import { multiplyMatrix, pagesFromPdfDoc, textCharCount, wordsFromTextItems, type PdfDocLike, type PdfPageLike, type PdfViewportLike } from './pdf';
import type { RasterSource } from './raster';

/** A4 (595 x 842 pt) at scale 2: user space (origin bottom-left) -> pixels (origin top-left). */
const viewport: PdfViewportLike = { width: 1190, height: 1684, transform: [2, 0, 0, -2, 0, 1684] };
const item = (str: string, x: number, y: number, width: number, fs = 10, extra: Record<string, unknown> = {}) => ({ str, transform: [fs, 0, 0, fs, x, y], width, height: fs, ...extra });

describe('multiplyMatrix', () => {
  it('composes the viewport and the item transform the way pdf.js does', () => {
    expect(multiplyMatrix([2, 0, 0, -2, 0, 1684], [10, 0, 0, 10, 50, 700])).toEqual([20, 0, 0, -20, 100, 284]);
  });
});

describe('wordsFromTextItems', () => {
  it('turns a one-word item into a top-left pixel box around its baseline', () => {
    const [w] = wordsFromTextItems([item('SNA', 50, 700, 20)], viewport);
    expect(w.text).toBe('SNA');
    expect(w.conf).toBe(100);
    expect(w.x0).toBeCloseTo(100, 6);
    expect(w.x1).toBeCloseTo(140, 6);
    // baseline at 2 * (842 - 700) = 284, font height 20 px
    expect(w.y0).toBeCloseTo(284 - 0.78 * 20, 6);
    expect(w.y1).toBeCloseTo(284 + 0.22 * 20, 6);
  });

  it('cuts a phrase at its spaces and keeps the words in proportion along the item', () => {
    const words = wordsFromTextItems([item('Overjet 3.5 mm', 50, 700, 70)], viewport);
    expect(words.map((x) => x.text)).toEqual(['Overjet', '3.5', 'mm']);
    expect(words[0].x0).toBeCloseTo(100, 6);
    expect(words[2].x1).toBeCloseTo(240, 6);
    expect(words[0].x1).toBeLessThan(words[1].x0);
    expect(words[1].x1).toBeLessThan(words[2].x0);
    // the long word takes more room than the narrow number: a monospace cut would give "Overjet" 7/14 of the width
    expect(words[0].x1 - words[0].x0).toBeGreaterThan(words[1].x1 - words[1].x0);
  });

  it('places the first word of a right-to-left item at its right end', () => {
    const words = wordsFromTextItems([item('مرحبا بالعالم', 50, 700, 80, 10, { dir: 'rtl' })], viewport);
    expect(words).toHaveLength(2);
    expect(words[0].x0).toBeGreaterThan(words[1].x0);
    expect(Math.max(...words.map((w) => w.x1))).toBeCloseTo(260, 6);
    expect(Math.min(...words.map((w) => w.x0))).toBeCloseTo(100, 6);
  });

  it('skips marked-content entries, empty strings and vertical text', () => {
    const vertical = { str: 'SIDE', transform: [0, 10, -10, 0, 30, 100], width: 40 };
    expect(wordsFromTextItems([{ type: 'beginMarkedContent' }, item('   ', 1, 1, 5), item('', 1, 1, 0), vertical, null, 5], viewport)).toEqual([]);
  });

  it('handles a page rotated by 90 degrees (the viewport turns the text upright)', () => {
    // viewport of a /Rotate 90 page at scale 1: x' = y, y' = x
    const rotated: PdfViewportLike = { width: 842, height: 595, transform: [0, 1, 1, 0, 0, 0] };
    const [w] = wordsFromTextItems([{ str: 'Hi', transform: [0, 10, -10, 0, 30, 100], width: 14 }], rotated);
    expect(w.text).toBe('Hi');
    expect(w.x1).toBeGreaterThan(w.x0);
  });
});

describe('textCharCount', () => {
  it('counts letters and digits only', () => {
    expect(textCharCount([{ text: '82.0°', conf: 1, x0: 0, y0: 0, x1: 1, y1: 1 }, { text: '---', conf: 1, x0: 0, y0: 0, x1: 1, y1: 1 }])).toBe(3);
  });
});

function fakeDoc(pages: { items: unknown[] }[], scale = 1) {
  const destroy = vi.fn();
  const cleanups: number[] = [];
  const doc: PdfDocLike = {
    numPages: pages.length,
    destroy,
    async getPage(n) {
      const p = pages[n - 1];
      const page: PdfPageLike = {
        getViewport: ({ scale: s }) => ({ width: 595 * s * scale, height: 842 * s * scale, transform: [s, 0, 0, -s, 0, 842 * s] }),
        getTextContent: async () => p,
        cleanup: () => cleanups.push(n),
      };
      return page;
    },
  };
  return { doc, destroy, cleanups };
}
const raster = (): RasterSource => ({ width: 1, height: 1, render: async () => { throw new Error('unused'); }, strip: async () => new Blob(), close: vi.fn() });

const textPage = { items: [item('Cephalometric analysis report for the patient', 50, 800, 300), item('SNA 82.0', 50, 760, 60)] };
const scanPage = { items: [] };

describe('pagesFromPdfDoc', () => {
  it('gives the words of a text page and a raster for a scanned page, at the working width', async () => {
    const { doc, destroy, cleanups } = fakeDoc([textPage, scanPage]);
    const paint = vi.fn(async () => raster());
    const pages = await pagesFromPdfDoc(doc, { paint });
    expect(pages).toHaveLength(2);
    expect(pages[0].source).toBe('pdf-text');
    expect(pages[0].raster).toBeUndefined();
    expect(pages[0].words.map((w) => w.text)).toContain('SNA');
    expect(pages[0].width).toBe(2400);
    expect(pages[1].source).toBe('ocr');
    expect(pages[1].words).toEqual([]);
    expect(pages[1].raster).toBeDefined();
    expect(paint).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(cleanups).toEqual([1, 2]);
  });

  it('treats a page with only a stray label as a scan', async () => {
    const { doc } = fakeDoc([{ items: [item('Page 1', 10, 10, 30)] }]);
    const pages = await pagesFromPdfDoc(doc, { paint: async () => raster() });
    expect(pages[0].source).toBe('ocr');
  });

  it('reads at most 6 pages', async () => {
    const { doc } = fakeDoc(Array.from({ length: 9 }, () => textPage));
    expect(await pagesFromPdfDoc(doc)).toHaveLength(6);
    expect(await pagesFromPdfDoc(doc, { maxPages: 2 })).toHaveLength(2);
  });

  it('keeps a huge page within the canvas limit', async () => {
    const { doc } = fakeDoc([scanPage], 30); // a poster-sized page
    const pages = await pagesFromPdfDoc(doc, { paint: async () => raster() });
    expect(pages[0].width * pages[0].height).toBeLessThanOrEqual(16_000_000 * 1.02);
  });

  it('closes what it painted and still destroys the document when a later page fails', async () => {
    const first = raster();
    const { doc, destroy } = fakeDoc([scanPage, scanPage]);
    let n = 0;
    await expect(
      pagesFromPdfDoc(doc, {
        paint: async () => {
          if (n++ === 0) return first;
          throw new Error('canvas-unavailable');
        },
      }),
    ).rejects.toThrow('canvas-unavailable');
    expect(first.close).toHaveBeenCalled();
    expect(destroy).toHaveBeenCalledTimes(1);
  });
});
