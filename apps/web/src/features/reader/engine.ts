/**
 * The on-device text reader (tesseract.js) behind one small door. Everything runs on the device: the engine files come from the app's
 * own /ocr/ folder (see assets.ts), the picture is handed to a worker thread of this page and nothing is sent anywhere.
 *
 *  - One worker per language set is kept and reused by every call (loading the engine and the language data is the slow part), and
 *    shut down after about 90 seconds without use. Calls on one worker run one at a time.
 *  - Every call has a time limit (default 20 s): a stuck read ends the worker, rejects with a typed {@link EngineError} and the next
 *    call starts a fresh worker. An AbortSignal does the same.
 *  - Layout mode, whitelist and resolution are set per call; a whitelist is reset right after the call that used it.
 *  - Words come back with their boxes (in the pixels of the picture that was read, or of the whole picture when a `rectangle` is given).
 *
 * The browser/Node differences (where the files are, which tesseract build) live in {@link EngineEnv}, so the same code runs under the
 * real-engine test harness in Node and in the unit tests with a fake tesseract.
 */
import { OCR_BASE, OCR_WORKER_FILE, ocrCoreFile } from './assets';
import type { EngineImage, Rect } from './raster';
import type { Word } from './types';

export type EngineLayout = 'sparse' | 'block' | 'auto' | 'line' | 'word';

/** tesseract page-segmentation modes. */
const PSM: Record<EngineLayout, string> = { sparse: '11', block: '6', auto: '3', line: '7', word: '8' };
const OEM_LSTM_ONLY = 1;

export interface RecognizeOptions {
  /** How the text is laid out on the picture. Default 'auto'. */
  layout?: EngineLayout;
  /** Only these characters can be read (digits and signs for a column of numbers, for instance). Reset after the call. */
  whitelist?: string;
  /** Read only this part of the picture (picture pixels). Word boxes are still in whole-picture pixels. */
  rectangle?: Rect;
  signal?: AbortSignal;
  /** Time limit of this call (ms), from the moment the worker starts reading. Default 20 000. */
  timeoutMs?: number;
  /** Resolution the engine assumes. Default 300. */
  dpi?: number;
}

export interface EngineLine {
  text: string;
  conf: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  words: Word[];
}

export interface EngineResult {
  words: Word[];
  lines: EngineLine[];
  text: string;
  /** 0-100, the engine's mean confidence. */
  confidence: number;
  /** How long the reading took (ms), without loading the worker. */
  ms: number;
}

export type EngineErrorCode = 'timeout' | 'aborted' | 'load-failed' | 'recognize-failed' | 'unavailable';

export class EngineError extends Error {
  readonly code: EngineErrorCode;
  constructor(code: EngineErrorCode, message?: string, options?: { cause?: unknown }) {
    super(message ?? code);
    this.name = 'EngineError';
    this.code = code;
    if (options?.cause !== undefined) (this as { cause?: unknown }).cause = options.cause;
  }
}

/** Raised inside the pool when a call was queued behind a worker that has since been ended: it is retried on a fresh one. */
class Replaced extends Error {}

// ---- the part of tesseract.js we use ----------------------------------------------------------------------------------------

export interface TessWorkerLike {
  setParameters(params: Record<string, string>): Promise<unknown>;
  recognize(
    image: EngineImage | string,
    options: { rectangle?: { left: number; top: number; width: number; height: number } },
    output: { blocks?: boolean; text?: boolean },
  ): Promise<{ data: unknown }>;
  terminate(): Promise<unknown>;
}

export interface TesseractLike {
  createWorker(langs: string, oem: number, options: Record<string, unknown>, config?: unknown): Promise<TessWorkerLike>;
}

export interface EngineEnv {
  loadTesseract(): Promise<TesseractLike>;
  /** workerPath, corePath, langPath and friends for tesseract's createWorker. */
  workerOptions(): Promise<Record<string, unknown>>;
  /** Turn the picture into what this tesseract build reads (Node reads bytes, not Blobs). Default: as it is. */
  prepareImage?(image: EngineImage): Promise<EngineImage>;
}

