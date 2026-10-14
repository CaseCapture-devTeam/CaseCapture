/**
 * Plan chips for the planned-treatment chart: "Extraction: 18, 28", "Crown: 16", "Implant: 47", one chip per planned item, offered
 * in the same "Suggested for this case" strip as every other tool. Tapping a chip adds it to the specialty's matching plan row.
 *
 * Keeping the chips in step with the chart: the chart remembers, per item, the exact text it last put into the plan (`_applied`).
 * When the teeth of that item change, THAT chip is replaced (and its rationale in `case.justify` moves with it, because the
 * rationale is keyed by the value's text) in the same editor update as the chart change, so one Undo takes everything back. A chip
 * the dentist edited by hand (its text no longer equals what the chart put there) is never touched, and a suggestion the dentist
 * dismissed is not offered again until the teeth of that item change (the suggestion's id contains the teeth).
 */
import { TOOTH_OPTION_ID_RE, rootOf, type ToothOptionLabels, type ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord, PlanRow } from '@/domain/types';
import { justifyKey } from '@/domain/types';
import { getSpecialty, useEditor } from '@/app/stores';
import { ensureSteps, gainedTeeth } from '@/features/cases/planDecide';
import { getWayTaught } from '@/features/cases/cycle/wayTaught';
import { offeredWay } from '@/features/cases/stepWay';
import { syncPlanSteps, writePlanStepCase } from '@/features/cases/planSteps';
import type { Specialty } from '@/features/specialties/catalog';
import { eqi, uid } from '@/lib/text';
import { pick, suggestionId, type Lang, type Suggested } from '../schema';
import { placementOf, removeFromDraft, type Placement } from '../suggest';
import { BUILTIN_TREE } from './builtinTree';
import type { Dentition, NumberingSystem } from './numbering';
import { planChartContext } from './planContext';
import { groupTextOf } from './toothGroups';
import { namesOf } from './optionIds';
import { syncLinesOnDraft } from './planLines';
import { treeFor } from './options.store';
import { parseToothPlan, planStepOptionOf, planTeethText, summarizePlan, type PlanItemId, type ToothPlanData } from './planModel';

const STORE_KEY = 'teethPlan';

/**
 * The standard specialty's plan row each item belongs in, by the row's standard name (a template may rename or move the row: the
 * chip still finds it, see `placementOf`). An item with no row here goes into a new row named after the item.
 */
export const PLAN_ROW_HINTS: Readonly<Record<string, Partial<Record<PlanItemId, string>>>> = {
  ortho: { extraction: 'Extractions', restoration: 'Additional dental TTT', crown: 'Additional dental TTT', rct: 'Additional dental TTT', implant: 'Additional dental TTT', observe: 'Additional dental TTT', orthoMove: 'Special procedure', exposure: 'Special procedure', splint: 'Retention' },
  aligner: { recontour: 'Auxiliaries' },
  endo: { rct: 'Technique', retreatment: 'Technique', crown: 'Final restoration', onlay: 'Final restoration', restoration: 'Final restoration', postCore: 'Final restoration', veneer: 'Final restoration', rootResection: 'Technique' },
  perio: { scaling: 'Non-surgical therapy', perioSurgery: 'Surgical therapy', splint: 'Non-surgical therapy', occlusalAdjust: 'Non-surgical therapy', rootResection: 'Surgical therapy' },
  prostho: { crown: 'Prosthesis type', onlay: 'Prosthesis type', veneer: 'Prosthesis type', bridgePontic: 'Prosthesis type', bridgeAbutment: 'Abutments', denture: 'Prosthesis type' },
  fullrehab: { crown: 'Prosthesis type', onlay: 'Prosthesis type', veneer: 'Prosthesis type', bridgePontic: 'Prosthesis type', bridgeAbutment: 'Prosthesis type', implant: 'Prosthesis type', denture: 'Prosthesis type', occlusalAdjust: 'Occlusal scheme' },
  implant: { implant: 'Implant system', crown: 'Prosthesis', bridgePontic: 'Prosthesis', bridgeAbutment: 'Prosthesis', denture: 'Prosthesis' },
  surgery: { extraction: 'Procedure', implant: 'Procedure', lesionSurgery: 'Procedure', exposure: 'Procedure', replant: 'Procedure' },
  pedo: { sealant: 'Preventive', restoration: 'Restorative', ssc: 'Restorative', crown: 'Restorative', pulpotomy: 'Pulp therapy', spaceMaintainer: 'Space management', fluoride: 'Preventive' },
  cosmetic: { veneer: 'Treatment', whitening: 'Treatment', crown: 'Treatment', onlay: 'Treatment', restoration: 'Treatment', recontour: 'Treatment' },
  resto: { restoration: 'Restoration type', onlay: 'Restoration type', crown: 'Restoration type', postCore: 'Restoration type' },
  general: { restoration: 'Treatment', crown: 'Treatment', rct: 'Treatment', extraction: 'Treatment', scaling: 'Treatment', implant: 'Treatment', onlay: 'Treatment', veneer: 'Treatment', fluoride: 'Treatment' },
  tmd: { splint: 'Splint therapy', occlusalAdjust: 'Adjuncts' },
};

