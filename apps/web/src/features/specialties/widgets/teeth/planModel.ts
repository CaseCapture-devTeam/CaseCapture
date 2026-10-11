/**
 * Planned-treatment tooth chart data (`teethPlan`): the option tree of planned items (the 21 built-in roots and their branches), the
 * stored shape (always by FDI number), tolerant reading of it, and the small pure helpers the editor, the exports and the plan chips share.
 *
 * It is the sibling of the findings chart (`model.ts`): the findings say what IS in the mouth today, this says what the dentist
 * PLANS to do to each tooth. Numbering system and dentition are NOT stored here: they follow the findings chart of the same case
 * (or the dentist's saved preference when there is none), so the two charts always speak the same way.
 * A tooth stores the LEAF id of an item ("extraction.surgical"), never together with its own ancestor or descendant.
 */
import { TOOTH_OPTION_ID_RE, rootOf, walkOrder, type ToothOptionLabels, type ToothOptionTree } from '@casecapture/shared';
import { pick, type L10n, type Lang } from '../schema';
import { BUILTIN_TREE } from './builtinTree';
import { DEFAULT_FIRST_PLAN, FIRST_PLAN_BY_SPECIALTY, PLAN_ITEMS, PLAN_ITEM_IDS, type PlanItemDef, type PlanItemId } from './builtinRoots';
import { addLabels, groupByOption, namesOf, pruneLabels, readIds, readLabels, snapshotFor, withId } from './optionIds';
import { compareFdi, isValidFdi, toothText, type NumberingSystem } from './numbering';
import type { ToothChartData, ToothOptionId } from './model';

// The 21 roots keep living under their old names (they are stored in saved cases and read all over the app).
export { PLAN_ITEMS, PLAN_ITEM_IDS };
export type { PlanItemDef, PlanItemId };

const ITEM_BY_ID = new Map(PLAN_ITEMS.map((i) => [i.id, i]));
/** The definition of a BUILT-IN planned item (name). An option outside the built-in tree has none: ask the tree (`planLabelOf`, `markOf`). */
export const planItemDef = (id: PlanItemId): PlanItemDef => ITEM_BY_ID.get(id)!;

/** Specialties the table covers (a test keeps it equal to the built-in list). */
export const PLAN_ITEMS_BY_SPECIALTY = FIRST_PLAN_BY_SPECIALTY;

/** An option id of the plan tree: a built-in id, a branch ("extraction.surgical") or an option of the dentist's own. */
export type PlanOptionId = string;

/**
 * The picker's two groups for a specialty: the relevant root items first (in the specialty's own order, from the tree's table, else the
 * built-in one), the rest in the tree's order. "Other" is always last. Retired items are still listed (the picker hides the ones a tooth
 * does not hold).
 */
export function planItemsFor(specialtyId: string, tree: ToothOptionTree = BUILTIN_TREE): { main: string[]; more: string[] } {
  const roots = tree.plan.map((n) => n.id);
  const own = tree.firstBySpecialty[specialtyId]?.plan ?? (FIRST_PLAN_BY_SPECIALTY[specialtyId] as readonly string[] | undefined) ?? DEFAULT_FIRST_PLAN;
  const main = [...new Set(own.filter((i) => i !== 'other' && roots.includes(i)))];
  const more = roots.filter((i) => !main.includes(i) && i !== 'other');
  return { main, more: [...more, ...(roots.includes('other') ? ['other'] : [])] };
}

export const PLAN_NOTE_MAX = 60;

export interface PlanToothEntry {
  /** The option ids planned for the tooth (leaf ids; siblings may coexist, an ancestor and its descendant never), in tree order. */
  plan: PlanOptionId[];
  /** Only for the "other" item. */
  note?: string;
}