/** Browser: everything from the app's own /ocr/ folder, the exact core file for this device, no blob worker, no second cache. */
export const browserEnv: EngineEnv = {
  async loadTesseract() {
    const m = (await import('tesseract.js')) as unknown as TesseractLike & { default?: TesseractLike };
    return typeof m.createWorker === 'function' ? m : (m.default as TesseractLike);
  },
  async workerOptions() {
    return {
      workerPath: OCR_BASE + OCR_WORKER_FILE,
      corePath: OCR_BASE + (await ocrCoreFile()),
      langPath: OCR_BASE.replace(/\/$/, ''),
      // the worker script is a real file of ours (CSP allows 'self' workers); a blob worker would need blob: workers and a second copy
      workerBlobURL: false,
      // the service worker caches /ocr/ (CacheFirst): a second copy of the language data in IndexedDB would only cost storage
      cacheMethod: 'none',
      gzip: true,
    };
  },
};

export interface EngineConfig {
  env?: EngineEnv;
  /** Shut a worker down after this long without a call. Default 90 000 ms. */
  idleMs?: number;
  /** Default time limit of one call. Default 20 000 ms. */
  timeoutMs?: number;
  /** Time limit for loading a worker (engine + language data, possibly downloading). Default 150 000 ms. */
  loadTimeoutMs?: number;
}

export interface Engine {
  recognize(langs: string, image: EngineImage, options?: RecognizeOptions): Promise<EngineResult>;
  /** Start (or reuse) the worker for these languages without reading anything; rejects when it cannot be loaded. */
  warm(langs: string, signal?: AbortSignal): Promise<void>;
  /** End every worker now. */
  shutdown(): Promise<void>;
  /** Number of live workers (for tests and diagnostics). */
  size(): number;
}

interface WorkerState {
  initialised: boolean;
  layout: string | null;
  whitelist: string;
  dpi: string | null;
}

interface Entry {
  langs: string;
  worker: Promise<TessWorkerLike>;
  state: WorkerState;
  queue: Promise<unknown>;
  /** Calls waiting or running on this worker. */
  active: number;
  dead: boolean;
  idleTimer: ReturnType<typeof setTimeout> | null;
  /** Rejects as soon as the worker is ended, so nothing waits on a worker that will never answer. */
  ended: Promise<never>;
  end(): void;
}

const noop = () => undefined;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e));
const clamp = (n: unknown) => (typeof n === 'number' && isFinite(n) ? Math.max(0, Math.min(100, n)) : 0);

interface TBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
interface TWord {
  text?: string;
  confidence?: number;
  bbox?: TBox;
}
interface TLine {
  text?: string;
  confidence?: number;
  bbox?: TBox;
  words?: TWord[];
}
interface TPage {
  text?: string;
  confidence?: number;
  blocks?: { paragraphs?: { lines?: TLine[] }[] }[] | null;
}

/** Tesseract's page object as positioned words and lines. */
export function resultFromTesseract(data: unknown): Omit<EngineResult, 'ms'> {
  const page = (data ?? {}) as TPage;
  const words: Word[] = [];
  const lines: EngineLine[] = [];
  for (const b of page.blocks ?? []) {
    for (const p of b.paragraphs ?? []) {
      for (const l of p.lines ?? []) {
        const lw: Word[] = [];
        for (const w of l.words ?? []) {
          const text = (w.text ?? '').trim();
          if (!text || !w.bbox) continue;
          lw.push({ text, conf: clamp(w.confidence), x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 });
        }
        if (!lw.length) continue;
        words.push(...lw);
        const box = l.bbox ?? {
          x0: Math.min(...lw.map((w) => w.x0)),
          y0: Math.min(...lw.map((w) => w.y0)),
          x1: Math.max(...lw.map((w) => w.x1)),
          y1: Math.max(...lw.map((w) => w.y1)),
        };
        lines.push({
          text: (l.text ?? lw.map((w) => w.text).join(' ')).replace(/\s+$/g, ''),
          conf: lw.reduce((s, w) => s + w.conf, 0) / lw.length,
          x0: box.x0,
          y0: box.y0,
          x1: box.x1,
          y1: box.y1,
          words: lw,
        });
      }
    }
  }
  return { words, lines, text: page.text ?? lines.map((l) => l.text).join('\n'), confidence: clamp(page.confidence) };
}

