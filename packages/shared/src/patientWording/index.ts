import { wordingKey } from './key.js';
import type { LabelKind, LabelWording, WordingMap } from './types.js';

export type { LabelKind, LabelWording, PlainWords, WordingMap } from './types.js';
export { wordingKey } from './key.js';
export { ANALYSIS_CHIPS, SHORT_NAME_MAX, SHORT_NAMES, plainAnalysisWords, plainShort, shortened } from './analysis.js';
export { plainToothOption, TOOTH_OPTION_WORDING_IDS, type ToothOptionSide as PlainToothOptionSide } from './toothOptions.js';

/**
 * PATIENT WORDING: for every preset chip a dentist can pick (problem list, treatment plan, treatment steps) a plain-language twin
 * in English and Arabic, shown on the patient's "Your treatment journey" page. Written to be reviewed by the owner: the same words
 * are listed per specialty in docs/patient-wording-review.md.
 *
 * Only THIS light file (types, key, loader, `plainWords`) is exported from the package. The 15 data files are never imported
 * statically: `loadPatientWording` fetches one specialty with a dynamic `import()`, so an app only downloads the specialty it needs
 * and the API / every other bundle never carries the text.
 *
 * GLOSSARY (the same concept has the same words in every specialty; keep it when adding a chip)
 *   tooth / teeth ........ سن / أسنان            gums ................. اللثة
 *   bite ................. العضة                 jawbone / jaw ........ عظم الفك / الفك
 *   nerve of the tooth ... عصب السن               root canal treatment . علاج العصب
 *   filling .............. حشو                   tooth-coloured ....... بلون السن
 *   crown ................ تلبيسة (تاج) ... "a cap (crown) that covers the tooth"
 *   veneer ............... قشرة (رقيقة تُلصق على واجهة السن)
 *   bridge ............... جسر ثابت            denture .............. طقم أسنان (متحرك)
 *   implant .............. زرعة                 braces ............... تقويم
 *   aligners ............. مصففات شفافة         retainer ............. مثبّت
 *   plaque / tartar ...... البلاك / الجير       deep cleaning ........ تنظيف عميق تحت اللثة
 *   extraction ........... خلع                   numbing .............. تخدير المنطقة
 *   mould or digital scan  طبعة أو مسح رقمي      check-up visit ....... زيارة متابعة
 *   referral ............. تحويل إلى أخصائي      X-ray / 3D X-ray ..... أشعة / أشعة مقطعية
 * Voice: second person ("your teeth"), warm and neutral; for a child patient (paediatrics) the parent is addressed ("your child").
 * Arabic: simple Modern Standard Arabic, noun phrases instead of gendered verbs, Western digits for numbers and tooth numbers,
 * no Latin letters. English: British spelling, sentence case, no full stop, at most 90 characters per language.
 */

type Loader = () => Promise<{ default: WordingMap; labels: LabelWording }>;

/** One lazy loader per specialty id (the ids of DEFAULT_SPECIALTY_ITEMS). Adding a specialty = add its file and one line here. */
const LOADERS: Readonly<Record<string, Loader>> = {
  ortho: () => import('./ortho.js'),
  aligner: () => import('./aligner.js'),
  endo: () => import('./endo.js'),
  perio: () => import('./perio.js'),
  prostho: () => import('./prostho.js'),
  fullrehab: () => import('./fullrehab.js'),
  implant: () => import('./implant.js'),
  surgery: () => import('./surgery.js'),
  pedo: () => import('./pedo.js'),
  cosmetic: () => import('./cosmetic.js'),
  resto: () => import('./resto.js'),
  oralmed: () => import('./oralmed.js'),
  tmd: () => import('./tmd.js'),
  sleep: () => import('./sleep.js'),
  general: () => import('./general.js'),
};

/**
 * The specialty ids that have patient wording. A plain literal (not `Object.keys(LOADERS)`) on purpose: a call at the top level counts as a
 * side effect, so a bundler would keep the loaders, and with them all 15 data files, in every bundle that imports this package. The tests check
 * that this list and the loaders agree.
 */
export const PATIENT_WORDING_SPECIALTIES: readonly string[] = [
  'ortho',
  'aligner',
  'endo',
  'perio',
  'prostho',
  'fullrehab',
  'implant',
  'surgery',
  'pedo',
  'cosmetic',
  'resto',
  'oralmed',
  'tmd',
  'sleep',
  'general',
];

/** Load one specialty's plain-words map; an id with no wording (a custom specialty the owner added) gives null. */
export async function loadPatientWording(specialtyId: string): Promise<WordingMap | null> {
  if (!Object.hasOwn(LOADERS, specialtyId)) return null;
  const mod = await LOADERS[specialtyId]!();
  return mod.default;
}

/**
 * The plain-words twins of one specialty's LABELS: the names of its treatment stages (the steps columns) and the titles of its plan rows. They sit in
 * the same lazily loaded file as the chips, so loading both costs one download. A specialty with no wording (a custom one) gives null.
 */
export async function loadPatientLabels(specialtyId: string): Promise<LabelWording | null> {
  if (!Object.hasOwn(LOADERS, specialtyId)) return null;
  const mod = await LOADERS[specialtyId]!();
  return mod.labels;
}

/**
 * The plain words for the label of a stage or a plan row, or null when it has none (a label the dentist typed in their own template): the caller then
 * shows the label as it is, or a neutral stand-in.
 */
export function plainLabel(map: LabelWording | null, kind: LabelKind, label: string, lang: 'en' | 'ar'): string | null {
  if (!map) return null;
  const table = map[kind];
  const key = wordingKey(label);
  if (!Object.hasOwn(table, key)) return null;
  return table[key]![lang] || null;
}

/**
 * The plain words for one chip in one language, or null when the chip has no twin (a chip the dentist typed, a custom specialty, no map
 * loaded yet): the caller then shows the chip as the dentist wrote it.
 */
export function plainWords(map: WordingMap | null, chipText: string, lang: 'en' | 'ar'): string | null {
  if (!map) return null;
  const key = wordingKey(chipText);
  if (!Object.hasOwn(map, key)) return null;
  const words = map[key]!;
  return words[lang] || null;
}
