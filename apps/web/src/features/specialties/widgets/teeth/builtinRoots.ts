/**
 * The ROOTS of the built-in option trees. The first 13 findings and the first 21 planned items are exactly as they have always been (ids,
 * names, short names, colours, marks): they are stored in saved cases, so they are never renamed. Later releases only ADD roots, before
 * "other" (which stays last). A root added later has no shape of its own in the drawing code: it carries a `mark` from the generic set (a
 * plain shape or letters), which every picture already draws. This file has no imports from the rest of the chart code, so the tree
 * (`builtinTree.ts`), the models and the drawing can all read it without a cycle.
 */
import type { MarkColorId, ToothMark } from '@casecapture/shared';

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
  // added later: each has a generic mark (see TOOTH_STATUSES)
  'pulp',
  'periodontal',
  'recession',
  'wear',
  'discoloured',
  'enamelDefect',
  'malposition',
  'developmental',
  'trauma',
  'appliance',
  'sensitive',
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
  /** The mark of a root added after the first 13: a generic shape or letters. The first 13 have none (their shape is their id). */
  mark?: ToothMark;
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
  { id: 'pulp', label: both('Pulp / periapical disease', 'مرض اللب أو ما حول الذروة'), short: both('Pulp', 'لب'), print: 'B91C1C', token: '--danger', color: 'red', mark: { shape: 'triangle', color: 'red' } },
  { id: 'periodontal', label: both('Pocket / bone loss', 'جيب لثوي أو فقد عظمي'), short: both('Pocket', 'جيب لثوي'), print: '0896C0', token: '--brand-cyan', color: 'sky', mark: { shape: 'hatch', color: 'sky' } },
  { id: 'recession', label: both('Gum recession', 'انحسار اللثة'), short: both('Recession', 'انحسار'), print: 'D4372C', token: '--danger', color: 'coral', mark: { shape: 'bar', color: 'coral' } },
  { id: 'wear', label: both('Tooth wear', 'تآكل السن'), short: both('Wear', 'تآكل'), print: 'B7791F', token: '--warn', color: 'amber', mark: { shape: 'diamond', color: 'amber' } },
  { id: 'discoloured', label: both('Discoloured', 'متغيّر اللون'), short: both('Discoloured', 'تلوّن'), print: '475569', token: '--text-2', color: 'slate', mark: { shape: 'star', color: 'slate' } },
  { id: 'enamelDefect', label: both('Enamel defect', 'عيب في المينا'), short: both('Enamel defect', 'عيب مينا'), print: '6D5BD0', token: '--chart-2', color: 'violet', mark: { badge: 'ED', color: 'violet' } },
  { id: 'malposition', label: both('Malposition', 'سوء وضع السن'), short: both('Malposition', 'سوء وضع'), print: '047857', token: '--ok', color: 'green', mark: { badge: 'MP', color: 'green' } },
  { id: 'developmental', label: both('Developmental anomaly', 'شذوذ نمائي'), short: both('Developmental', 'نمائي'), print: '5C6879', token: '--text-3', color: 'steel', mark: { badge: 'DV', color: 'steel' } },
  { id: 'trauma', label: both('Trauma', 'رضّ (إصابة)'), short: both('Trauma', 'رضّ'), print: '16191F', token: '--text', color: 'ink', mark: { badge: 'TR', color: 'ink' } },
  { id: 'appliance', label: both('Appliance on tooth', 'جهاز على السن'), short: both('Appliance', 'جهاز'), print: '475569', token: '--text-2', color: 'slate', mark: { badge: 'AP', color: 'slate' } },
  { id: 'sensitive', label: both('Sensitivity', 'حساسية'), short: both('Sensitivity', 'حساسية'), print: '0896C0', token: '--brand-cyan', color: 'sky', mark: { badge: 'S', color: 'sky' } },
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
  // added later: each has a generic mark (see PLAN_ITEMS)
  'rootResection',
  'splint',
  'occlusalAdjust',
  'denture',
  'exposure',
  'lesionSurgery',
  'replant',
  'fluoride',
  'recontour',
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
  /** The mark of a root added after the first 21: a generic shape or letters (no colour: it draws in the plan colour). The first 21 have none. */
  mark?: ToothMark;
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
  { id: 'rootResection', label: both('Hemisection / root amputation', 'شطر السن أو بتر جذر'), short: both('Root resection', 'بتر جذر'), mark: { badge: 'HS' } },
  { id: 'splint', label: both('Splint / fixed retainer', 'جبيرة أو مثبّت ثابت'), short: both('Splint', 'جبيرة'), mark: { shape: 'bar' } },
  { id: 'occlusalAdjust', label: both('Occlusal adjustment', 'تعديل الإطباق'), short: both('Occlusal adjustment', 'تعديل الإطباق'), mark: { badge: 'OA' } },
  { id: 'denture', label: both('Removable denture tooth', 'سن في طقم متحرك'), short: both('Denture', 'طقم متحرك'), mark: { badge: 'RD' } },
  { id: 'exposure', label: both('Surgical exposure', 'كشف جراحي'), short: both('Exposure', 'كشف جراحي'), mark: { shape: 'triangle' } },
  { id: 'lesionSurgery', label: both('Cyst / lesion surgery', 'جراحة كيس أو آفة'), short: both('Lesion surgery', 'جراحة آفة'), mark: { shape: 'hatch' } },
  { id: 'replant', label: both('Replantation / transplantation', 'إعادة زرع أو نقل سن'), short: both('Replant / transplant', 'زرع أو نقل سن'), mark: { badge: 'RP' } },
  { id: 'fluoride', label: both('Fluoride / preventive', 'فلورايد أو وقاية'), short: both('Preventive', 'وقاية'), mark: { badge: 'F' } },
  { id: 'recontour', label: both('Recontouring', 'إعادة تشكيل السن'), short: both('Recontouring', 'إعادة تشكيل'), mark: { shape: 'diamond' } },
  { id: 'other', label: both('Other (note)', 'أخرى (ملاحظة)'), short: both('Other', 'أخرى') },
];

