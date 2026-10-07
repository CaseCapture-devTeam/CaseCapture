/**
 * The ROOTS of the built-in option trees: the 13 findings and the 21 planned items, exactly as they have always been (ids, names, short
 * names, colours). They are stored in saved cases, so they are never renamed. This file has no imports from the rest of the chart code, so
 * the tree (`builtinTree.ts`), the models and the drawing can all read it without a cycle.
 */
import type { MarkColorId } from '@casecapture/shared';

export interface L10nPair {
  en: string;
  ar: string;
}
const both = (en: string, ar: string = en): L10nPair => ({ en, ar });

export const TOOTH_STATUS_IDS = [
  'missing',
  'caries',
  'restoration',
  'rct',
  'crown',
  'abutment',
  'pontic',
  'implant',
  'impacted',
  'extraction',
  'mobile',
  'fractured',
  'other',
] as const;
export type ToothStatusId = (typeof TOOTH_STATUS_IDS)[number];

export interface ToothStatusDef {
  id: ToothStatusId;
  /** Full name (legend, popover, accessible label). */
  label: L10nPair;
  /** Short name for the summary table on the slide. */
  short: L10nPair;
  /** Print-safe colour (the exported picture never uses theme tokens). */
  print: string;
  /** Theme token the on-screen chart uses (light and dark follow the token). */
  token: string;
  /** The same colour as a name of the shared palette (`MARK_COLORS`); a test keeps the three equal. */
  color: MarkColorId;
}

/**
 * The fixed list. Colour is never the only cue: every status also has its own mark shape (see `art.ts`) and a name.
 * `print` values are the light-mode values of the matching tokens, kept literal so the picture looks the same everywhere.
 */
export const TOOTH_STATUSES: readonly ToothStatusDef[] = [
  { id: 'missing', label: both('Missing', 'مفقود'), short: both('Missing', 'مفقود'), print: '64748B', token: '--text-3', color: 'grey' },
  { id: 'caries', label: both('Caries', 'تسوس'), short: both('Caries', 'تسوس'), print: 'B91C1C', token: '--danger', color: 'red' },
  { id: 'restoration', label: both('Restoration / filling', 'حشوة / ترميم'), short: both('Restoration', 'حشوة'), print: '0780A6', token: '--accent', color: 'cyan' },
  { id: 'rct', label: both('Root canal treated', 'معالج لبياً (علاج جذور)'), short: both('Root canal', 'علاج جذور'), print: '6D5BD0', token: '--chart-2', color: 'violet' },
  { id: 'crown', label: both('Crown', 'تاج'), short: both('Crown', 'تاج'), print: 'B7791F', token: '--warn', color: 'amber' },
  { id: 'abutment', label: both('Bridge abutment', 'دعامة جسر'), short: both('Bridge abutment', 'دعامة جسر'), print: 'B7791F', token: '--warn', color: 'amber' },
  { id: 'pontic', label: both('Bridge pontic', 'وسيط جسر'), short: both('Bridge pontic', 'وسيط جسر'), print: 'B7791F', token: '--warn', color: 'amber' },
  { id: 'implant', label: both('Implant', 'زرعة'), short: both('Implant', 'زرعة'), print: '475569', token: '--text-2', color: 'slate' },
  { id: 'impacted', label: both('Impacted', 'مطمور'), short: both('Impacted', 'مطمور'), print: '047857', token: '--ok', color: 'green' },
  { id: 'extraction', label: both('Extraction planned', 'خلع مخطط'), short: both('Extraction', 'خلع'), print: 'D4372C', token: '--danger', color: 'coral' },
  { id: 'mobile', label: both('Mobile', 'متحرك'), short: both('Mobile', 'متحرك'), print: '0896C0', token: '--brand-cyan', color: 'sky' },
  { id: 'fractured', label: both('Fractured', 'مكسور'), short: both('Fractured', 'مكسور'), print: '16191F', token: '--text', color: 'ink' },
  { id: 'other', label: both('Other (note)', 'أخرى (ملاحظة)'), short: both('Other', 'أخرى'), print: '5C6879', token: '--text-3', color: 'steel' },
];

export const PLAN_ITEM_IDS = [
  'extraction',
  'restoration',
  'rct',
  'retreatment',
  'postCore',
  'crown',
  'onlay',
  'veneer',
  'bridgeAbutment',
  'bridgePontic',
  'implant',
  'scaling',
  'perioSurgery',
  'orthoMove',
  'whitening',
  'sealant',
  'pulpotomy',
  'ssc',
  'spaceMaintainer',
  'observe',
  'other',
] as const;
/** Fixed ids: they are stored in saved cases, so they are never renamed. */
export type PlanItemId = (typeof PLAN_ITEM_IDS)[number];

export interface PlanItemDef {
  id: PlanItemId;
  /** Full name (legend, picker, accessible label). */
  label: L10nPair;
  /** Short name for the summary table, the picture's legend and the plan chip ("Extraction: 18, 28"). */
  short: L10nPair;
}

