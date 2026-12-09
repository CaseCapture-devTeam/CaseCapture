/**
 * The photo sorter's whole decision. Order (each step only when the one before it is not sure):
 *   1. the dentist's own descriptive file-name correction, then a descriptive file name ("final result", "ceph");
 *   2. an intraoral scan named by its file name;
 *   3. a face the face check found (a weak face in a mouth view does not beat a confident brain);
 *   4. a gray, wide picture (a panoramic X-ray);
 *   5. the dentist's own sorting (nearest photos they sorted before, by fingerprint; the old colour features when there is no fingerprint);
 *   6. an intraoral scan the picture itself shows;
 *   7. the shared brain (only kinds that passed the trust gate, and only above its confidence line);
 *   8. the shared sorter (nearest prototype of the shared model, with a margin);
 *   9. the colour rules (mouth view, face by skin);
 *   10. otherwise NOT SURE: the photo waits in "Not sorted yet" and the best guess is only where it is filed until the dentist chooses.
 * A correction learned in one specialty never beats a face the check found (step 3 is before step 5), and a photo with colour is never an X-ray kind.
 */
import { SCAN_CATEGORY_ID, resolveKind, type PhotoCategory } from '@/features/specialties/catalog';
import { classifyByName, correctedCategory, isGenericHint, isGrayscale, looksLikeScan, nameHint, sortPhoto, type FaceEvidence, type ImageStats } from '../classifier';
import { fromB64 } from './embed';
import { personalVote, sharedVote, type Example, type Prototypes } from './knn';
import { askBrain, brainInput, extrasOf, type SorterBrain } from '@casecapture/shared';

/** What a stored correction looks like to the sorter (the database row, see storage/db.ts). */
export interface CorrectionRow {
  specialty: string;
  features: number[];
  nameHint: string;
  from: string;
  to: string;
  at: number;
  /** The kind of the category the photo was put in (face / intra / ...). Rows from older versions have none: it is found from `to` when possible. */
  kind?: string;
  /** The photo's fingerprint in text form (64 numbers). Rows from older versions have none. */
  embed?: string;
}

export interface SharedModelView {
  version: number;
  protos: Prototypes;
  /** The shared brain, trained every night from every dentist's sorting; only its kinds that passed the trust gate are used. */
  brain?: SorterBrain | null;
}

export interface DecideInput {
  name: string;
  stats: ImageStats | null;
  face?: FaceEvidence | null;
  embed?: Int8Array | null;
  /** A camera made the file (its EXIF names a maker or model); false: a JPEG with no camera; null/undefined: the file says nothing (see phase/exifDate.ts). */
  camera?: boolean | null;
  /** The picture's size (the brain reads the frame's shape). */
  w?: number;
  h?: number;
  features?: number[] | null;
  corrections: readonly CorrectionRow[];
  shared?: SharedModelView | null;
  specialty: string;
  cats: PhotoCategory[];
}

type DecisionSource = 'name' | 'face' | 'xray' | 'personal' | 'brain' | 'shared' | 'colour' | 'none';

export interface Decision {
  /** Where the photo is filed (always one of the specialty's categories). */
  category: string;
  kind: string;
  /** False = not sure: the photo waits in "Not sorted yet". */
  sure: boolean;
  source: DecisionSource;
  why: string;
}

/** The kind of a category id in the specialty's list, or null. */
const kindOfCategory = (cats: PhotoCategory[], id: string): string | null => cats.find((c) => c.id === id)?.kind ?? null;

/** The dentist's corrections that carry a fingerprint, as examples. A row without a kind gets it from the category when this specialty has it. */
export function personalExamples(rows: readonly CorrectionRow[], cats: PhotoCategory[], specialty: string): Example[] {
  const out: Example[] = [];
  for (const r of rows) {
    const embed = fromB64(r.embed);
    if (!embed) continue;
    const kind = r.kind ?? (r.specialty === specialty ? kindOfCategory(cats, r.to) : null);
    if (!kind || kind === 'unused' || kind === 'steps' || kind === 'diagnosis') continue;
    out.push({ embed, kind, to: r.specialty === specialty ? r.to : null, specialty: r.specialty, at: r.at });
  }
  return out;
}

