/**
 * Planned-treatment tooth chart data (`teethPlan`): the fixed list of planned items, the stored shape (always by FDI number),
 * tolerant reading of it, and the small pure helpers the editor, the exports and the plan chips share.
 *
 * It is the sibling of the findings chart (`model.ts`): the findings say what IS in the mouth today, this says what the dentist
 * PLANS to do to each tooth. Numbering system and dentition are NOT stored here: they follow the findings chart of the same case
 * (or the dentist's saved preference when there is none), so the two charts always speak the same way.
 */
import { both, pick, type L10n, type Lang } from '../schema';
import { compareFdi, isValidFdi, toothText, type NumberingSystem } from './numbering';
import type { ToothChartData, ToothStatusId } from './model';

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
  label: L10n;
  /** Short name for the summary table, the picture's legend and the plan chip ("Extraction: 18, 28"). */
  short: L10n;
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
const ITEM_BY_ID = new Map(PLAN_ITEMS.map((i) => [i.id, i]));
export const planItemDef = (id: PlanItemId): PlanItemDef => ITEM_BY_ID.get(id)!;
const isItemId = (x: unknown): x is PlanItemId => typeof x === 'string' && ITEM_BY_ID.has(x as PlanItemId);
const ITEM_RANK = new Map(PLAN_ITEM_IDS.map((s, i) => [s, i]));
const byRank = (a: PlanItemId, b: PlanItemId) => ITEM_RANK.get(a)! - ITEM_RANK.get(b)!;

