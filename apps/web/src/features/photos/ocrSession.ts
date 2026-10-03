/**
 * The on-device text reader (tesseract.js), wrapped so the rest of the app never touches the library directly.
 * Tesseract and its language data are loaded on demand the first time and cached by the browser; the picture itself never
 * leaves the device. Language data comes from the same host as the engine (cdn.jsdelivr.net), so Arabic needs no new host.
 */

export interface OcrWord {
  text: string;
  /** 0-100 */
  confidence: number;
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
  words?: { text?: string; confidence?: number }[];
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
          .map((w) => ({ text: (w.text ?? '').trim(), confidence: clampConf(w.confidence) }));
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

function clampConf(n: number | undefined): number {
  return typeof n === 'number' && isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
}

/** Start a reader. Call `close()` when done (it frees the engine's memory). */
export async function createOcrSession(langs = 'eng'): Promise<OcrSession> {
  const { createWorker, PSM } = await import('tesseract.js');
  const worker = await createWorker(langs);
  const psm: Record<OcrLayout, string> = { sparse: PSM.SPARSE_TEXT, block: PSM.SINGLE_BLOCK, auto: PSM.AUTO };
  let current: OcrLayout | null = null;
  const setLayout = async (layout: OcrLayout) => {
    if (current === layout) return;
    await worker.setParameters({ tessedit_pageseg_mode: psm[layout] as never, preserve_interword_spaces: '1' });
    current = layout;
  };
  return {
    async recognize(image, layout = 'sparse') {
      await setLayout(layout);
      const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
      return pageFromTesseract(data as unknown as TPage);
    },
    async useLanguages(next) {
      await worker.reinitialize(next);
      current = null; // reinitialising resets the engine's parameters
    },
    close: async () => {
      await worker.terminate();
    },
  };
}
