import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { JSDOM } from 'jsdom';
import sharp from 'sharp';
// the same text reader the Node-level export tests use (pdf.js, legacy build)
import { pdfPageTexts } from '../../src/features/export/verify/pdfText';

/** Checks of the finished files, done in Node on the bytes the browser really produced. */

export const RTL_CHARS = new RegExp('[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]');

/** Parse XML and fail with the parser's message when it is not well formed. */
export function parseXml(xml: string, name: string): Document {
  const win = new JSDOM('').window;
  const doc = new win.DOMParser().parseFromString(xml, 'application/xml') as Document;
  const err = doc.getElementsByTagName('parsererror');
  if (err.length) throw new Error(`${name} is not well-formed XML: ${err[0]?.textContent?.slice(0, 200)}`);
  return doc;
}

export async function loadPptx(path: string) {
  const zip = await JSZip.loadAsync(readFileSync(path));
  const names = Object.keys(zip.files);
  const slideNames = names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
  const read = (n: string) => zip.file(n)!.async('string');
  return { zip, names, slideNames, read };
}

export async function pdfTexts(path: string): Promise<{ pages: string[]; header: string }> {
  const bytes = new Uint8Array(readFileSync(path));
  return { pages: await pdfPageTexts(bytes), header: Buffer.from(bytes.subarray(0, 8)).toString('latin1') };
}

export const arabicWords = (s: string): string[] => s.normalize('NFKC').split(/[^\u0600-\u06FF]+/).filter((w) => w.length > 1);
const letters = (w: string) => [...w].sort().join('');
/** An Arabic word is on the page when the same letters appear as one extracted word (a PDF reader may swap the two letters of a lam-alef). */
export const pdfHasWord = (page: string, word: string): boolean => arabicWords(page).some((w) => w === word || letters(w) === letters(word));

/**
 * Size of a PNG and where its photo is. The sample pictures are light pastel fields; the story's own colours are dark with white and
 * gold text, so pastel pixels can only come from a drawn photo. A photo that failed to draw leaves none.
 */
export async function pngStats(path: string) {
  const { data, info } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  let photo = 0;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 3;
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      const mn = Math.min(r, g, b);
      const mx = Math.max(r, g, b);
      if (mn >= 140 && mx - mn >= 25) {
        photo++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  const total = Math.ceil(width / 2) * Math.ceil(height / 2);
  return { width, height, photoShare: photo / total, photoWidth: x1 - x0 + 1, photoHeight: y1 - y0 + 1 };
}