/** The fixed list, in the order everything is shown (legend, summary, slide table, chips). Arabic follows the findings chart's words. */
export const PLAN_ITEMS: readonly PlanItemDef[] = [
  { id: 'extraction', label: both('Extraction', 'خلع'), short: both('Extraction', 'خلع') },
  { id: 'restoration', label: both('Filling / restoration', 'حشوة / ترميم'), short: both('Restoration', 'حشوة') },
  { id: 'rct', label: both('Root canal treatment', 'علاج جذور'), short: both('Root canal', 'علاج جذور') },
  { id: 'retreatment', label: both('Root canal retreatment', 'إعادة علاج الجذور'), short: both('Retreatment', 'إعادة علاج') },
  { id: 'postCore', label: both('Post and core', 'وتد وبناء'), short: both('Post & core', 'وتد وبناء') },
  { id: 'crown', label: both('Crown', 'تاج'), short: both('Crown', 'تاج') },
  { id: 'onlay', label: both('Onlay / inlay', 'أونلاي / إنلاي'), short: both('Onlay', 'أونلاي') },
  { id: 'veneer', label: both('Veneer', 'قشرة (فينير)'), short: both('Veneer', 'فينير') },
  { id: 'bridgeAbutment', label: both('Bridge abutment', 'دعامة جسر'), short: both('Bridge abutment', 'دعامة جسر') },
  { id: 'bridgePontic', label: both('Bridge pontic', 'وسيط جسر'), short: both('Bridge pontic', 'وسيط جسر') },
  { id: 'implant', label: both('Implant', 'زرعة'), short: both('Implant', 'زرعة') },
  { id: 'scaling', label: both('Scaling and root planing', 'تنظيف وتسوية الجذور'), short: both('Scaling', 'تنظيف') },
  { id: 'perioSurgery', label: both('Gum surgery', 'جراحة لثة'), short: both('Gum surgery', 'جراحة لثة') },
  { id: 'orthoMove', label: both('Orthodontic movement', 'حركة تقويمية'), short: both('Tooth movement', 'حركة تقويمية') },
  { id: 'whitening', label: both('Whitening', 'تبييض'), short: both('Whitening', 'تبييض') },
  { id: 'sealant', label: both('Fissure sealant', 'سادّ شقوق'), short: both('Sealant', 'سادّ شقوق') },
  { id: 'pulpotomy', label: both('Pulpotomy', 'بتر لب'), short: both('Pulpotomy', 'بتر لب') },
  { id: 'ssc', label: both('Stainless-steel crown', 'تاج فولاذي'), short: both('SS crown', 'تاج فولاذي') },
  { id: 'spaceMaintainer', label: both('Space maintainer', 'حافظ مسافة'), short: both('Space maintainer', 'حافظ مسافة') },
  { id: 'observe', label: both('Observe / monitor', 'مراقبة / متابعة'), short: both('Monitor', 'متابعة') },
  { id: 'other', label: both('Other (note)', 'أخرى (ملاحظة)'), short: both('Other', 'أخرى') },
];

/** The planned items a specialty's picker shows first (the most relevant ones); the rest sit behind "More". */
export const FIRST_PLAN_BY_SPECIALTY: Readonly<Record<string, readonly PlanItemId[]>> = {
  ortho: ['extraction', 'orthoMove', 'restoration', 'observe'],
  aligner: ['orthoMove', 'extraction', 'restoration', 'whitening'],
  endo: ['rct', 'retreatment', 'postCore', 'crown', 'onlay', 'restoration', 'extraction'],
  perio: ['scaling', 'perioSurgery', 'extraction', 'implant', 'observe'],
  prostho: ['crown', 'bridgeAbutment', 'bridgePontic', 'implant', 'onlay', 'veneer', 'postCore', 'extraction'],
  fullrehab: ['crown', 'bridgeAbutment', 'bridgePontic', 'implant', 'extraction', 'onlay', 'veneer', 'postCore', 'rct', 'scaling', 'perioSurgery'],
  implant: ['implant', 'extraction', 'bridgePontic', 'bridgeAbutment', 'crown'],
  surgery: ['extraction', 'implant', 'observe', 'restoration'],
  pedo: ['pulpotomy', 'ssc', 'spaceMaintainer', 'sealant', 'restoration', 'extraction'],
  cosmetic: ['veneer', 'whitening', 'crown', 'onlay', 'restoration'],
  resto: ['restoration', 'onlay', 'crown', 'rct', 'postCore', 'extraction'],
  general: ['restoration', 'crown', 'rct', 'extraction', 'scaling', 'implant'],
};
/** The first items for a specialty that has no entry above. */
export const DEFAULT_FIRST_PLAN: readonly PlanItemId[] = ['extraction', 'restoration', 'crown', 'rct', 'implant', 'observe'];

/**
 * The findings a specialty's picker lists first (the rest follow in the fixed order; all of them stay visible). Same spirit as the plan
 * table: what that specialty meets most often comes first. Endodontics starts with the fixed order itself.
 */
export const FIRST_FINDINGS_BY_SPECIALTY: Readonly<Record<string, readonly ToothStatusId[]>> = {
  ortho: ['missing', 'impacted', 'extraction', 'caries', 'restoration', 'mobile'],
  aligner: ['missing', 'impacted', 'caries', 'restoration', 'crown', 'implant'],
  endo: ['missing', 'caries', 'restoration', 'rct', 'crown'],
  perio: ['mobile', 'missing', 'caries', 'restoration', 'crown', 'implant', 'extraction'],
  prostho: ['missing', 'crown', 'abutment', 'pontic', 'implant', 'rct', 'restoration', 'extraction'],
  fullrehab: ['missing', 'caries', 'restoration', 'crown', 'abutment', 'pontic', 'implant', 'rct', 'fractured', 'mobile', 'extraction'],
  implant: ['missing', 'implant', 'extraction', 'impacted', 'crown', 'pontic', 'abutment'],
  surgery: ['impacted', 'extraction', 'missing', 'fractured', 'implant', 'mobile'],
  pedo: ['caries', 'restoration', 'missing', 'extraction', 'fractured', 'mobile', 'crown'],
  cosmetic: ['restoration', 'crown', 'fractured', 'caries', 'missing', 'implant'],
  resto: ['caries', 'restoration', 'crown', 'rct', 'fractured', 'missing', 'extraction'],
  general: ['caries', 'restoration', 'missing', 'rct', 'crown', 'extraction', 'implant'],
};