/** What is stored for the planned-treatment chart. Keys are FDI numbers whatever system is shown. */
export interface ToothPlanData {
  formatVersion: 1;
  teeth: Record<string, PlanToothEntry>;
  /** Names of the options held here that are not in the built-in tree (a dentist's own, or one the owner added). */
  labels?: ToothOptionLabels;
  /**
   * The exact plan-chip text this chart last put in the treatment plan (so it can replace it when the teeth change). A key is either an option's full id ("crown":
   * older data, ONE joined line for all the option's teeth, or the strip's chip) or `<optionId>@<teeth>` ("crown@14,15": the connected flow's line of ONE group of
   * teeth, named like the step record of that group, see `planStepKey`). Lines follow the groups the dentist chose, so an option can have several.
   */
  _applied?: Record<string, string>;
  /** Plan chips the dentist dismissed (suggestion ids): not offered again until the teeth of that item change. */
  _dismissed?: string[];
  /**
   * Lines (keys as in `_applied`: an option's full id, or `<optionId>@<teeth>` for one group) that the dentist deleted or reworded after the app wrote them: the app does
   * not write that line again, nor overwrite his words, while the option stays planned (the same memory the diagnosis keeps, see cases/cycle/sync.ts). Only written with
   * the connected flow on; forgotten when the option has no teeth left.
   */
  _lineOff?: string[];
  /**
   * The journey steps made from the plan, one record each (so one treatment can have several steps, told apart by their teeth). A key is either an option id
   * ("extraction", older data: one record per option) or `<optionId>@<teeth>` ("extraction@44,45": the option and the FDI teeth the step was made for, in chart
   * order; it names the record and is not changed when the step later loses a tooth). See `planStepKey`. At most `PLAN_STEPS_MAX` records (the oldest go first).
   */
  _steps?: Record<string, PlanStepMemory>;
  /** Step suggestions the dentist dismissed (their ids hold the option and its teeth, so a change of the teeth makes one new again). */
  _stepsDismissed?: string[];
  /**
   * The dentist's own word on whether a tooth is finished, over what its journey steps say: `done` = marked finished by hand, `open` = NOT
   * finished although every step about it is ticked. A top-level key (like `_applied`), so older versions of the app keep it as an unknown key.
   * A tooth with no plan item can hold one: it lives here, not in `teeth`.
   */
  _state?: Record<string, ToothOverride>;
  /**
   * Which planned treatments answer which problem: the finding's option id in the diagnosis ("periodontal.calculus") → the plan option ids (full ids) the dentist chose FOR that
   * problem. A top-level key (like `_applied`), so older versions of the app keep it as an unknown key. A treatment nobody linked is judged by the usual choices (see cases/cycle/answers.ts).
   */
  _for?: Record<string, string[]>;
}

/** The dentist's correction of a tooth's finished state (see `ToothPlanData._state`). */
export type ToothOverride = 'done' | 'open';

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const DISMISSED_MAX = 100;
export const OVERRIDE_MAX = 64;
/** How many problems a plan remembers answers for, and how many treatments each. */
export const FOR_FINDINGS_MAX = 200;
export const FOR_OPTIONS_MAX = 12;
const FOR_ID_MAX = 80;

function readFor(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!isRecord(raw)) return out;
  for (const [finding, v] of Object.entries(raw)) {
    if (Object.keys(out).length >= FOR_FINDINGS_MAX) break;
    if (!finding || finding.length > FOR_ID_MAX || !Array.isArray(v)) continue;
    const ids = [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x && x.length <= FOR_ID_MAX))].slice(0, FOR_OPTIONS_MAX);
    if (ids.length) out[finding] = ids;
  }
  return out;
}

/* ---- "From your plan" (steps suggested from the plan): what the chart remembers about them. Helpers live in cases/planSteps.ts. ---- */

export interface PlanStepMemory {
  stage: string;
  text: string;
  /** The teeth that were written on the step (FDI): the step follows the plan only while it still holds exactly these. */
  teeth: string[];
  /**
   * The app put the step in the stage it GUESSED (no stage matched for sure): the screens say "check stage" until the dentist confirms or changes the stage. Additive: older
   * versions keep it as an unknown key. A step that is ticked or skipped is closed, so the mark no longer counts (see `cases/planDecide.ts`).
   */
  guess?: true;
}

/** How many step records the chart remembers. */
export const PLAN_STEPS_MAX = 120;

/** The key of a step record: the option and the teeth the step was made for (`extraction@44,45`). A key without "@" is the older one-per-option form. */
export const planStepKey = (optionId: string, teeth: readonly string[]): string => `${optionId}@${teeth.join(',')}`;