const caseLang = (c: Pick<CaseRecord, 'output'>): Lang => (c.output?.lang === 'ar' ? 'ar' : 'en');

/**
 * The chip of one option: "Extraction · surgical: 18, 28", the teeth numbered the way the chart shows them. `item` is the full option id. With the chart's `dentition`, teeth
 * that are exactly the full mouth, an arch or a quarter read as its words in the language of the chip: "Crown: full mouth" (see `toothGroups.ts`). Without it, always the numbers.
 */
export function planChipText(plan: ToothPlanData, item: string, system: NumberingSystem, lang: Lang, tree: ToothOptionTree = BUILTIN_TREE, dentition?: Dentition): string | undefined {
  return planChipTextFor(plan, item, undefined, system, lang, tree, dentition);
}

/**
 * The chip of ONE GROUP of an option's teeth ("Root canal: 47" and "Root canal: 22" for the same option planned on two groups): the same words as `planChipText`, for the
 * given teeth only (those of them the option is planned on; undefined when none is). `teeth` left out: all the option's teeth.
 */
export function planChipTextFor(plan: ToothPlanData, item: string, teeth: readonly string[] | undefined, system: NumberingSystem, lang: Lang, tree: ToothOptionTree = BUILTIN_TREE, dentition?: Dentition): string | undefined {
  const s = summarizePlan(plan, tree).find((x) => x.item === item);
  if (!s) return undefined;
  const own = teeth ? s.teeth.filter((f) => teeth.includes(f)) : s.teeth;
  if (!own.length) return undefined;
  // "Other" keeps the notes written on its teeth, so it is always numbers
  const group = dentition && item !== 'other' ? groupTextOf(own, dentition, lang, true) : null;
  return `${pick(s.short, lang)}: ${group ?? planTeethText(plan, { item: s.item, teeth: own }, system)}`;
}

/** The suggestion (what places a chip in its plan row) for ONE GROUP of an option's teeth, in the specialty `specialtyId`. Undefined when the option is not planned on any of them. */
export function groupSuggestion(plan: ToothPlanData, item: string, teeth: readonly string[], system: NumberingSystem, lang: Lang, specialtyId: string | undefined, tree: ToothOptionTree = BUILTIN_TREE, dentition?: Dentition): Suggested | undefined {
  const text = planChipTextFor(plan, item, teeth, system, lang, tree, dentition);
  if (!text) return undefined;
  const hint = specialtyId ? PLAN_ROW_HINTS[specialtyId]?.[rootOf(item) as PlanItemId] : undefined;
  const base = { target: 'plan' as const, text, ...(hint ? { hint } : {}) };
  return { id: suggestionId(base), target: 'plan', hint: hint ? [hint] : [], text, flag: false, from: [item] };
}

/** One plan chip per planned option, in tree order, each pointing at the plan row of its ROOT item in the specialty. */
export function planSuggestions(plan: ToothPlanData, system: NumberingSystem, lang: Lang, specialtyId?: string, tree: ToothOptionTree = BUILTIN_TREE, dentition?: Dentition): Suggested[] {
  return summarizePlan(plan, tree).map((s) => {
    const text = planChipText(plan, s.item, system, lang, tree, dentition)!;
    const hint = specialtyId ? PLAN_ROW_HINTS[specialtyId]?.[s.root as PlanItemId] : undefined;
    const base = { target: 'plan' as const, text, ...(hint ? { hint } : {}) };
    return { id: suggestionId(base), target: 'plan', hint: hint ? [hint] : [], text, flag: false, from: [s.item] };
  });
}

