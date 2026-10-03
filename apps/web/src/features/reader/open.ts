/**
 * Open a file the dentist picked (a photo, a screenshot, a PDF report, a DICOM file, plain text) as a ReadDoc, on the device.
 * The kind is decided from the file's first bytes, not its name: `%PDF` near the start, `DICM` at byte 128, otherwise text when the
 * type or name says so, otherwise a picture.
 *
 * A picture page has no words yet (read it with `readPage`); a PDF page has its text layer or, for a scan, a picture to read; a
 * DICOM file gives its patient tags and no pages (the pixel data is never read).
 */
import { readDicomTags } from './dicom';
import { createBrowserRaster, type RasterSource } from './raster';
import type { DocPage, ReadDoc, Word } from './types';

export interface OpenDeps {
  createRaster(file: Blob): Promise<RasterSource>;
  readPdf(data: ArrayBuffer): Promise<DocPage[]>;
}

const defaultDeps: OpenDeps = {
  createRaster: createBrowserRaster,
  // pdf.js is only fetched when a PDF is actually opened
  readPdf: async (data) => (await import('./pdf')).readPdfPages(data),
};

const DICOM_HEAD_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_CHARS = 200_000;

function readBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result as ArrayBuffer);
    fr.onerror = () => reject(fr.error ?? new Error('read-failed'));
    fr.readAsArrayBuffer(blob);
  });
}

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

export type DocKind = ReadDoc['kind'];

/** What the first bytes say a file is. 'image' is the fallback (the picture decoder has the last word). */
export function sniff(head: Uint8Array, fileName?: string, mime?: string): DocKind {
  if (ascii(head, 0, Math.min(head.length, 1024)).includes('%PDF')) return 'pdf';
  if (head.length >= 132 && ascii(head, 128, 132) === 'DICM') return 'dicom';
  if ((mime ?? '').startsWith('image/')) return 'image';
  if ((mime ?? '').startsWith('text/') || /\.(txt|csv|tsv|text)$/i.test(fileName ?? '')) return 'text';
  return 'image';
}

/** Lay plain text out as words on a grid (10 px per character, 24 px per line), so text files go through the same layout code. */
export function pageFromPlainText(text: string): DocPage {
  const lines = text.replace(/^\u{FEFF}/u, '').slice(0, MAX_TEXT_CHARS).split(/\r\n|\r|\n/);
  const words: Word[] = [];
  let widest = 0;
  lines.forEach((line, row) => {
    widest = Math.max(widest, line.length);
    for (const m of line.matchAll(/\S+/g)) {
      const x0 = (m.index ?? 0) * 10;
      words.push({ text: m[0], conf: 100, x0, x1: x0 + m[0].length * 10, y0: row * 24, y1: row * 24 + 20 });
    }
  });
  return { width: widest * 10 + 20, height: lines.length * 24 + 20, words, source: 'pdf-text' };
}

export async function openDocument(file: Blob, name?: string, deps: Partial<OpenDeps> = {}): Promise<ReadDoc> {
  const d = { ...defaultDeps, ...deps };
  const head = new Uint8Array(await readBuffer(file.slice(0, 1024)));
  const fileName = name ?? (file as File).name;
  const kind = sniff(head, fileName, file.type);
  switch (kind) {
    case 'pdf':
      return { kind, pages: await d.readPdf(await readBuffer(file)) };
    case 'dicom': {
      const tags = readDicomTags(await readBuffer(file.slice(0, DICOM_HEAD_BYTES)));
      return { kind, pages: [], ...(tags ? { tags } : {}) };
    }
    case 'text': {
      const text = new TextDecoder('utf-8').decode(await readBuffer(file.slice(0, MAX_TEXT_CHARS * 4)));
      return { kind, pages: [pageFromPlainText(text)] };
    }
    default: {
      const raster = await d.createRaster(file);
      return { kind: 'image', pages: [{ width: raster.width, height: raster.height, words: [], source: 'ocr', raster }] };
    }
  }
}

/** Free the pixels behind every page of a document. */
export function closeDocument(doc: ReadDoc): void {
  for (const p of doc.pages) p.raster?.close();
}
