import { qrMatrix, qrPngDataUrl, qrSvg } from '../qr/qr';
import { madeWithHost, type MadeWith } from './madeWith';

/**
 * The QR code of the "Made with CaseCapture" sign-up link, ready for the three kinds of file: a PNG for the closing slide of the PowerPoint and the PDF, an SVG for the closing
 * block of the web page, and the three words under it. It is made on this device when the file is made (the pattern comes from the same library the checkout uses, loaded on
 * demand), follows the Made-with rule exactly (no `MadeWith`, no code: always on the free trial, the dentist's own switch on a paid plan) and has no switch of its own.
 */
export interface ClosingQr {
  /** What the code opens: the sign-up address. */
  url: string;
  /** "Made with CaseCapture". */
  line: string;
  /** "Scan to try it". */
  caption: string;
  /** The code as a PNG `data:` address (1 bit, with its quiet zone). */
  png: string;
  /** The code as an inline SVG (with its quiet zone, no fixed size). */
  svg: string;
  /** The code's modules per side, quiet zone included. */
  modules: number;
}

/** A PNG pixel per module this big: crisp when the slide is shown large. */
const PNG_SCALE = 12;

const cache = new Map<string, Promise<ClosingQr | null>>();

/**
 * The code for this Made-with line, or null when the line asks for none (a shared page) or the code could not be made: a file is never held back for a QR code.
 * One answer per address, words and language is kept, so the review screen and the export do the work once.
 */
export function buildClosingQr(mw: MadeWith | null | undefined): Promise<ClosingQr | null> {
  if (!mw || !mw.scan) return Promise.resolve(null);
  const key = `${mw.url}|${mw.scan}|${mw.line}`;
  let p = cache.get(key);
  if (!p) {
    const caption = mw.scan;
    p = (async () => {
      try {
        const m = await qrMatrix(mw.url);
        return {
          url: mw.url,
          line: mw.line,
          caption,
          png: qrPngDataUrl(m, PNG_SCALE),
          svg: qrSvg(m, { title: `${caption}: ${madeWithHost(mw.url)}` }),
          modules: m.size + 8,
        };
      } catch {
        cache.delete(key);
        return null;
      }
    })();
    cache.set(key, p);
  }
  return p;
}