/** The option a step record belongs to (its key may be the option id alone, or `<optionId>@<teeth>`). */
export const planStepOptionOf = (key: string): string => key.split('@')[0]!;

const STEP_KEY_TEETH_RE = /^\d{2}(,\d{2}){0,31}$/;
/** Is this a well-formed `<optionId>` or `<optionId>@<teeth>` (the key of a step record, and of a plan line's memory)? */
export const isStepKey = (k: string): boolean => {
  const [option, teeth, ...more] = k.split('@');
  return !more.length && TOOTH_OPTION_ID_RE.test(option!) && (teeth === undefined || STEP_KEY_TEETH_RE.test(teeth));
};

/** The teeth a `<optionId>@<teeth>` key names (FDI, as written); none for a key that is an option id alone. */
export const planStepKeyTeeth = (key: string): string[] => {
  const at = key.indexOf('@');
  return at < 0 ? [] : key.slice(at + 1).split(',').filter(Boolean);
};

function readPlanSteps(raw: unknown): Record<string, PlanStepMemory> {
  const out: Record<string, PlanStepMemory> = {};
  if (!isRecord(raw)) return out;
  for (const [k, v] of Object.entries(raw).slice(-PLAN_STEPS_MAX)) {
    if (!isStepKey(k) || !isRecord(v) || typeof v.stage !== 'string' || !v.stage || typeof v.text !== 'string' || !v.text.trim()) continue;
    const teeth = Array.isArray(v.teeth) ? [...new Set(v.teeth.filter((x): x is string => isValidFdi(x)))].sort(compareFdi) : [];
    out[k] = { stage: v.stage, text: v.text, teeth, ...(v.guess === true ? { guess: true as const } : {}) };
  }
  return out;
}

/**
 * Whatever is stored (nothing, an old shape, garbage) → a clean plan. Keeps unknown top-level keys. Never throws.
 * A well-formed option id the tree does not know stays (it may be another device's own option); an old plan of root ids reads as it did.
 */
export function parseToothPlan(raw: unknown, tree: ToothOptionTree = BUILTIN_TREE): ToothPlanData {
  const rec = isRecord(raw) ? raw : {};
  const teeth: Record<string, PlanToothEntry> = {};
  const src = isRecord(rec.teeth) ? rec.teeth : {};
  for (const fdi of Object.keys(src).filter(isValidFdi).sort(compareFdi)) {
    const e = src[fdi];
    if (!isRecord(e)) continue;
    const plan = readIds(e.plan, tree.plan);
    const note = typeof e.note === 'string' ? e.note.trim().slice(0, PLAN_NOTE_MAX) : '';
    if (!plan.length) continue;
    teeth[fdi] = { plan, ...(note && plan.includes('other') ? { note } : {}) };
  }
  const { teeth: _t, formatVersion: _f, labels: rawLabels, _applied: rawApplied, _dismissed: rawDismissed, _lineOff: rawLineOff, _steps: rawSteps, _stepsDismissed: rawStepsDismissed, _state: rawState, _for: rawFor, ...unknown } = rec;
  const applied: Record<string, string> = {};
  if (isRecord(rawApplied)) for (const [k, v] of Object.entries(rawApplied)) if (isStepKey(k) && typeof v === 'string' && v.trim()) applied[k] = v;
  const dismissed = Array.isArray(rawDismissed) ? [...new Set(rawDismissed.filter((x): x is string => typeof x === 'string'))].slice(-DISMISSED_MAX) : [];
  const lineOff = Array.isArray(rawLineOff) ? [...new Set(rawLineOff.filter((x): x is string => typeof x === 'string' && isStepKey(x)))].slice(-DISMISSED_MAX) : [];
  const labels = readLabels('plan', rawLabels, Object.values(teeth).flatMap((t) => t.plan));
  const steps = readPlanSteps(rawSteps);
  const stepsDismissed = Array.isArray(rawStepsDismissed) ? [...new Set(rawStepsDismissed.filter((x): x is string => typeof x === 'string'))].slice(-DISMISSED_MAX) : [];
  const state: Record<string, ToothOverride> = {};
  if (isRecord(rawState)) {
    for (const fdi of Object.keys(rawState).filter(isValidFdi).sort(compareFdi)) {
      const v = rawState[fdi];
      if ((v === 'done' || v === 'open') && Object.keys(state).length < OVERRIDE_MAX) state[fdi] = v;
    }
  }
  const answers = readFor(rawFor);
  return {
    ...unknown,
    formatVersion: 1,
    teeth,
    ...(labels ? { labels } : {}),
    ...(Object.keys(applied).length ? { _applied: applied } : {}),
    ...(dismissed.length ? { _dismissed: dismissed } : {}),
    ...(lineOff.length ? { _lineOff: lineOff } : {}),
    ...(Object.keys(steps).length ? { _steps: steps } : {}),
    ...(stepsDismissed.length ? { _stepsDismissed: stepsDismissed } : {}),
    ...(Object.keys(state).length ? { _state: state } : {}),
    ...(Object.keys(answers).length ? { _for: answers } : {}),
  };
}

