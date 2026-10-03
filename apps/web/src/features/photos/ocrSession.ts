/**
 * The on-device text reader (tesseract.js), wrapped so the rest of the app never touches the library directly.
 * The engine is the shared one in features/reader/engine.ts (pooled worker, time limit, files served by the app itself from /ocr/);
 * the picture itself never leaves the device. This file keeps the small page structure the parsers read.
 */
import { getEngine, type Engine, type EngineResult } from '../reader/engine';

export interface OcrWord {
  text: string;
  /** 0-100 */
  confidence: number;
  /** Position in the image the reader saw (pixels), when known. */
  bbox?: { x0: number; y0: number; x1: number; y1: number };
}

export interface OcrLine {
  text: string;
  /** 0-100 */
  confidence: number;
  words?: OcrWord[];
}

export interface OcrPage {
  text: string;
  lines: OcrLine[];
  /** 0-100 */
  confidence: number;
}

/** How the reader should expect the text to be laid out. */
export type OcrLayout = 'sparse' | 'block' | 'auto';

export interface OcrSession {
  recognize(image: Blob, layout?: OcrLayout): Promise<OcrPage>;
  /** Switch language data, e.g. 'eng' -> 'eng+ara'. Rejects when the data cannot be loaded (offline). */
  useLanguages(langs: string): Promise<void>;
  close(): Promise<void>;
}

/** Plain text split into lines with an unknown (neutral) confidence. */
export function pageFromText(text: string, confidence = 70): OcrPage {
  const lines = (text || '')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => ({ text: l, confidence }));
  return { text: text || '', lines, confidence };
}

interface TLine {
  text?: string;
  confidence?: number;
  words?: { text?: string; confidence?: number; bbox?: { x0: number; y0: number; x1: number; y1: number } }[];
}
interface TPage {
  text?: string;
  confidence?: number;
  blocks?: { paragraphs?: { lines?: TLine[] }[] }[] | null;
}

/** Convert tesseract's page object into our small structure (lines with word confidences). */
export function pageFromTesseract(data: TPage): OcrPage {
  const lines: OcrLine[] = [];
  for (const b of data.blocks ?? []) {
    for (const p of b.paragraphs ?? []) {
      for (const l of p.lines ?? []) {
        const words = (l.words ?? [])
          .filter((w) => (w.text ?? '').trim())
          .map((w) => ({ text: (w.text ?? '').trim(), confidence: clampConf(w.confidence), bbox: w.bbox }));
        const text = (l.text ?? words.map((w) => w.text).join(' ')).replace(/\s+$/g, '');
        if (!text.trim()) continue;
        const conf = words.length ? words.reduce((s, w) => s + w.confidence, 0) / words.length : clampConf(l.confidence);
        lines.push({ text, confidence: conf, words: words.length ? words : undefined });
      }
    }
  }
  if (!lines.length && data.text) return pageFromText(data.text, clampConf(data.confidence));
  return { text: data.text ?? lines.map((l) => l.text).join('\n'), lines, confidence: clampConf(data.confidence) };
}

/**
 * Put words back into table rows using their positions. The reader's own "lines" depend on its layout mode: in sparse mode every
 * table cell can come out as a line of its own, which separates a label from its numbers. Rows rebuilt from positions do not.
 * Returns the page unchanged when words have no positions.
 */
export function regroupIntoRows(page: OcrPage): OcrPage {
  const words = page.lines.flatMap((l) => l.words ?? []).filter((w) => w.bbox);
  if (!words.length || page.lines.some((l) => !l.words?.length)) return page;
  const heights = words.map((w) => w.bbox!.y1 - w.bbox!.y0).sort((a, b) => a - b);
  const h = heights[Math.floor(heights.length / 2)] || 1;
  const cy = (w: OcrWord) => (w.bbox!.y0 + w.bbox!.y1) / 2;
  const sorted = [...words].sort((a, b) => cy(a) - cy(b));
  const rows: { y: number; words: OcrWord[] }[] = [];
  for (const w of sorted) {
    const row = rows.find((r) => Math.abs(r.y - cy(w)) <= h * 0.6);
    if (row) {
      row.words.push(w);
      row.y = row.words.reduce((s, x) => s + cy(x), 0) / row.words.length;
    } else rows.push({ y: cy(w), words: [w] });
  }
  const lines: OcrLine[] = rows
    .sort((a, b) => a.y - b.y)
    .map((r) => {
      const ws = r.words.sort((a, b) => a.bbox!.x0 - b.bbox!.x0);
      return { text: ws.map((x) => x.text).join(' '), confidence: ws.reduce((s, x) => s + x.confidence, 0) / ws.length, words: ws };
    });
  return { text: lines.map((l) => l.text).join('\n'), lines, confidence: page.confidence };
}

function clampConf(n: number | undefined): number {
  return typeof n === 'number' && isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
}

/** The engine's positioned words as the small page structure the parsers read. */
export function pageFromEngine(r: EngineResult): OcrPage {
  const lines: OcrLine[] = r.lines.map((l) => ({
    text: l.text,
    confidence: l.conf,
    words: l.words.map((w) => ({ text: w.text, confidence: w.conf, bbox: { x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 } })),
  }));
  if (!lines.length && r.text.trim()) return pageFromText(r.text, clampConf(r.confidence));
  return { text: r.text, lines, confidence: clampConf(r.confidence) };
}

/**
 * A reader session over an engine. The engine keeps its worker for the next session (about 90 s), so starting a reader again right
 * after one finished does not load the engine again; `close()` therefore only lets go of this session.
 */
export function ocrSessionOn(engine: Engine, langs: string): OcrSession {
  let current = langs;
  return {
    recognize: async (image, layout = 'sparse') => pageFromEngine(await engine.recognize(current, image, { layout })),
    async useLanguages(next) {
      await engine.warm(next); // rejects when the data cannot be loaded (offline, never fetched)
      current = next;
    },
    close: async () => undefined,
  };
}

/** Start a reader (loads the engine and the language data the first time; they are served by the app itself and cached). */
export async function createOcrSession(langs = 'eng'): Promise<OcrSession> {
  const engine = getEngine();
  await engine.warm(langs);
  return ocrSessionOn(engine, langs);
}