export function createEngine(config: EngineConfig = {}): Engine {
  const env = config.env ?? browserEnv;
  const idleMs = config.idleMs ?? 90_000;
  const defaultTimeout = config.timeoutMs ?? 20_000;
  const loadTimeout = config.loadTimeoutMs ?? 150_000;
  const pool = new Map<string, Entry>();
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  function endEntry(entry: Entry) {
    if (entry.dead) return;
    entry.dead = true;
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
    if (pool.get(entry.langs) === entry) pool.delete(entry.langs);
    entry.end();
    entry.worker.then((w) => w.terminate()).catch(noop);
  }

  async function createWorker(langs: string): Promise<TessWorkerLike> {
    const [tess, workerOptions] = await Promise.all([env.loadTesseract(), env.workerOptions()]);
    let failNow: (e: EngineError) => void = noop;
    const failed = new Promise<never>((_, reject) => {
      failNow = reject;
    });
    failed.catch(noop); // it may fire before the race below is set up
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooSlow = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new EngineError('load-failed', 'The reader took too long to load')), loadTimeout);
    });
    // tesseract.js never settles createWorker when the language data cannot be fetched: the failure only reaches errorHandler.
    const created = tess.createWorker(langs, OEM_LSTM_ONLY, {
      ...workerOptions,
      logger: noop,
      errorHandler: (e: unknown) => failNow(new EngineError('load-failed', messageOf(e), { cause: e })),
    });
    try {
      return await Promise.race([created, failed, tooSlow]);
    } catch (e) {
      created.then((w) => w.terminate()).catch(noop);
      throw e instanceof EngineError ? e : new EngineError('load-failed', messageOf(e), { cause: e });
    } finally {
      clearTimeout(timer);
    }
  }

  function acquire(langs: string): Entry {
    const existing = pool.get(langs);
    if (existing && !existing.dead) return existing;
    // keep memory low on phones: a worker for other languages that nobody is using goes away
    for (const other of [...pool.values()]) if (other.langs !== langs && other.active === 0) endEntry(other);
    let end: () => void = noop;
    const ended = new Promise<never>((_, reject) => {
      end = () => reject(new Replaced());
    });
    ended.catch(noop);
    const entry: Entry = {
      langs,
      worker: createWorker(langs),
      state: { initialised: false, layout: null, whitelist: '', dpi: null },
      queue: Promise.resolve(),
      active: 0,
      dead: false,
      idleTimer: null,
      ended,
      end,
    };
    // a worker that cannot load leaves the pool, so the next call tries again from scratch
    entry.worker.catch(() => endEntry(entry));
    pool.set(langs, entry);
    return entry;
  }

  function armIdle(entry: Entry) {
    if (entry.dead || entry.active > 0) return;
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    entry.idleTimer = setTimeout(() => {
      entry.idleTimer = null;
      if (entry.active === 0) endEntry(entry);
    }, idleMs);
  }

  async function read(entry: Entry, worker: TessWorkerLike, image: EngineImage, o: RecognizeOptions): Promise<EngineResult> {
    const started = now();
    const state = entry.state;
    const layout = PSM[o.layout ?? 'auto'];
    const whitelist = o.whitelist ?? '';
    const dpi = String(o.dpi ?? 300);
    const params: Record<string, string> = {};
    if (!state.initialised) params.preserve_interword_spaces = '1';
    if (state.layout !== layout) params.tessedit_pageseg_mode = layout;
    if (state.dpi !== dpi) params.user_defined_dpi = dpi;
    if (state.whitelist !== whitelist) params.tessedit_char_whitelist = whitelist;
    try {
      if (Object.keys(params).length) {
        await worker.setParameters(params);
        state.initialised = true;
        state.layout = layout;
        state.dpi = dpi;
        state.whitelist = whitelist;
      }
      const r = o.rectangle;
      const { data } = await worker.recognize(
        env.prepareImage ? await env.prepareImage(image) : image,
        r ? { rectangle: { left: Math.round(r.x), top: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) } } : {},
        { blocks: true, text: true },
      );
      return { ...resultFromTesseract(data), ms: now() - started };
    } finally {
      if (whitelist) {
        // Never leave a restricted character set behind for the next caller. The worker handles messages in order, so the reset lands
        // before the next call's own settings; the state is updated at once so that call does not skip a whitelist of its own.
        state.whitelist = '';
        worker.setParameters({ tessedit_char_whitelist: '' }).catch(() => {
          state.whitelist = '\u0000unknown'; // the reset did not go through: the next call sets its character set again
        });
      }
    }
  }

  function enqueue(entry: Entry, image: EngineImage, o: RecognizeOptions): Promise<EngineResult> {
    entry.active++;
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
    return new Promise<EngineResult>((resolve, reject) => {
      let started = false;
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        o.signal?.removeEventListener('abort', onAbort);
        entry.active--;
        armIdle(entry);
        fn();
      };
      const onAbort = () => {
        // a call still waiting just leaves; one that is reading takes the worker down with it (the read cannot be stopped otherwise)
        if (started) endEntry(entry);
        finish(() => reject(new EngineError('aborted')));
      };
      if (o.signal) o.signal.addEventListener('abort', onAbort, { once: true });
      const task = async () => {
        if (settled) return;
        if (entry.dead) return finish(() => reject(new Replaced()));
        started = true;
        let worker: TessWorkerLike;
        try {
          // loading the worker (possibly downloading the engine) has its own limit; the time limit below is for the reading only
          worker = await Promise.race([entry.worker, entry.ended]);
        } catch (e) {
          if (settled) return;
          return finish(() => reject(e));
        }
        if (settled) return;
        timer = setTimeout(() => {
          endEntry(entry);
          finish(() => reject(new EngineError('timeout', `The reader did not finish in ${(o.timeoutMs ?? defaultTimeout) / 1000} s`)));
        }, o.timeoutMs ?? defaultTimeout);
        try {
          const result = await Promise.race([read(entry, worker, image, o), entry.ended]);
          finish(() => resolve(result));
        } catch (e) {
          if (settled) return; // already ended by a timeout or an abort
          if (e instanceof Replaced) return finish(() => reject(e));
          // after a failed read the worker may be in a bad state: end it, the next call starts a clean one
          endEntry(entry);
          finish(() => reject(e instanceof EngineError ? e : new EngineError('recognize-failed', messageOf(e), { cause: e })));
        }
      };
      entry.queue = entry.queue.then(task, task);
    });
  }

  return {
    async recognize(langs, image, options = {}) {
      for (let attempt = 0; ; attempt++) {
        if (options.signal?.aborted) throw new EngineError('aborted');
        try {
          return await enqueue(acquire(langs), image, options);
        } catch (e) {
          if (e instanceof Replaced && attempt < 3) continue;
          throw e instanceof Replaced ? new EngineError('unavailable', 'The reader was restarted too often') : e;
        }
      }
    },
    async warm(langs, signal) {
      if (signal?.aborted) throw new EngineError('aborted');
      const entry = acquire(langs);
      entry.active++;
      try {
        await Promise.race([
          entry.worker,
          new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(new EngineError('aborted')), { once: true })),
        ]);
      } finally {
        entry.active--;
        armIdle(entry);
      }
    },
    async shutdown() {
      for (const e of [...pool.values()]) endEntry(e);
    },
    size: () => pool.size,
  };
}

let shared: Engine | null = null;

/** The app-wide engine (browser environment). */
export function getEngine(): Engine {
  shared ??= createEngine();
  return shared;
}