export const hasPlanData = (raw: unknown): boolean => Object.keys(parseToothPlan(raw).teeth).length > 0;

/** What the dentist said about a tooth by hand: `done`, `open`, or undefined (follow the steps). */
export const toothOverride = (plan: Pick<ToothPlanData, '_state'> | undefined, fdi: string): ToothOverride | undefined => plan?._state?.[fdi];

/** Set (or, with null, remove) the dentist's correction of one tooth. A new plan; an empty map takes the key away. A malformed FDI changes nothing. */
export function setToothOverride<T extends Pick<ToothPlanData, '_state'>>(plan: T, fdi: string, value: ToothOverride | null): T {
  if (!isValidFdi(fdi)) return plan;
  const next = { ...(plan._state ?? {}) };
  if (value) next[fdi] = value;
  else delete next[fdi];
  const { _state: _drop, ...rest } = plan;
  return (Object.keys(next).length ? { ...rest, _state: next } : rest) as T;
}

/** Keep the corrections of the given teeth only (the ones that still have a plan item or a step). A new plan. */
export function pruneToothOverrides<T extends Pick<ToothPlanData, '_state'>>(plan: T, keepFdi: ReadonlySet<string>): T {
  if (!plan._state) return plan;
  const next = Object.fromEntries(Object.entries(plan._state).filter(([fdi]) => keepFdi.has(fdi)));
  const { _state: _drop, ...rest } = plan;
  return (Object.keys(next).length ? { ...rest, _state: next } : rest) as T;
}

/** The chart emptied the way "Clear chart" does it: no teeth, no names of their options, no corrections (progress goes with the chart). Everything else is kept. */
export function clearPlanChart(plan: ToothPlanData): ToothPlanData {
  const { labels: _l, _state: _s, _for: _f, ...rest } = plan;
  return { ...rest, teeth: {} };
}

/** Teeth that carry a planned item, in chart order. */
export const plannedTeeth = (data: ToothPlanData): string[] => Object.keys(data.teeth).sort(compareFdi);

export interface PlanSummary {
  /** The option id (a root such as "extraction" or a branch such as "extraction.surgical"). */
  item: PlanOptionId;
  /** Its root ("extraction"). */
  root: string;
  /** Full name for a root, the path ("Extraction · surgical") for a branch: what the legend prints. */
  label: L10n;
  /** The path with the short names ("Extraction · surgical"): the summary table and the chips. */
  short: L10n;
  /** Same as `short`. */
  path: L10n;
  /** FDI numbers in chart order. */
  teeth: string[];
}

/** Teeth per planned option, in tree order (a branch right after its root); options nobody has are left out. */
export function summarizePlan(data: ToothPlanData, tree: ToothOptionTree = BUILTIN_TREE): PlanSummary[] {
  return groupByOption(tree.plan, plannedTeeth(data), (t) => data.teeth[t].plan).map(({ id, teeth }) => ({
    item: id,
    root: rootOf(id),
    ...namesOf(tree.plan, data.labels, id),
    teeth,
  }));
}

/** The full name of a planned option in both languages: the tree, else the chart's snapshot, else the root's name plus the raw word. Never empty. */
export function planLabelOf(tree: ToothOptionTree, labels: ToothOptionLabels | undefined, id: PlanOptionId): L10n {
  return namesOf(tree.plan, labels, id).label;
}