/**
 * The ids a dismissed chip had before its teeth were worded as a group (the id holds the text), mapped to the id it has now, for the items that are a group. A chip the
 * dentist dismissed when it read "Crown: 18, 17, …" stays dismissed when it reads "Crown: full mouth".
 */
export function legacyIds(plan: ToothPlanData, system: NumberingSystem, lang: Lang, specialtyId: string | undefined, tree: ToothOptionTree | undefined, dentition: Dentition): Map<string, string> {
  const now = planSuggestions(plan, system, lang, specialtyId, tree, dentition);
  const was = planSuggestions(plan, system, lang, specialtyId, tree);
  const out = new Map<string, string>();
  now.forEach((n, i) => {
    if (n.id !== was[i]!.id) out.set(was[i]!.id, n.id);
  });
  return out;
}

/** The name of the new plan row an option's chip goes into when the specialty has no matching row: its ROOT item's short name ("Extraction"). */
export const newRowName = (item: string, lang: Lang, tree: ToothOptionTree = BUILTIN_TREE, labels?: ToothOptionLabels): string => pick(namesOf(tree.plan, labels, rootOf(item)).short, lang);

const itemOf = (s: Suggested): string | undefined => s.from.find((f) => TOOTH_OPTION_ID_RE.test(f));

/** Where a chip goes: the matching row of the case, else a row already named after the item, else a new row. */
export function placePlanChip(c: CaseRecord, sp: Specialty, s: Suggested): Placement | null {
  const found = placementOf(c, sp, s);
  if (found) return found;
  const item = itemOf(s);
  if (!item) return null;
  const tree = treeFor(c);
  const label = newRowName(item, caseLang(c), tree, parseToothPlan(c.widgets?.[STORE_KEY], tree).labels);
  const index = c.plan.findIndex((r) => eqi(r.label, label));
  return { kind: 'plan', field: '', presets: [], index, slot: '', where: label, present: index >= 0 && c.plan[index].values.some((v) => eqi(v, s.text)), newRow: index < 0 };
}

export interface PlanSyncContext {
  lang: Lang;
  system: NumberingSystem;
  /**
   * The connected flow, for the case editor's own chart (never a host): what the chart's treatments mean is written FOR the dentist in the same update, as plan lines and
   * steps, and a line he deleted or reworded is remembered (`_lineOff`) so it is not written again. `lang` here is the language of the step texts (the app's), and
   * `untitled` words a stage that has no name.
   */
  auto?: { lang: Lang; untitled?: (n: number) => string };
  /** The dentition the chart draws (groups of teeth are worded by it); when missing it is worked out from the case, as the chart does. */
  dentition?: Dentition;
  /** The option tree the chart reads (default: the built-in tree). */
  tree?: ToothOptionTree;
}

/** The dentition chips are worded by: the chart's own when the caller has it, else what the case's charts say (the same rule the chart uses). */
export function chipDentition(d: Pick<CaseRecord, 'widgets' | 'specialty'>, plan: ToothPlanData, ctx: Pick<PlanSyncContext, 'dentition' | 'system' | 'tree'>): Dentition {
  return ctx.dentition ?? planChartContext(d.widgets, plan, ctx.system, d.specialty === 'pedo' ? 'mixed' : 'permanent', ctx.tree).dentition;
}

/** Where a chip's exact text sits in the plan (the first row that holds it). */
export function locate(plan: readonly PlanRow[], text: string): { row: PlanRow; at: number } | undefined {
  for (const row of plan) {
    const at = row.values.indexOf(text);
    if (at >= 0) return { row, at };
  }
  return undefined;
}

/** Move the rationale of a value to its new text (rationale is keyed by the value's text). Nothing typed is ever overwritten. */
export function moveRationale(d: Pick<CaseRecord, 'justify'>, label: string, from: string, to: string) {
  const a = justifyKey(label, from);
  const b = justifyKey(label, to);
  if (a === b || d.justify[a] === undefined) return;
  if (!(d.justify[b] || '').trim()) d.justify[b] = d.justify[a];
  delete d.justify[a];
}

/**
 * Bring the chips this chart put into the plan in step with the chart, on the case being edited (`d` is the editor's draft).
 * A chip is replaced when its item's teeth changed, removed when the item has no teeth left, and left alone (forgotten) when the
 * dentist edited or deleted it. Returns the chart with its `_applied` record updated.
 */