export function decide(input: DecideInput): Decision {
  const { cats, specialty } = input;
  const valid = new Set(cats.map((c) => c.id));
  const hasKind = (kind: string) => cats.some((c) => c.kind === kind);
  const done = (kind: string, sure: boolean, source: DecisionSource, why: string, to?: string | null): Decision => ({
    category: to && valid.has(to) ? to : resolveKind(cats, kind),
    kind,
    // A kind the specialty has no category for is never a confident placement: it waits in "Not sorted yet".
    sure: sure && hasKind(kind),
    source,
    why,
  });

  // 1. the dentist's own descriptive file-name correction (a camera / chat-app name never counts), then a descriptive name
  const hint = nameHint(input.name);
  if (!isGenericHint(hint)) {
    const same = input.corrections.filter((c) => c.nameHint === hint && c.specialty === specialty && valid.has(c.to));
    if (same.length) return done(kindOfCategory(cats, same[same.length - 1]!.to) ?? 'intra', true, 'personal', 'your earlier choice for this file name', same[same.length - 1]!.to);
  }
  // an intraoral SCAN (a 3D render), told by its file name, or by a flat background, smooth surfaces and no camera: its own category when the specialty shows one
  const scan = valid.has(SCAN_CATEGORY_ID) ? looksLikeScan(input.name, input.stats, input.camera) : { scan: false, sure: false, why: '' };
  if (scan.scan && scan.sure && scan.why === 'file name of a scan') return done('intra', true, 'name', scan.why, SCAN_CATEGORY_ID);
  const rule = sortPhoto(input.name, input.stats, input.face);
  // the shared brain: it answers only above its confidence line and only for a kind that passed the trust gate, never for a gray picture when it did not learn "other X-rays" (it may
  // know "ceph" but not a periapical)
  const gray = !!input.stats && isGrayscale(input.stats);
  const sb = input.shared?.brain;
  const extra = input.stats ? extrasOf({ stats: input.stats, face: input.face, w: input.w ?? input.stats.w, h: input.h ?? input.stats.h, camera: input.camera, gray }) : null;
  const asked = sb && input.embed && extra && (!gray || sb.classes.includes('rad')) ? askBrain(sb, brainInput(input.embed, extra)) : null;
  const brain = asked?.usable ? asked : null;
  // a WEAK face the finder saw (lips and teeth fool it) does not outrank a sure brain; 0.8 is the mouth-view guard from the rule set, stricter than sortPhoto's 0.55 sure threshold
  const weakFaceRule = rule.source === 'face' && (input.face?.score ?? 0) < 0.8;
  if (rule.sure && (rule.source === 'name' || (rule.source === 'face' && !(weakFaceRule && brain)))) return done(rule.kind, true, rule.source, rule.why);
  // 3. a wide gray picture
  if (rule.sure && rule.source === 'xray') return done(rule.kind, true, 'xray', rule.why);

  // 4. the dentist's own sorting
  if (input.embed) {
    const v = personalVote(input.embed, personalExamples(input.corrections, cats, specialty), specialty);
    if (v) return done(v.kind, true, 'personal', `like ${v.neighbours} photo(s) you sorted before`, v.to);
  } else if (input.features) {
    // no fingerprint (the model could not load): the old colour features, as before
    const legacy = input.corrections.filter((c) => c.specialty === specialty && !c.embed);
    const to = correctedCategory(input.features, input.name, legacy.map((c) => ({ features: c.features, nameHint: '', to: c.to })));
    if (to && valid.has(to)) return done(kindOfCategory(cats, to) ?? 'intra', true, 'personal', 'looks like a photo you sorted before', to);
  }

  // a scan the picture itself shows (neither the brain nor the shared sorter knows scans yet, so this comes before them)
  if (scan.scan && scan.sure) return done('intra', true, 'colour', scan.why, SCAN_CATEGORY_ID);

  // the shared brain (only a kind that passed its trust gate, only above its confidence line)
  if (brain) return done(brain.kind, true, 'brain', `the shared sorter's brain (${Math.round(brain.conf * 100)}%)`);

  // 5. the shared sorter
  if (input.embed && input.shared) {
    const s = sharedVote(input.embed, input.shared.protos);
    if (s) return done(s.kind, true, 'shared', `the shared sorter (v${input.shared.version})`);
  }

  // 6. the colour rules, 7. otherwise not sure (a picture that may be a scan waits with "scan" as its best guess)
  if (scan.scan) return done('intra', false, 'colour', scan.why, SCAN_CATEGORY_ID);
  return done(rule.kind, rule.sure, rule.source === 'colour' ? 'colour' : rule.sure ? rule.source : 'none', rule.why);
}

/** A kind a photo can be filed under for learning (not the cover, a step photo, a diagnosis photo or "Don't use": those say nothing about what the picture shows). */
export const isLearnableKind = (kind: string | null | undefined): kind is string => !!kind && ['face', 'intra', 'opg', 'ceph', 'rad', 'during', 'final', 'profile'].includes(kind);
