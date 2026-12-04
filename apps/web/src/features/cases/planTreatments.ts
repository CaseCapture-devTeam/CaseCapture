import type { ToothOptionTree } from '@casecapture/shared';
import { justifyKey, type CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { pick, type Lang } from '@/features/specialties/widgets/schema';
import { storedSystem } from '@/features/specialties/widgets/teeth/model';
import { lineGroups, lineTextOf, type LineGroup } from '@/features/specialties/widgets/teeth/planLines';
import { parseToothPlan, summarizePlan, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { locate, planChipTextFor } from '@/features/specialties/widgets/teeth/planSuggest';
import { chipKey } from '@/lib/chipAlias';
import type { LearnedItem } from '@/storage/db';
import { matchPlanRow } from '@/features/templates/identity';
import { ensureSteps, stepsOfOption, type DecideOptions, type TreatmentStep } from './planDecide';
import { chartTeeth, stepTeethWording } from './planSteps';
import { joinReasons, splitReasons } from './justifyText';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

/**
 * What each planned treatment has become, read from the case: its groups of teeth (the ones the dentist chose; each has its own plan line, step and reason), the stage each
 * step is in, and the reason the dentist gave. The problem rows, the pop-up's block, the Track safety net and the folds' one-line summaries all read this, so they cannot disagree.
 * Pure: reads the case only.
 */

const PLAN_KEY = 'teethPlan';

/** The plan line of a treatment: the row it sits in and its exact words (the reason is filed under `key`, as "Why this plan" reads it). */
export interface PlanLine {
  rowId: string;
  row: string;
  text: string;
  /** `justifyKey(row, text)`: where `c.justify` keeps the reason. */
  key: string;
}

/** One group of a treatment's teeth, as the dentist chose them: "Root canal: 47" and "Root canal: 22" are two groups of the same treatment. */
export interface TreatmentGroup {
  /** `<optionId>@<teeth>`: the id of the group (the key of its step record and of its plan line's memory). */
  key: string;
  /** FDI, in chart order. */
  teeth: string[];
  /** The teeth as a step's name says them. */
  teethText: string;
  /** What the group's step is called: "Crown · zirconia: 22". */
  label: string;
  /** The step of the group (a ticked one too); none when no step holds these teeth. */
  steps: TreatmentStep[];
  /** Null when the dentist made the line his own (deleted or reworded it) or the group has none: a reason has nowhere to go from here. */
  line: PlanLine | null;
  reasons: string[];
}

export interface Treatment {
  /** The option's full id ("crown.zirconia"). */
  item: string;
  root: string;
  /** Its name path in the language asked for ("Crown · zirconia"). */
  name: string;
  /** FDI, in chart order. */
  teeth: string[];
  /** The teeth as a step's name says them ("22", "full mouth"). */
  teethText: string;
  /** What a step made for all its teeth is called: "Crown · zirconia: 22". */
  label: string;
  /** All the steps of the treatment, whatever group they are in. */
  steps: TreatmentStep[];
  /** The groups of teeth the dentist chose: each has its own step, plan line and reason. */
  groups: TreatmentGroup[];
  /** A treatment that should have a step and has none ("Other" never needs one). */
  needsStep: boolean;
}

const caseLangOf = (c: Pick<CaseRecord, 'output'>): Lang => (c.output?.lang === 'ar' ? 'ar' : 'en');

/** Where a plan line sits in the case (its row and exact words), or null when the text is not in the plan. */
function placed(c: Pick<CaseRecord, 'plan'>, text: string | undefined): PlanLine | null {
  const at = text ? locate(c.plan, text) : undefined;
  return at && text ? { rowId: at.row.id, row: at.row.label, text, key: justifyKey(at.row.label, text) } : null;
}

/**
 * The plan line of one group of a treatment: the line the chart remembers for the group, else the option's older joined line, else the words the group would have when the
 * dentist typed exactly those (unless he made that line his own).
 */
function lineOfLineGroup(c: CaseRecord, tree: ToothOptionTree, plan: ToothPlanData, item: string, g: LineGroup, groups: readonly LineGroup[], how: ReturnType<typeof chartTeeth>): PlanLine | null {
  const mine = lineTextOf(plan, item, g, groups);
  return placed(c, mine.text ?? (mine.blocked ? undefined : planChipTextFor(plan, item, g.teeth, how.system, caseLangOf(c), tree, how.dentition)));
}

/** The plan line of the group `key` of a treatment now, or null (see `TreatmentGroup.line`). */
export function lineOfGroup(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, item: string, key: string, system?: ReturnType<typeof chartTeeth>['system']): PlanLine | null {
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  const s = summarizePlan(plan, tree).find((x) => x.item === item);
  if (!s) return null;
  const groups = lineGroups(c, sp, tree, s);
  const g = groups.find((x) => x.key === key);
  return g ? lineOfLineGroup(c, tree, plan, item, g, groups, chartTeeth(c, plan, tree, system ?? storedSystem(c.widgets?.teeth) ?? defaultSystem())) : null;
}

export function planTreatments(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, opts: DecideOptions): Treatment[] {
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  const system = storedSystem(c.widgets?.teeth) ?? opts.system ?? defaultSystem();
  const chart = chartTeeth(c, plan, tree, system);
  const how = { ...chart, lang: opts.lang };
  return summarizePlan(plan, tree).map((s) => {
    const steps = s.item === 'other' ? [] : stepsOfOption(c, sp, tree, s.item, s.teeth, opts);
    const teethText = stepTeethWording(plan, s.item, s.teeth, how);
    const name = pick(s.path, opts.lang);
    const parts = lineGroups(c, sp, tree, s, steps);
    const groups = parts.map((g): TreatmentGroup => {
      const line = lineOfLineGroup(c, tree, plan, s.item, g, parts, chart);
      const words = stepTeethWording(plan, s.item, g.teeth, how);
      return { key: g.key, teeth: g.teeth, teethText: words, label: `${name}: ${words}`, steps: g.step ? [g.step] : [], line, reasons: line ? splitReasons(c.justify[line.key] ?? '') : [] };
    });
    return { item: s.item, root: s.root, name, teeth: s.teeth, teethText, label: `${name}: ${teethText}`, steps, groups, needsStep: s.item !== 'other' && steps.length === 0 };
  });
}

/**
 * The treatments that touch any of these teeth (a problem row's teeth, or the teeth selected in the pop-up), each with only ITS steps for those teeth: the same treatment on
 * another tooth has its own step (teeth planned at different times are separate steps), and that step belongs to the other tooth's row, not to this one.
 */
export const treatmentsOn = (all: readonly Treatment[], teeth: readonly string[]): Treatment[] =>
  all
    .filter((t) => t.teeth.some((f) => teeth.includes(f)))
    .map((t) => {
      const steps = t.steps.filter((s) => s.teeth.length === 0 || s.teeth.some((f) => teeth.includes(f)));
      const groups = t.groups.filter((g) => g.teeth.some((f) => teeth.includes(f)));
      return steps.length === t.steps.length && groups.length === t.groups.length ? t : { ...t, steps, groups, needsStep: t.item !== 'other' && steps.length === 0 };
    });

/** The planned treatments that have no step. */
export const withoutStep = (all: readonly Treatment[]): Treatment[] => all.filter((t) => t.needsStep);

/**
 * Give these treatments (all of them without a step when `items` is not given) the step they should have, with the rules of choosing a treatment: its own step for all its
 * teeth together, in the stage the app finds ("check stage" when it is only a guess). Used by "Add its step" on a problem row and in Track.
 */
export function addMissingSteps(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, opts: DecideOptions, items?: readonly string[]): CaseRecord {
  const missing = withoutStep(planTreatments(c, sp, tree, opts)).filter((t) => !items || items.includes(t.item));
  return ensureSteps(c, sp, tree, missing.map((t) => ({ item: t.item, teeth: t.teeth })), opts);
}

/* ------------------------------ reasons ------------------------------ */

/** The case with the reasons of one plan line replaced (an empty list takes the reason away). A new case; the same one when nothing changes. */
export function withReasons(c: CaseRecord, line: PlanLine, reasons: readonly string[]): CaseRecord {
  const text = joinReasons(reasons);
  if ((c.justify[line.key] ?? '') === text) return c;
  const justify = { ...c.justify };
  if (text) justify[line.key] = text;
  else delete justify[line.key];
  return { ...c, justify };
}

/** A typed reason is one reason: the separator of several reasons cannot be part of it. */
export const cleanReason = (text: string): string => text.replace(/[;؛]+/g, ',').replace(/\s+/g, ' ').trim().slice(0, 80);

/** How many of the plan's lines have a reason, and how many lines there are (the "Why this plan" fold's summary). */
export function reasonCount(c: Pick<CaseRecord, 'plan' | 'justify'>): { written: number; lines: number } {
  let written = 0;
  let lines = 0;
  for (const row of c.plan) {
    if (!row.label.trim()) continue;
    for (const v of row.values) {
      if (!v.trim()) continue;
      lines++;
      if ((c.justify[justifyKey(row.label, v)] ?? '').trim()) written++;
    }
  }
  return { written, lines };
}

export interface ReasonChipsInput {
  /** The dentist's learned vocabulary (the learning store's items): never leaves the device. */
  learned: ReadonlyMap<string, LearnedItem>;
  specialty: string;
  /** The plan row's label and the specialty's preset row it matches (its learned reasons stay under the row's first name). */
  rowLabel: string;
  specialtyPlan: Pick<Specialty, 'plan'>['plan'];
  /** The treatment's name as the line begins ("Crown · zirconia"): reasons the dentist gave for that kind of treatment come first. */
  name: string;
  limit?: number;
}

/**
 * The one-tap reasons offered for a treatment: the dentist's own earlier reasons for that kind of treatment (the most used, then the latest), then the specialty's
 * preset reasons for the row it sits in, then his reasons for other treatments of the same row. Each once; at most `limit` (3). Vocabulary only: no case, no patient.
 */
export function reasonChips({ learned, specialty, rowLabel, specialtyPlan, name, limit = 3 }: ReasonChipsInput): string[] {
  const match = matchPlanRow(specialtyPlan, rowLabel);
  const rowKey = (match?.key ?? rowLabel).trim().toLowerCase();
  const prefix = `${specialty}|why.${rowKey}.`;
  const kind = name.trim().toLowerCase().split(/\s*·\s*/)[0] ?? '';
  const mine: Array<{ value: string; count: number; last: number; same: boolean }> = [];
  for (const it of learned.values()) {
    if (!it.field.startsWith(prefix) || it.hidden || it.count <= 0) continue;
    mine.push({ value: it.value, count: it.count, last: it.lastUsed, same: !!kind && it.field.slice(prefix.length).startsWith(kind) });
  }
  const byUse = (a: (typeof mine)[number], b: (typeof mine)[number]) => b.count - a.count || b.last - a.last;
  const ordered = [...mine.filter((x) => x.same).sort(byUse).map((x) => x.value), ...(match?.why ?? []), ...mine.filter((x) => !x.same).sort(byUse).map((x) => x.value)];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of ordered) {
    const k = chipKey(r);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out.slice(0, limit);
}