export function syncAppliedChips(d: CaseRecord, next: ToothPlanData, ctx: PlanSyncContext): ToothPlanData {
  const applied = { ...(next._applied ?? {}) };
  const off = new Set(next._lineOff ?? []);
  const dentition = chipDentition(d, next, ctx);
  for (const [item, old] of Object.entries(applied)) {
    if (item.includes('@')) continue; // the line of one group of teeth: it follows its group (see planLines.ts)
    const text = planChipText(next, item, ctx.system, ctx.lang, ctx.tree, dentition);
    const at = locate(d.plan, old);
    if (!at) {
      delete applied[item]; // the dentist edited or removed it: hands off
      if (ctx.auto && text) off.add(item); // ...and with the connected flow it is not written again while the treatment stays planned
      continue;
    }
    if (text === old) continue;
    const { row } = at;
    if (!text) {
      row.values = row.values.filter((_, i) => i !== at.at); // nothing planned any more; the rationale stays in the case
      delete applied[item];
      continue;
    }
    if (row.values.some((v, i) => i !== at.at && v === text)) row.values = row.values.filter((_, i) => i !== at.at);
    else row.values = row.values.map((v, i) => (i === at.at ? text : v));
    moveRationale(d, row.label, old, text);
    applied[item] = text;
  }
  const { _applied: _drop, _lineOff: _off, ...rest } = next;
  // the memory of a line he made his own is kept only while its treatment is planned: planned again later, it is written again
  const planned = ctx.auto ? new Set(summarizePlan(next, ctx.tree).map((s) => s.item)) : null;
  const lineOff = ctx.auto ? [...off].filter((i) => planned!.has(planStepOptionOf(i))) : [...off];
  return { ...rest, ...(Object.keys(applied).length ? { _applied: applied } : {}), ...(lineOff.length ? { _lineOff: lineOff } : {}) };
}

/** The plan row a chip goes into on the draft: the matching row of the case, else a row named after the item (made when there is none). */
export function rowFor(d: CaseRecord, sp: Specialty, s: Suggested, item: string, ctx: Pick<PlanSyncContext, 'lang' | 'tree'>, data: ToothPlanData): PlanRow {
  const p = placementOf(d, sp, s);
  const found = p ? d.plan[p.index] : undefined;
  if (found) return found;
  const label = newRowName(item, ctx.lang, ctx.tree, data.labels);
  let row = d.plan.find((r) => eqi(r.label, label));
  if (!row) {
    row = { id: uid(6), label, values: [] };
    d.plan.push(row);
  }
  return row;
}

/** Drop dismissed suggestions that are no longer on offer (their teeth changed): a change of the teeth makes a chip new again. */
export const pruneDismissed = (plan: ToothPlanData, current: readonly Suggested[], renamed: ReadonlyMap<string, string> = new Map()): ToothPlanData => {
  const keep = (plan._dismissed ?? []).map((id) => renamed.get(id) ?? id).filter((id, i, all) => current.some((s) => s.id === id) && all.indexOf(id) === i);
  const { _dismissed: _drop, ...rest } = plan;
  return keep.length ? { ...rest, _dismissed: keep } : rest;
};

/**
 * Write a changed chart into the case together with its plan chips, in ONE editor update (one Undo step). With the connected flow (`ctx.auto`) every treatment that gained
 * teeth has its step at once, the steps follow the teeth, and the plan lines follow the steps' groups (planLines.ts); otherwise the chips this chart added follow the teeth
 * of their option, and nothing is written by itself.
 */
export function commitPlanChart(next: ToothPlanData, ctx: PlanSyncContext & { specialtyId: string }, coalesce?: string) {
  useEditor.getState().update((d) => commitPlanOnDraft(d, next, ctx), coalesce ? `widget.${STORE_KEY}.${coalesce}` : undefined);
}

/** What `commitPlanOnDraft` reads from the dentist's device: the editor passes nothing (the dentist's own specialty and what they taught); the sample builder passes the standard ones. */
export interface CommitEnv {
  specialtyOf?: (id: string) => Specialty;
  taughtWay?: Readonly<Record<string, 'all' | 'each'>>;
}