/** The planned items a specialty's picker shows first (the most relevant ones); the rest sit behind "More". */
export const FIRST_PLAN_BY_SPECIALTY: Readonly<Record<string, readonly PlanItemId[]>> = {
  ortho: ['extraction', 'orthoMove', 'restoration', 'observe', 'exposure', 'splint'],
  aligner: ['orthoMove', 'extraction', 'restoration', 'whitening', 'recontour'],
  endo: ['rct', 'retreatment', 'postCore', 'crown', 'onlay', 'restoration', 'extraction', 'rootResection'],
  perio: ['scaling', 'perioSurgery', 'extraction', 'implant', 'observe', 'splint', 'rootResection', 'occlusalAdjust'],
  prostho: ['crown', 'bridgeAbutment', 'bridgePontic', 'implant', 'onlay', 'veneer', 'postCore', 'extraction', 'denture', 'occlusalAdjust'],
  fullrehab: ['crown', 'bridgeAbutment', 'bridgePontic', 'implant', 'extraction', 'onlay', 'veneer', 'postCore', 'rct', 'scaling', 'perioSurgery', 'denture', 'occlusalAdjust'],
  implant: ['implant', 'extraction', 'bridgePontic', 'bridgeAbutment', 'crown', 'denture', 'lesionSurgery'],
  surgery: ['extraction', 'lesionSurgery', 'exposure', 'implant', 'replant', 'observe', 'restoration'],
  pedo: ['pulpotomy', 'ssc', 'spaceMaintainer', 'sealant', 'restoration', 'extraction', 'fluoride', 'replant'],
  cosmetic: ['veneer', 'whitening', 'crown', 'onlay', 'restoration', 'recontour'],
  resto: ['restoration', 'onlay', 'crown', 'rct', 'postCore', 'extraction', 'fluoride'],
  general: ['restoration', 'crown', 'rct', 'extraction', 'scaling', 'implant', 'fluoride'],
  tmd: ['occlusalAdjust', 'crown', 'onlay', 'restoration', 'observe'],
};
/** The first items for a specialty that has no entry above. */
export const DEFAULT_FIRST_PLAN: readonly PlanItemId[] = ['extraction', 'restoration', 'crown', 'rct', 'implant', 'observe'];

/**
 * The findings a specialty's picker lists first (the rest follow in the fixed order; all of them stay visible). Same spirit as the plan
 * table: what that specialty meets most often comes first. Endodontics starts with the fixed order itself.
 */
export const FIRST_FINDINGS_BY_SPECIALTY: Readonly<Record<string, readonly ToothStatusId[]>> = {
  ortho: ['malposition', 'missing', 'impacted', 'developmental', 'extraction', 'appliance', 'caries', 'restoration'],
  aligner: ['malposition', 'missing', 'impacted', 'caries', 'restoration', 'crown', 'implant', 'recession'],
  endo: ['pulp', 'caries', 'restoration', 'rct', 'crown', 'fractured', 'trauma', 'missing'],
  perio: ['periodontal', 'recession', 'mobile', 'missing', 'implant', 'caries', 'restoration', 'crown'],
  prostho: ['missing', 'crown', 'abutment', 'pontic', 'implant', 'rct', 'restoration', 'wear', 'malposition', 'extraction'],
  fullrehab: ['missing', 'caries', 'restoration', 'crown', 'abutment', 'pontic', 'implant', 'rct', 'wear', 'periodontal', 'fractured', 'mobile', 'extraction'],
  implant: ['missing', 'implant', 'extraction', 'periodontal', 'impacted', 'crown', 'pontic', 'abutment'],
  surgery: ['impacted', 'extraction', 'missing', 'fractured', 'trauma', 'pulp', 'implant', 'developmental'],
  pedo: ['caries', 'restoration', 'pulp', 'trauma', 'enamelDefect', 'developmental', 'missing', 'appliance', 'extraction'],
  cosmetic: ['discoloured', 'restoration', 'crown', 'fractured', 'wear', 'malposition', 'enamelDefect', 'recession', 'caries', 'missing'],
  resto: ['caries', 'restoration', 'wear', 'sensitive', 'fractured', 'crown', 'rct', 'pulp', 'missing'],
  general: ['caries', 'restoration', 'missing', 'pulp', 'rct', 'crown', 'periodontal', 'extraction', 'implant'],
  tmd: ['wear', 'fractured', 'mobile', 'missing', 'malposition', 'restoration', 'crown'],
};
/** The findings shown first for a specialty that has no entry above (a dentist's own template, oral medicine, sleep): the original twelve, in their old order. */
export const DEFAULT_FIRST_FINDINGS: readonly ToothStatusId[] = ['missing', 'caries', 'restoration', 'rct', 'crown', 'abutment', 'pontic', 'implant', 'impacted', 'extraction', 'mobile', 'fractured'];