/** The path of a planned option ("Extraction · surgical"), in both languages. */
export function planPathOf(tree: ToothOptionTree, labels: ToothOptionLabels | undefined, id: PlanOptionId): L10n {
  return namesOf(tree.plan, labels, id).path;
}

/** The teeth of one item, one text each, numbered the way the chart shows them; a note on an "other" tooth follows in brackets. */
export function planTeethChips(data: ToothPlanData, s: Pick<PlanSummary, 'item' | 'teeth'>, system: NumberingSystem): string[] {
  return s.teeth.map((t) => {
    const note = s.item === 'other' ? data.teeth[t]?.note : undefined;
    return toothText(t, system) + (note ? ` (${note})` : '');
  });
}

/** The teeth of one item as text, numbered the way the chart shows them; a note on an "other" tooth follows in brackets. */
export function planTeethText(data: ToothPlanData, s: Pick<PlanSummary, 'item' | 'teeth'>, system: NumberingSystem): string {
  return planTeethChips(data, s, system).join(', ');
}

/** "Extraction · surgical: 18, 28 · Crown: 16": the plan as one line. */
export function planSummaryLine(data: ToothPlanData, lang: Lang, system: NumberingSystem, tree: ToothOptionTree = BUILTIN_TREE): string {
  return summarizePlan(data, tree)
    .map((s) => `${pick(s.short, lang)}: ${planTeethText(data, s, system)}`)
    .join(' · ');
}

/**
 * Set (or clear) one planned option on several teeth at once. Returns a new plan; the input is not changed. Setting an option takes off its
 * own ancestors and descendants only (siblings stay); clearing removes only it.
 */
export function applyPlanItem(data: ToothPlanData, teeth: readonly string[], item: PlanOptionId, on: boolean, tree: ToothOptionTree = BUILTIN_TREE): ToothPlanData {
  if (!TOOTH_OPTION_ID_RE.test(item)) return data;
  const next: Record<string, PlanToothEntry> = { ...data.teeth };
  let changed = false;
  for (const t of teeth) {
    if (!isValidFdi(t)) continue;
    const cur = next[t] ?? { plan: [] };
    const has = cur.plan.includes(item);
    if (on === has) continue;
    const list = on ? withId(tree.plan, cur.plan, item) : cur.plan.filter((s) => s !== item);
    changed = true;
    if (!list.length) delete next[t];
    else next[t] = { plan: list, ...(list.includes('other') && cur.note ? { note: cur.note } : {}) };
  }
  if (!changed) return data;
  const inUse = Object.values(next).flatMap((e) => e.plan);
  const labels = pruneLabels('plan', on ? addLabels(data.labels, snapshotFor('plan', tree.plan, item)) : data.labels, inUse);
  const { labels: _drop, ...rest } = data;
  return { ...rest, teeth: next, ...(labels ? { labels } : {}) };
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
  const { labels: _drop, ...rest } = data;
  const labels = pruneLabels('plan', data.labels, Object.values(next).flatMap((e) => e.plan));
  return { ...rest, teeth: next, ...(labels ? { labels } : {}) };
};

/** Teeth of the findings chart that hold this finding or one of its branches (the "Extraction planned" teeth, for instance), in chart order. */
export const teethWithFinding = (findings: ToothChartData | undefined, status: ToothOptionId): string[] =>
  findings ? Object.keys(findings.teeth).filter((t) => findings.teeth[t].status.some((s) => rootOf(s) === rootOf(status))).sort(compareFdi) : [];

/** The plan items a finding can be copied into, by root (today: the teeth marked "Extraction planned" become planned extractions). */
export const FINDING_TO_PLAN: Partial<Record<ToothOptionId, PlanOptionId>> = { extraction: 'extraction' };

/**
 * The plan option a finding copies into: the same branch when the plan tree has it ("extraction.surgical" in both), else the root's item.
 * Undefined when the finding's root has no plan item.
 */
export function planIdForFinding(findingId: ToothOptionId, tree: ToothOptionTree = BUILTIN_TREE): PlanOptionId | undefined {
  const root = FINDING_TO_PLAN[rootOf(findingId)];
  if (!root) return undefined;
  return walkOrder(tree.plan).includes(findingId) ? findingId : root;
}

