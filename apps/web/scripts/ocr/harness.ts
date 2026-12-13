/**
 * The real-engine harness: runs the SAME engine / layout / read code as the app, under Node, on pictures from disk.
 * Used by the `*.ocr.test.ts` files (npm run test:ocr) and by the builders of the two readers to plug their parsers in:
 *
 *   const page = await readFixture('scripts/ocr/fixtures/ceph-dolphin-clean.png');   // DocPage with positioned words
 *   const rows = rowsOf(page.words);                                                  // then layout + their parser
 *
 * Never imported by app code (it uses sharp and node:fs), so none of it is bundled.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { ocrAssets } from '../../vite.ocrAssets';
import { createEngine, type Engine, type EngineEnv, type EngineResult, type RecognizeOptions, type TesseractLike } from '../../src/features/reader/engine';
import type { EngineImage } from '../../src/features/reader/raster';
import { readDicomTags } from '../../src/features/reader/dicom';
import { adaptPdfDocument, pagesFromPdfDoc } from '../../src/features/reader/pdf';
import { recognizeRaster, type ReadRasterOptions, type ReadRasterResult } from '../../src/features/reader/read';
import type { DicomPatientTags, DocPage } from '../../src/features/reader/types';
import { createNodeRaster } from './nodeRaster';

const here = dirname(fileURLToPath(import.meta.url));
export const WEB_ROOT = resolve(here, '..', '..');
export const REPO_ROOT = resolve(WEB_ROOT, '..', '..');
export const FIXTURES_DIR = join(here, 'fixtures');

// ---- the engine under Node ------------------------------------------------------------------------------------------------

/** One folder holding every language file (tesseract.js wants a single langPath), copied from node_modules once. */
function langDir(): string {
  const dir = join(tmpdir(), 'casecapture-ocr-lang');
  mkdirSync(dir, { recursive: true });
  for (const a of ocrAssets().filter((x) => x.name.endsWith('.traineddata.gz'))) {
    const to = join(dir, a.name);
    if (!existsSync(to)) copyFileSync(a.from, to);
  }
  return dir;
}

export const nodeEnv: EngineEnv = {
  async loadTesseract() {
    const m = (await import('tesseract.js')) as unknown as TesseractLike & { default?: TesseractLike };
    return typeof m.createWorker === 'function' ? m : (m.default as TesseractLike);
  },
  async workerOptions() {
    return { langPath: langDir(), cacheMethod: 'none', gzip: true };
  },
  async prepareImage(image) {
    return image instanceof Uint8Array ? image : new Uint8Array(await (image as Blob).arrayBuffer());
  },
};

export interface TimedCall {
  ms: number;
  words: number;
  layout?: string;
}

/** An engine that records how long each reading took. */
export function createTimedEngine(): Engine & { calls: TimedCall[]; reset(): void } {
  const inner = createEngine({ env: nodeEnv, timeoutMs: 120_000, idleMs: 60_000, loadTimeoutMs: 120_000 });
  const calls: TimedCall[] = [];
  return {
    ...inner,
    calls,
    reset: () => {
      calls.length = 0;
    },
    async recognize(langs: string, image: EngineImage, options?: RecognizeOptions): Promise<EngineResult> {
      const r = await inner.recognize(langs, image, options);
      calls.push({ ms: r.ms, words: r.words.length, layout: options?.layout });
      return r;
    },
  };
}

let shared: ReturnType<typeof createTimedEngine> | null = null;
/** The harness's engine (one pooled worker for the whole test run). */
export function nodeEngine() {
  shared ??= createTimedEngine();
  return shared;
}

// ---- fixtures ---------------------------------------------------------------------------------------------------------------

const PICTURE = /\.(png|jpe?g|webp)$/i;

export interface FixtureFile {
  id: string;
  path: string;
  kind: 'picture' | 'pdf' | 'dicom';
  truthPath: string | null;
}

export function listFixtures(dir = FIXTURES_DIR): FixtureFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => PICTURE.test(f) || /\.(pdf|dcm)$/i.test(f))
    .sort()
    .map((f) => {
      const id = basename(f, extname(f));
      const truth = join(dir, `${id}.json`);
      return { id, path: join(dir, f), kind: PICTURE.test(f) ? 'picture' : /\.pdf$/i.test(f) ? 'pdf' : 'dicom', truthPath: existsSync(truth) ? truth : null } as FixtureFile;
    });
}

export function loadTruth<T = Record<string, unknown>>(f: FixtureFile): T {
  if (!f.truthPath) throw new Error(`no truth file for ${f.id}`);
  return JSON.parse(readFileSync(f.truthPath, 'utf8')) as T;
}

export interface FixtureRead {
  page: DocPage;
  /** Reading details (pictures only). */
  read?: ReadRasterResult;
}

async function readPdfFile(path: string): Promise<DocPage[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const worker = createRequire(import.meta.url).resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(worker).href;
  const task = pdfjs.getDocument({ data: new Uint8Array(readFileSync(path)), verbosity: 0 });
  const doc = await task.promise;
  // pictures cannot be painted in Node (no canvas): a scanned page makes the read fail with a clear message
  return pagesFromPdfDoc(adaptPdfDocument(doc, () => task.destroy()), {
    paint: async () => {
      throw new Error('scanned PDF pages are not supported by the Node harness');
    },
  });
}

/**
 * Read a fixture (picture, text-layer PDF) into a DocPage with positioned words, with the app's own engine, layout and read code.
 * Pictures are read with `recognizeRaster` (options are passed through; the page's tilt is measured and corrected by default).
 */
export async function readFixture(path: string, opts: ReadRasterOptions = {}): Promise<DocPage & { read?: ReadRasterResult }> {
  const abs = resolve(path);
  if (/\.pdf$/i.test(abs)) {
    const pages = await readPdfFile(abs);
    return pages[0];
  }
  const raster = await createNodeRaster(new Uint8Array(readFileSync(abs)));
  try {
    const read = await recognizeRaster(raster, { engine: nodeEngine(), ...opts });
    return { width: raster.width, height: raster.height, words: read.words, source: 'ocr', read };
  } finally {
    raster.close();
  }
}

export function readDicomFixture(path: string): DicomPatientTags | null {
  const b = readFileSync(path);
  return readDicomTags(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
}

/** Picture bytes as a Blob (what the app's photo code passes around). */
export function blobOfFile(path: string): Blob {
  return new Blob([new Uint8Array(readFileSync(path))]);
}