/** The planned items a specialty's picker shows first (the most relevant ones); the rest sit behind "More". */
const FIRST_BY_SPECIALTY: Readonly<Record<string, readonly PlanItemId[]>> = {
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
const DEFAULT_FIRST: readonly PlanItemId[] = ['extraction', 'restoration', 'crown', 'rct', 'implant', 'observe'];

/** Specialties the table above covers (a test keeps it equal to the built-in list). */
export const PLAN_ITEMS_BY_SPECIALTY = FIRST_BY_SPECIALTY;

/** The picker's two groups for a specialty: the relevant items first (in the specialty's own order), the rest in the fixed order. "Other" is always last. */
export function planItemsFor(specialtyId: string): { main: PlanItemId[]; more: PlanItemId[] } {
  const first = (FIRST_BY_SPECIALTY[specialtyId] ?? DEFAULT_FIRST).filter((i) => i !== 'other');
  const main: PlanItemId[] = [...new Set<PlanItemId>(first)];
  const more = PLAN_ITEM_IDS.filter((i) => !main.includes(i) && i !== 'other');
  return { main, more: [...more, 'other'] };
}

export const PLAN_NOTE_MAX = 60;

export interface PlanToothEntry {
  plan: PlanItemId[];
  /** Only for the "other" item. */
  note?: string;
}

/** What is stored for the planned-treatment chart. Keys are FDI numbers whatever system is shown. */
export interface ToothPlanData {
  formatVersion: 1;
  teeth: Record<string, PlanToothEntry>;
  /** Per item: the exact plan-chip text this chart last put in the treatment plan (so it can replace it when the teeth change). */
  _applied?: Record<string, string>;
  /** Plan chips the dentist dismissed (suggestion ids): not offered again until the teeth of that item change. */
  _dismissed?: string[];
}

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const DISMISSED_MAX = 100;

/** Whatever is stored (nothing, an old shape, garbage) → a clean plan. Keeps unknown top-level keys. Never throws. */
export function parseToothPlan(raw: unknown): ToothPlanData {
  const rec = isRecord(raw) ? raw : {};
  const teeth: Record<string, PlanToothEntry> = {};
  const src = isRecord(rec.teeth) ? rec.teeth : {};
  for (const fdi of Object.keys(src).filter(isValidFdi).sort(compareFdi)) {
    const e = src[fdi];
    if (!isRecord(e)) continue;
    const list = Array.isArray(e.plan) ? e.plan : typeof e.plan === 'string' ? [e.plan] : [];
    const plan = [...new Set(list.filter(isItemId))].sort(byRank);
    const note = typeof e.note === 'string' ? e.note.trim().slice(0, PLAN_NOTE_MAX) : '';
    if (!plan.length) continue;
    teeth[fdi] = { plan, ...(note && plan.includes('other') ? { note } : {}) };
  }
  const { teeth: _t, formatVersion: _f, _applied: rawApplied, _dismissed: rawDismissed, ...unknown } = rec;
  const applied: Record<string, string> = {};
  if (isRecord(rawApplied)) for (const [k, v] of Object.entries(rawApplied)) if (isItemId(k) && typeof v === 'string' && v.trim()) applied[k] = v;
  const dismissed = Array.isArray(rawDismissed) ? [...new Set(rawDismissed.filter((x): x is string => typeof x === 'string'))].slice(-DISMISSED_MAX) : [];
  return {
    ...unknown,
    formatVersion: 1,
    teeth,
    ...(Object.keys(applied).length ? { _applied: applied } : {}),
    ...(dismissed.length ? { _dismissed: dismissed } : {}),
  };
}

export const hasPlanData = (raw: unknown): boolean => Object.keys(parseToothPlan(raw).teeth).length > 0;

/** Teeth that carry a planned item, in chart order. */
export const plannedTeeth = (data: ToothPlanData): string[] => Object.keys(data.teeth).sort(compareFdi);

export interface PlanSummary {
  item: PlanItemId;
  /** FDI numbers in chart order. */
  teeth: string[];
}

/** Teeth per planned item, in the fixed item order; items nobody has are left out. */
export function summarizePlan(data: ToothPlanData): PlanSummary[] {
  const teeth = plannedTeeth(data);
  return PLAN_ITEM_IDS.map((item) => ({ item, teeth: teeth.filter((t) => data.teeth[t].plan.includes(item)) })).filter((s) => s.teeth.length > 0);
}

/** The teeth of one item as text, numbered the way the chart shows them; a note on an "other" tooth follows in brackets. */
export function planTeethText(data: ToothPlanData, s: PlanSummary, system: NumberingSystem): string {
  return s.teeth
    .map((t) => {
      const note = s.item === 'other' ? data.teeth[t]?.note : undefined;
      return toothText(t, system) + (note ? ` (${note})` : '');
    })
    .join(', ');
}

/** "Extraction: 18, 28 · Crown: 16": the plan as one line. */
export function planSummaryLine(data: ToothPlanData, lang: Lang, system: NumberingSystem): string {
  return summarizePlan(data)
    .map((s) => `${pick(planItemDef(s.item).short, lang)}: ${planTeethText(data, s, system)}`)
    .join(' · ');
}

/** Set (or clear) one planned item on several teeth at once. Returns a new plan; the input is not changed. */
export function applyPlanItem(data: ToothPlanData, teeth: readonly string[], item: PlanItemId, on: boolean): ToothPlanData {
  const next: Record<string, PlanToothEntry> = { ...data.teeth };
  for (const t of teeth) {
    if (!isValidFdi(t)) continue;
    const cur = next[t] ?? { plan: [] };
    const has = cur.plan.includes(item);
    if (on === has) continue;
    const list = (on ? [...cur.plan, item] : cur.plan.filter((s) => s !== item)).sort(byRank);
    if (!list.length) delete next[t];
    else next[t] = { plan: list, ...(list.includes('other') && cur.note ? { note: cur.note } : {}) };
  }
  return { ...data, teeth: next };
}

export function setPlanNote(data: ToothPlanData, tooth: string, note: string): ToothPlanData {
  const cur = data.teeth[tooth];
  if (!cur || !cur.plan.includes('other')) return data;
  const text = note.slice(0, PLAN_NOTE_MAX);
  return { ...data, teeth: { ...data.teeth, [tooth]: { plan: cur.plan, ...(text.trim() ? { note: text } : {}) } } };
}

export const clearPlanTooth = (data: ToothPlanData, tooth: string): ToothPlanData => {
  const next = { ...data.teeth };
  delete next[tooth];
  return { ...data, teeth: next };
};

/** Teeth of the findings chart that carry this finding (the "Extraction planned" teeth, for instance), in chart order. */
export const teethWithFinding = (findings: ToothChartData | undefined, status: ToothStatusId): string[] =>
  findings ? Object.keys(findings.teeth).filter((t) => findings.teeth[t].status.includes(status)).sort(compareFdi) : [];

/** The plan items a finding can be copied into (today: the teeth marked "Extraction planned" become planned extractions). */
export const FINDING_TO_PLAN: Partial<Record<ToothStatusId, PlanItemId>> = { extraction: 'extraction' };
