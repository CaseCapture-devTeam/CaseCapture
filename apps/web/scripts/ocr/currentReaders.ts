/**
 * The CURRENT readers (the ceph-value reader and the patient-header reader as they are in the app today) run on the Node harness:
 * same pass plans, same parsers, same engine; only the picture preparation uses sharp instead of a canvas. They are the baseline the
 * rewritten readers are measured against.
 */
import { createCephReader } from '../../src/features/photos/cephRead';
import type { CephParse } from '../../src/features/photos/cephParse';
import type { ReadDoc } from '../../src/features/reader/types';
import { scanImagesForPatient, type RegionRenderer } from '../../src/features/photos/ocr';
import { planScale, regionRect } from '../../src/features/photos/ocrImage';
import type { PatientReading } from '../../src/features/photos/ocrParse';
import { ocrSessionOn } from '../../src/features/photos/ocrSession';
import { readFileSync } from 'node:fs';
import { blobOfFile, nodeEngine, readFixture } from './harness';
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

export async function runCurrentPatient(path: string): Promise<CurrentRun<PatientReading | null>> {
  const engine = nodeEngine();
  engine.reset();
  const t0 = performance.now();
  const result = await scanImagesForPatient([blobOfFile(path)], { session: ocrSessionOn(engine, 'eng'), open: nodeOpenImage }, { now: new Date('2026-01-01T00:00:00Z') });
  return { result, ms: performance.now() - t0, passes: [...engine.calls] };
}
