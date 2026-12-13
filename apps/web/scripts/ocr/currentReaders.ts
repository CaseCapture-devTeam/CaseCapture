/**
 * The CURRENT readers (the ceph-value reader and the patient reader as they are in the app today) run on the Node harness:
 * same pass plans, same parsers, same engine; only the picture preparation uses sharp instead of a canvas. They are the baseline the
 * rewritten readers are measured against.
 *
 * Patient half: this is the REWRITTEN reader (`readPatient`: geometry-based key-value extraction over the shared reader core). The
 * reader it replaced scored 18 of 28 fields correct (64%), 2 wrong, 8 missing, 1 spurious on the 8 xray-* fixtures (name 5/8,
 * dob 5/7, gender 3/6, fileNo 2/4, age 3/3; 8.1 s and 6.0 engine passes per picture on average): that was the printed baseline.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createCephReader } from '../../src/features/photos/cephRead';
import type { CephParse } from '../../src/features/photos/cephParse';
import { readPatient, type PatientReadResult, type ReadPatientOptions, type ReadSource } from '../../src/features/photos/ocr';
import type { RegionRenderer } from '../../src/features/photos/ocr';
import { planScale, regionRect } from '../../src/features/photos/ocrImage';
import { openDocument } from '../../src/features/reader/open';
import { adaptPdfDocument, pagesFromPdfDoc } from '../../src/features/reader/pdf';
import type { DocPage, ReadDoc } from '../../src/features/reader/types';
import { nodeEngine, readFixture } from './harness';
import { createNodeRaster } from './nodeRaster';

/** What `openImage` is in the browser (crop a region, enlarge, prepare, PNG), over sharp. */
export async function nodeOpenImage(blob: Blob): Promise<RegionRenderer> {
  const raster = await createNodeRaster(new Uint8Array(await blob.arrayBuffer()));
  return {
    async render(region, opts) {
      const rect = regionRect(region, raster.width, raster.height);
      const scale = planScale(rect.w, rect.h, opts);
      const r = await raster.render({ rect, scale, maxPixels: opts.maxPixels ?? 6_000_000, prep: { invert: opts.invert, contrast: opts.contrast, binarize: opts.binarize } });
      return { blob: new Blob([r.image as Uint8Array<ArrayBuffer>], { type: 'image/png' }), inverted: r.inverted ?? false };
    },
    close: () => raster.close(),
  };
}

export interface CurrentRun<T> {
  result: T;
  /** Wall time of the whole run, ms. */
  ms: number;
  /** Engine readings made, with their engine time. */
  passes: { ms: number; words: number; layout?: string }[];
}

/** The ceph reader (the new pipeline) on a fixture: pictures through the Node raster, text-layer PDFs through pdf.js. */
export async function runCephPipeline(path: string, opts: { rect?: { x: number; y: number; w: number; h: number } } = {}): Promise<CurrentRun<CephParse>> {
  const engine = nodeEngine();
  engine.reset();
  const reader = createCephReader({ engine });
  const t0 = performance.now();
  let doc: ReadDoc;
  if (/\.pdf$/i.test(path)) {
    const page = await readFixture(path);
    doc = { kind: 'pdf', pages: [page] };
  } else {
    const raster = await createNodeRaster(new Uint8Array(readFileSync(path)));
    doc = { kind: 'image', pages: [{ width: raster.width, height: raster.height, words: [], source: 'ocr', raster }] };
  }
  try {
    const result = await reader.read(doc, opts);
    return { result, ms: performance.now() - t0, passes: [...engine.calls] };
  } finally {
    reader.close(doc);
  }
}

// ---- patient ----------------------------------------------------------------------------------------------------------------

/** A text-layer PDF read under Node (pdf.js without a canvas: a scanned page is reported, not painted). */
async function readPdfBytes(data: ArrayBuffer): Promise<DocPage[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const worker = createRequire(import.meta.url).resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(worker).href;
  const task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), verbosity: 0 });
  const doc = await task.promise;
  return pagesFromPdfDoc(adaptPdfDocument(doc, () => task.destroy()), {
    paint: async () => {
      throw new Error('scanned PDF pages are not supported by the Node harness');
    },
  });
}

/** What the app's own `readPatient` is given in the browser (file opener, canvas raster, the shared engine), over Node. */
export function patientNodeDeps(): NonNullable<ReadPatientOptions['deps']> {
  return {
    engine: nodeEngine(),
    createRaster: async (blob) => createNodeRaster(new Uint8Array(await blob.arrayBuffer())),
    open: (file, name) =>
      openDocument(file, name, {
        createRaster: async (blob) => createNodeRaster(new Uint8Array(await blob.arrayBuffer())),
        readPdf: readPdfBytes,
      }),
  };
}

/** The harness's reading date: fixtures were written for this day (ages are worked out against it). */
export const HARNESS_NOW = new Date('2026-10-03T00:00:00Z');

/** One fixture or sample file as the right kind of source (a picture, a PDF, a DICOM file or text). */
export function sourceOfPath(path: string): ReadSource {
  const bytes = new Uint8Array(readFileSync(path));
  const name = path.split(/[\\/]/).pop();
  if (/\.(png|jpe?g|webp)$/i.test(path)) return { kind: 'photo', blob: new Blob([bytes]), name };
  return { kind: 'file', file: new Blob([bytes]), name };
}

export async function runCurrentPatient(path: string, options: ReadPatientOptions = {}): Promise<CurrentRun<PatientReadResult>> {
  const engine = nodeEngine();
  engine.reset();
  const t0 = performance.now();
  const result = await readPatient([sourceOfPath(path)], { now: HARNESS_NOW, deps: patientNodeDeps(), ...options });
  return { result, ms: performance.now() - t0, passes: [...engine.calls] };
}