/** The body of `commitPlanChart`, on a draft: the chart, its steps, its plan lines (a change to a draft that is inside an editor update, or a case being built). */
export function commitPlanOnDraft(d: CaseRecord, next: ToothPlanData, ctx: PlanSyncContext & { specialtyId: string }, env: CommitEnv = {}): void {
  const specialtyOf = env.specialtyOf ?? getSpecialty;
  const before = parseToothPlan(d.widgets?.[STORE_KEY], ctx.tree);
  const sp = specialtyOf(d.specialty);
  const tree = ctx.tree ?? BUILTIN_TREE;
  // the connected flow keeps the memory of its lines by group (planLines.ts), after the steps are final; the chips of the strip follow their option, here
  const kept = ctx.auto ? next : syncAppliedChips(d, next, ctx);
  const dentition = chipDentition(d, kept, ctx);
  const pruned = pruneDismissed(kept, planSuggestions(kept, ctx.system, ctx.lang, ctx.specialtyId, ctx.tree, dentition), legacyIds(kept, ctx.system, ctx.lang, ctx.specialtyId, ctx.tree, dentition));
  d.widgets = { ...(d.widgets ?? {}), [STORE_KEY]: pruned };
  writePlanStepCase(d, syncPlanSteps(d, sp, ctx.tree, { system: ctx.system })); // steps added from the plan follow the teeth
  if (!ctx.auto) return;
  // the connected flow: every treatment that gained teeth has its step at once (one Undo takes the treatment, its line and its step back together)
  const gained = gainedTeeth(before, parseToothPlan(d.widgets?.[STORE_KEY], tree), tree);
  const taught = env.taughtWay ?? getWayTaught();
  writePlanStepCase(
    d,
    ensureSteps(d, sp, tree, gained, { lang: ctx.auto.lang, system: ctx.system, specialtyOf, way: (item) => offeredWay(item, taught), ...(ctx.auto.untitled ? { untitled: ctx.auto.untitled } : {}) }),
  );
  syncLinesOnDraft(d, sp, before, ctx);
}

/** The strip's "add this chip": into the matching row (or a new one), remembered in `_applied`, in ONE editor update. */
export function applyPlanChip(s: Suggested, sp: Specialty, ctx: PlanSyncContext): boolean {
  const item = itemOf(s);
  if (!item) return false;
  let added = false;
  useEditor.getState().update((d) => {
    const data = parseToothPlan(d.widgets?.[STORE_KEY], ctx.tree);
    const synced = syncAppliedChips(d, data, ctx);
    const old = synced._applied?.[item];
    const at = old ? locate(d.plan, old) : undefined;
    const p = placementOf(d, sp, s);
    let row: PlanRow | undefined = p ? d.plan[p.index] : undefined;
    if (!row) {
      const label = newRowName(item, ctx.lang, ctx.tree, synced.labels);
      row = d.plan.find((r) => eqi(r.label, label));
      if (!row) {
        row = { id: uid(6), label, values: [] };
        d.plan.push(row);
      }
    }
    if (row.values.some((v) => eqi(v, s.text))) return;
    if (at && old !== s.text) {
      // an older chip of this item that the chart put in: replaced, with its rationale
      at.row.values = at.row.values.map((v, i) => (i === at.at ? s.text : v));
      moveRationale(d, at.row.label, old!, s.text);
    } else row.values = [...row.values, s.text];
    // a line he asks for himself is the app's to keep in step again
    const { _lineOff: off, ...kept } = synced;
    const lineOff = (off ?? []).filter((i) => i !== item);
    d.widgets = { ...(d.widgets ?? {}), [STORE_KEY]: { ...kept, _applied: { ...(synced._applied ?? {}), [item]: s.text }, ...(lineOff.length ? { _lineOff: lineOff } : {}) } };
    added = true;
  });
  return added;
}

/**
 * The strip's "take this chip out": out of the row it sits in and forgotten in `_applied` (so a later chart change does not look for it),
 * in ONE editor update. The chip stays on offer, un-added: a chip only ever goes into the plan by a tap, so a second tap simply undoes the
 * first. Returns false when it was not there.
 */
export function removePlanChip(p: Placement, s: Suggested): boolean {
  const item = itemOf(s);
  let removed = false;
  useEditor.getState().update((d) => {
    removed = removeFromDraft(d, p, s);
    if (!removed) return;
    const data = parseToothPlan(d.widgets?.[STORE_KEY], treeFor(d));
    if (!item || data._applied?.[item] === undefined) return;
    const applied = { ...data._applied };
    delete applied[item];
    const { _applied: _drop, ...rest } = data;
    d.widgets = { ...(d.widgets ?? {}), [STORE_KEY]: { ...rest, ...(Object.keys(applied).length ? { _applied: applied } : {}) } };
  });
  return removed;
}
