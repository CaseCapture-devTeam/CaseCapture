/**
 * The CURRENT readers (the ceph-value reader and the patient-header reader as they are in the app today) run on the Node harness:
 * same pass plans, same parsers, same engine; only the picture preparation uses sharp instead of a canvas. They are the baseline the
 * rewritten readers are measured against.
 */
import { scanCephImage } from '../../src/features/photos/cephRead';
import type { CephParse } from '../../src/features/photos/cephParse';
import { scanImagesForPatient, type RegionRenderer } from '../../src/features/photos/ocr';
import { planScale, regionRect } from '../../src/features/photos/ocrImage';
import type { PatientReading } from '../../src/features/photos/ocrParse';
import { ocrSessionOn } from '../../src/features/photos/ocrSession';
import { blobOfFile, nodeEngine } from './harness';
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

export async function runCurrentCeph(path: string): Promise<CurrentRun<CephParse>> {
  const engine = nodeEngine();
  engine.reset();
  const t0 = performance.now();
  const result = await scanCephImage(blobOfFile(path), { session: ocrSessionOn(engine, 'eng'), open: nodeOpenImage });
  return { result, ms: performance.now() - t0, passes: [...engine.calls] };
}

export async function runCurrentPatient(path: string): Promise<CurrentRun<PatientReading | null>> {
  const engine = nodeEngine();
  engine.reset();
  const t0 = performance.now();
  const result = await scanImagesForPatient([blobOfFile(path)], { session: ocrSessionOn(engine, 'eng'), open: nodeOpenImage }, { now: new Date('2026-01-01T00:00:00Z') });
  return { result, ms: performance.now() - t0, passes: [...engine.calls] };
}
