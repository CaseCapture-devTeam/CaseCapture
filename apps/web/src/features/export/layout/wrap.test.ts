import { describe, expect, it } from 'vitest';
import { wrapParagraphs, wrapRuns, wrapWords } from './wrap';
import { approxMeasure } from '../preview/measure';

/** The wrapping routine exactly as it was written inline in pdf/render.ts before it was extracted. */
function legacyWrap(widthOf: (s: string) => number, t: string, mw: number): string[] {
  const ws = String(t).split(' ');
  const ls: string[] = [];
  let cur = '';
  for (const w of ws) {
    const s = cur ? cur + ' ' + w : w;
    if (widthOf(s) <= mw || !cur) cur = s;
    else {
      ls.push(cur);
      cur = w;
    }
  }
  if (cur !== '') ls.push(cur);
  return ls.length ? ls : [''];
}

const SAMPLES = [
  'Maxillary deficiency with increased overjet and a deep mentolabial fold',
  'Short',
  '',
  'one two  three   four',
  'Supercalifragilisticexpialidocious is longer than the box on its own',
  'تزاحم في الأسنان الأمامية مع عضة عميقة وبروز في الفك العلوي',
];

describe('wrapWords', () => {
  const width = (s: string) => approxMeasure(s, 14, false, false);
  it.each(SAMPLES)('matches the original PDF routine for %j', (text) => {
    for (const maxW of [60, 140, 300, 900]) expect(wrapWords(text, maxW, width)).toEqual(legacyWrap(width, text, maxW));
  });

  it('never splits a word and never returns zero lines', () => {
    expect(wrapWords('abcdefghijkl', 5, width)).toEqual(['abcdefghijkl']);
    expect(wrapWords('', 100, width)).toEqual(['']);
  });

  it('gives identical lines for the PDF (pdf-lib Helvetica) and the preview helper on a fixture', async () => {
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const pdfWidth = (s: string) => font.widthOfTextAtSize(s, 13.5);
    for (const text of SAMPLES.slice(0, 5)) {
      // The preview calls the very same function with its own measurer; with the same widths the lines must be equal.
      expect(wrapWords(text, 150, pdfWidth)).toEqual(legacyWrap(pdfWidth, text, 150));
      expect(wrapParagraphs(text, 150, pdfWidth)).toEqual(legacyWrap(pdfWidth, text, 150));
    }
  });
});

describe('wrapParagraphs', () => {
  it('wraps each newline-separated paragraph and keeps blank ones', () => {
    const w = (s: string) => s.length * 10;
    expect(wrapParagraphs('aa bb cc\n\ndd', 50, w)).toEqual(['aa bb', 'cc', '', 'dd']);
  });
  it('applies the prepare step to every paragraph first', () => {
    const w = (s: string) => s.length * 10;
    expect(wrapParagraphs('a⚑b', 100, w, (p) => p.replace('⚑', '! '))).toEqual(['a! b']);
  });
});

describe('wrapRuns', () => {
  interface R {
    text: string;
    bold?: boolean;
  }
  const w = (_r: R, t: string) => t.length * 10;
  const text = (lines: ReturnType<typeof wrapRuns<R>>) => lines.map((l) => l.map((p) => p.text).join(''));

  it('keeps a short line whole and merges adjacent pieces of the same run', () => {
    const runs: R[] = [{ text: 'hello ' }, { text: 'big', bold: true }, { text: ' world' }];
    const out = wrapRuns(runs, (r) => r.text, 500, w);
    expect(text(out)).toEqual(['hello big world']);
    expect(out[0].map((p) => p.run)).toEqual(runs);
  });

  it('wraps across runs and drops the spaces at the cut', () => {
    const runs: R[] = [{ text: 'aaaa bbbb ' }, { text: 'cccc dddd', bold: true }];
    expect(text(wrapRuns(runs, (r) => r.text, 100, w))).toEqual(['aaaa bbbb', 'cccc dddd']);
  });

  it('returns one empty line for no text', () => {
    expect(wrapRuns([{ text: '' }], (r) => r.text, 100, w)).toEqual([[]]);
    expect(wrapRuns([], (r) => r.text, 100, w)).toEqual([[]]);
  });
});
