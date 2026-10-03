/**
 * Read the printed measurements of a ceph tracing / analysis report from a picture, on the device. The picture is not saved
 * anywhere and nothing is uploaded. Reports are dark text on white, so the picture is NOT inverted (only as a last resort).
 *
 * Several bounded passes (whole picture, right half, left half, black-and-white), each turned into table rows from the words'
 * positions and parsed by {@link ./cephParse}; the most confident reading per measurement wins and we stop as soon as most
 * of the 13 measurements are known.
 */
import { createOcrSession, regroupIntoRows, type OcrLayout, type OcrSession } from './ocrSession';
import { openImage, type RegionRenderer } from './ocr';
import type { OcrRegion, RenderOptions } from './ocrImage';
import { finish, parseCephRaw, type CephParse, type CephReading } from './cephParse';

export interface CephReadDeps {
  session: OcrSession;
  open(image: Blob): Promise<RegionRenderer>;
}

export interface CephReadProgress {
  /** 1-based number of the pass being run. */
  pass: number;
  total: number;
}

export interface CephReadOptions {
  signal?: AbortSignal;
  onProgress?: (p: CephReadProgress | 'loading') => void;
}

interface Pass {
  region: OcrRegion;
  opts: RenderOptions;
  layout: OcrLayout;
}

/** Small table text needs a big canvas: aim for 2400 px wide (still capped by pixel count). */
const BIG: RenderOptions = { invert: false, targetWidth: 2400, targetHeight: 900, maxPixels: 8_000_000 };

const PASSES: Pass[] = [
  { region: 'full', opts: BIG, layout: 'auto' },
  { region: 'right', opts: BIG, layout: 'block' },
  { region: 'left', opts: BIG, layout: 'block' },
  { region: 'full', opts: { ...BIG, binarize: true }, layout: 'sparse' },
];
const LAST_RESORT: Pass = { region: 'full', opts: { ...BIG, invert: 'opposite' }, layout: 'auto' };

export const CEPH_ENOUGH = 10;

export class CephReadCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'CephReadCancelled';
  }
}

export async function scanCephImage(image: Blob, deps: CephReadDeps, options: CephReadOptions = {}): Promise<CephParse> {
  const { signal, onProgress = () => undefined } = options;
  const raw: CephReading[] = [];
  const keyCounts: number[] = [];
  let failures = 0;
  let successes = 0;
  const renderer = await deps.open(image);
  try {
    const plan = [...PASSES];
    for (let i = 0; i < plan.length; i++) {
      if (signal?.aborted) throw new CephReadCancelled();
      onProgress({ pass: i + 1, total: plan.length });
      const pass = plan[i];
      try {
        const { blob } = await renderer.render(pass.region, pass.opts);
        const page = regroupIntoRows(await deps.session.recognize(blob, pass.layout));
        raw.push(...parseCephRaw(page.lines.length ? page.lines : page.text));
        successes++;
      } catch (e) {
        if (e instanceof CephReadCancelled) throw e;
        if (++failures >= 2 && !successes) throw e;
        continue;
      }
      if (signal?.aborted) throw new CephReadCancelled();
      const now = finish(raw);
      keyCounts.push(now.readings.length);
      if (now.readings.length >= CEPH_ENOUGH) break;
      // Two passes in a row that taught us nothing new: more passes will not help.
      const n = keyCounts.length;
      if (n >= 3 && keyCounts[n - 1] === keyCounts[n - 3] && keyCounts[n - 1] > 0) break;
      // Nothing at all after the normal passes: try the opposite polarity once.
      if (i === plan.length - 1 && !now.readings.length && plan.length === PASSES.length) plan.push(LAST_RESORT);
    }
  } finally {
    renderer.close();
  }
  return finish(raw);
}

/** Start the reader, run the passes, free the engine. Rejects with CephReadCancelled when the signal aborts. */
export async function readCephFromImage(image: Blob, options: CephReadOptions = {}): Promise<CephParse> {
  options.onProgress?.('loading');
  if (options.signal?.aborted) throw new CephReadCancelled();
  const session = await createOcrSession('eng');
  try {
    return await scanCephImage(image, { session, open: openImage }, options);
  } finally {
    await session.close();
  }
}
