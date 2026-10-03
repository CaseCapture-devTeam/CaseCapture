/**
 * Read the patient header printed on radiographs ("Auto-fill from X-ray"). Everything runs on the device.
 *
 * Overlay text on X-rays is usually white or yellow on black, small, and placed in a corner or along the top or bottom edge. So
 * instead of one crop we try several regions (top band, bottom band, four corners, whole image), each prepared by
 * {@link ./ocrImage} (grayscale, contrast stretch, automatic inversion, enlargement), read with a "sparse text" layout, and
 * parsed by {@link ./ocrParse}. For every field the most confident value across all passes wins, and we stop as soon as the
 * answer is complete.
 */
import { createOcrSession, type OcrLayout, type OcrSession } from './ocrSession';
import { loadImage, renderRegion, canvasToBlob, type OcrRegion, type RenderOptions } from './ocrImage';
import {
  hasAnything,
  isCompleteReading,
  isGoodEnough,
  mergeCandidates,
  parsePatientCandidates,
  type ParseOptions,
  type PatientCandidate,
  type PatientReading,
} from './ocrParse';

export { parsePatient, parsePatientCandidates, mergeCandidates } from './ocrParse';
export type { PatientReading, PatientCandidate } from './ocrParse';

/** Where overlay text usually sits, most likely first. */
export const PASS_REGIONS: OcrRegion[] = ['top', 'bottom', 'corner-tl', 'corner-tr', 'corner-bl', 'corner-br', 'full'];
/** Used for the Arabic second stage (loading the Arabic data is the costly part, so keep the passes few). */
const ARABIC_REGIONS: OcrRegion[] = ['top', 'bottom', 'full'];

/** One opened picture that can produce prepared crops (the canvas work lives behind this so tests can fake it). */
export interface RegionRenderer {
  render(region: OcrRegion, opts: RenderOptions): Promise<{ blob: Blob; inverted: boolean }>;
  close(): void;
}

export interface ScanDeps {
  session: OcrSession;
  open(image: Blob): Promise<RegionRenderer>;
}

export interface ScanOptions extends ParseOptions {
  /**
   * 'auto' (default): read English first and load the Arabic data only if that did not give a confident name plus birth date or
   * age. true: always include Arabic. false: English only.
   */
  arabic?: boolean | 'auto';
  /** Upper bound on reader passes over all pictures together (each pass is one crop). */
  maxPasses?: number;
  onStatus?: (msg: string) => void;
}

interface Pass {
  region: OcrRegion;
  opts: RenderOptions;
  layout: OcrLayout;
}

export async function scanImagesForPatient(images: Blob[], deps: ScanDeps, options: ScanOptions = {}): Promise<PatientReading | null> {
  const { arabic = 'auto', maxPasses = 18, onStatus = () => undefined } = options;
  const parseOpts: ParseOptions = { dayFirst: options.dayFirst, now: options.now };
  const all: PatientCandidate[] = [];
  let passes = 0;
  let successes = 0;
  let failures = 0;
  const current = () => mergeCandidates(all);

  /** Run the given passes over every picture; returns true when the answer is complete or good enough. */
  const runStage = async (plan: Pass[], stopWhen: (r: PatientReading) => boolean): Promise<boolean> => {
    for (let k = 0; k < images.length; k++) {
      onStatus(`reading:${k + 1}/${images.length}`);
      let renderer: RegionRenderer;
      try {
        renderer = await deps.open(images[k]);
      } catch {
        continue; // an unreadable picture must not stop the others
      }
      try {
        for (const pass of plan) {
          if (passes >= maxPasses) return false;
          passes++;
          let page;
          try {
            const { blob } = await renderer.render(pass.region, pass.opts);
            page = await deps.session.recognize(blob, pass.layout);
          } catch (e) {
            // A broken reader (offline on first use, engine failed) fails every pass: surface it instead of "nothing found".
            if (++failures >= 3 && !successes) throw e;
            continue;
          }
          successes++;
          all.push(...parsePatientCandidates(page.lines.length ? page.lines : page.text, parseOpts));
          const r = current();
          if (isCompleteReading(r) || stopWhen(r)) return true;
        }
      } finally {
        renderer.close();
      }
    }
    return false;
  };

  if (arabic === true) await deps.session.useLanguages('eng+ara').catch(() => undefined);
  const main: Pass[] = PASS_REGIONS.map((region) => ({ region, opts: { invert: 'auto' }, layout: 'sparse' }));
  let done = await runStage(main, isGoodEnough);

  // Second stage: Arabic labels and names (data comes from the same host as the English data).
  if (!done && arabic !== false && passes < maxPasses) {
    try {
      onStatus('arabic');
      await deps.session.useLanguages('eng+ara');
      done = await runStage(
        ARABIC_REGIONS.map((region) => ({ region, opts: { invert: 'auto' as const }, layout: 'sparse' as const })),
        isGoodEnough,
      );
    } catch (e) {
      console.warn('Arabic reader unavailable, continuing with English results', e);
    }
  }

  // Last resort when nothing at all was found: opposite polarity and pure black-and-white, with other layouts.
  if (!done && !hasAnything(current()) && passes < maxPasses) {
    const retry: Pass[] = [
      { region: 'top', opts: { invert: 'opposite', binarize: true }, layout: 'block' },
      { region: 'full', opts: { invert: 'auto', binarize: true }, layout: 'auto' },
      { region: 'full', opts: { invert: 'opposite' }, layout: 'sparse' },
    ];
    await runStage(retry, isGoodEnough);
  }

  const r = current();
  return hasAnything(r) ? r : null;
}

/** Decode a photo once and crop/prepare regions of it on demand. */
export async function openImage(blob: Blob): Promise<RegionRenderer> {
  const img = await loadImage(blob);
  return {
    async render(region, opts) {
      const { canvas, inverted } = renderRegion(img, region, opts);
      return { blob: await canvasToBlob(canvas), inverted };
    },
    close: () => img.close(),
  };
}

/**
 * Read the patient header from radiographs. Tesseract (and its language data) is loaded on demand the first time this runs,
 * then cached by the browser. Returns null when nothing was found.
 */
export async function readPatientFromImages(
  images: Blob[],
  onStatus: (msg: string) => void,
  options: Omit<ScanOptions, 'onStatus'> = {},
): Promise<PatientReading | null> {
  onStatus('loading');
  const session = await createOcrSession('eng');
  try {
    return await scanImagesForPatient(images, { session, open: openImage }, { ...options, onStatus });
  } finally {
    await session.close();
  }
}
