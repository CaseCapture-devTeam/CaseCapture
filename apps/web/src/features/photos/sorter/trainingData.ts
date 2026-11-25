/**
 * TRAINING NUMBERS for the photo sorter's small brain (see scripts/train-sorter.mjs). A dentist who has checked that every photo of a case is in its right place marks the case
 * "sorted right"; the photos of those cases become labelled examples. What leaves this device, and only when the dentist downloads the file himself, is NUMBERS:
 *   - the photo's fingerprint (64 whole numbers, see embed.ts: it cannot be turned back into a picture),
 *   - the sorter's own measurements of the picture (shares of skin, gum, teeth, gray, black, border, smoothness, the frame's shape),
 *   - what the face check found (a score, a size, side view or not), whether a camera made the file,
 *   - the KIND of the category the dentist left it in (face, intraoral, scan, X-ray kinds) and the specialty.
 * Never the picture, its file name, the patient, the case's name or id (cases are numbered 1, 2, 3 in the file only so the test can keep a case's photos together).
 */
import { db } from '@/storage/db';
import type { PhotoRecord } from '@/domain/types';
import { getSpecialty } from '@/app/stores';
import { photoCategoriesFor, SCAN_CATEGORY_ID } from '@/features/specialties/catalog';
import { analyzePixels, isGrayscale, type ImageStats } from '../classifier';
import { processInBackground } from '../pipeline';
import { readExifCamera } from '../phase/exifDate';
import { faceCheck } from './faceDetect';
import { photoEmbedder } from './embedPhoto';
import { fromB64 } from './embed';
import { STAT_NAMES } from './trainingData.stats';

const KEY = 'casecapture.sorterVerified';
/** Categories that say nothing about what a picture SHOWS (a step's photo, a diagnosis photo, "Don't use", the cover photo). */
const NOT_A_LABEL: ReadonlySet<string> = new Set(['steps', 'diagnosis', 'unused', 'profile']);

/** The measurements kept for training, in this order (the trainer and the brain read them by position). */
export { STAT_NAMES };

function readMarks(): Record<string, number> {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** The dentist checked that every photo of this case is where it belongs (kept on this device only). `on: false` takes the mark back. */
export function markCaseSorted(caseId: string, on = true): void {
  const m = readMarks();
  if (on) m[caseId] = Date.now();
  else delete m[caseId];
  try {
    window.localStorage.setItem(KEY, JSON.stringify(m));
  } catch {
    /* a private window: the mark is not kept */
  }
}

export const isCaseSorted = (caseId: string): boolean => caseId in readMarks();
export const sortedCaseCount = (): number => Object.keys(readMarks()).length;

export interface TrainingRow {
  /** The case's number in this file (1, 2, 3...): never its id. */
  g: number;
  specialty: string;
  /** The kind the dentist's category stands for; "scan" for the intraoral-scans category. */
  label: string;
  embed: number[];
  stats: number[];
  /** found (0/1), score, share of the picture, side view (0/1). */
  face: [number, number, number, number];
  /** width / height */
  ar: number;
  /** 1: a camera made the file, 0: a JPEG with no camera, -1: the file does not say. */
  camera: number;
  gray: number;
}

const r3 = (n: number | undefined): number => Math.round((n ?? 0) * 1000) / 1000;

/** The labelled examples of every case marked "sorted right" on this device. Each photo is measured again here (nothing is sent). `onProgress` tells how far it is. */
export async function buildTrainingRows(onProgress?: (done: number, total: number) => void): Promise<TrainingRow[]> {
  const caseIds = Object.keys(readMarks());
  const rows: TrainingRow[] = [];
  const work: Array<{ g: number; specialty: string; label: string; photo: PhotoRecord }> = [];
  let g = 0;
  for (const id of caseIds) {
    const c = await db.cases.get(id);
    if (!c || c.deletedAt) continue;
    g++;
    const cats = photoCategoriesFor(getSpecialty(c.specialty));
    const kindOf = new Map(cats.map((x) => [x.id, x.kind]));
    for (const p of await db.photos.where('caseId').equals(id).toArray()) {
      if (p.composite || NOT_A_LABEL.has(p.category) || p.unsure) continue;
      const kind = p.category === SCAN_CATEGORY_ID ? 'scan' : kindOf.get(p.category);
      if (!kind || ['during', 'final'].includes(kind)) continue; // a phase says when, not what the picture shows
      work.push({ g, specialty: c.specialty.split('~')[0] ?? c.specialty, label: kind, photo: p });
    }
  }
  let done = 0;
  for (const w of work) {
    const p = w.photo;
    try {
      const processed = await processInBackground(new File([p.blob], 'x', { type: p.mime || 'image/jpeg' }));
      const stats: ImageStats | null = processed.stats ?? null;
      if (!stats) continue;
      const [face, fresh, camera] = await Promise.all([faceCheck().check(processed.thumb).catch(() => null), p.embed ? Promise.resolve(null) : photoEmbedder().embed(processed.thumb), readExifCamera(p.blob)]);
      const embed = fromB64(p.embed) ?? fresh;
      if (!embed) continue;
      rows.push({
        g: w.g,
        specialty: w.specialty,
        label: w.label,
        embed: Array.from(embed),
        stats: STAT_NAMES.map((k) => r3(stats[k] as number | undefined)),
        face: face ? [face.found ? 1 : 0, r3(face.score), r3(face.areaFrac), face.sideways ? 1 : 0] : [0, 0, 0, 0],
        ar: r3(p.w / (p.h || 1)),
        camera: camera === true ? 1 : camera === false ? 0 : -1,
        gray: isGrayscale(stats) ? 1 : 0,
      });
    } catch (e) {
      console.error('Could not measure a photo for the sorter', e);
    } finally {
      onProgress?.(++done, work.length);
    }
  }
  return rows;
}

/** Save the training numbers as a file on this device (the dentist sends it to the developer himself). */
export function downloadTrainingFile(rows: TrainingRow[]): void {
  const body = JSON.stringify({ version: 1, statNames: STAT_NAMES, made: new Date().toISOString().slice(0, 10), rows });
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `casecapture-sorter-numbers-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// kept for the trainer's sanity check: the same measurement code the app uses
export { analyzePixels };
