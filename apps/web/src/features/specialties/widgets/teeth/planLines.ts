/**
 * Plan lines that follow the GROUPS the dentist chose (the connected flow). A treatment planned on teeth chosen separately has separate lines ("Root canal: 47" and
 * "Root canal: 22"), each with its own reason; teeth chosen together are one line. A group is the one the steps already make: the step records of the chart
 * (`<optionId>@<teeth>`, see `planStepKey`), a step of the journey that names the option, and the teeth no step covers together. The chart remembers the line it wrote for a
 * group under the group's key in `_applied` (and the line he made his own in `_lineOff`); older data has ONE joined line per option under the option id.
 *
 * Old cases are not rewritten by opening them: a joined line stays until the dentist next changes THAT treatment, and then only that treatment's lines are rewritten (the
 * joined line is replaced by one line per group, its reason going to each). A line he deleted or reworded is left alone. Everything here works on the editor's draft, inside
 * the same update that changed the chart or the steps, so one Undo takes it all back.
 */
import type { ToothOptionTree } from '@casecapture/shared';
import { justifyKey, type CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { joinReasons, splitReasons } from '@/features/cases/justifyText';
import { stepsOfOption, type TreatmentStep } from '@/features/cases/planDecide';
import { sameChip } from '@/lib/chipAlias';
import { eqi, uid } from '@/lib/text';
import { BUILTIN_TREE } from './builtinTree';
import { compareFdi, type Dentition, type NumberingSystem } from './numbering';
import { parseToothPlan, planStepKey, planStepKeyTeeth, planStepOptionOf, planTeethText, summarizePlan, type PlanItemId, type PlanSummary, type ToothPlanData } from './planModel';
import { pick, suggestionId, type Lang, type Suggested } from '../schema';
import { placementOf, removeFromDraft, type Placement } from '../suggest';
import { planChartContext } from './planContext';
import { groupTextOf } from './toothGroups';
import { namesOf } from './optionIds';
import { treeFor } from './options.store';

const STORE_KEY = 'teethPlan';

/** One group of an option's teeth: what one plan line (and, when the plan made it, one step) is about. */
export interface LineGroup {
  /** `<optionId>@<teeth>`: where the chart keeps its line (and, for a step the plan made, its record). */
  key: string;
  /** The option's teeth in this group (FDI, chart order). */
  teeth: string[];
  /** A step that is still to do holds these teeth. */
  open: boolean;
  /** No step holds these teeth (a treatment planned before steps were made by themselves, or a step he took out). */
  stepless: boolean;
  /** The step of the journey this group is (none for the teeth no step holds). */
  step?: TreatmentStep;
}

const overlaps = (a: readonly string[], b: readonly string[]): boolean => a.some((t) => b.includes(t));
const sameTeeth = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((t, i) => t === b[i]);

/**
 * The groups of one planned option: one per step that holds its teeth (a tooth belongs to one group; a step still to do is taken before a finished one), and one for the
 * teeth no step holds. In chart order of their first tooth. `steps` can be given when the caller has them already.
 */
export function lineGroups(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, s: Pick<PlanSummary, 'item' | 'teeth'>, steps?: readonly TreatmentStep[]): LineGroup[] {
  const list = steps ?? stepsOfOption(c, sp, tree, s.item, s.teeth);
  const taken = new Set<string>();
  const out: LineGroup[] = [];
  const ordered = [...list.filter((x) => !x.closed), ...list.filter((x) => x.closed)];
  for (const step of ordered) {
    const teeth = (step.made ?? step.teeth).filter((t) => s.teeth.includes(t) && !taken.has(t));
    if (!teeth.length) continue;
    teeth.forEach((t) => taken.add(t));
    // a record filed under the option alone (the oldest data) is no group key: the group is named by its teeth
    const key = step.key && step.key.includes('@') ? step.key : planStepKey(s.item, teeth);
    out.push({ key, teeth, open: !step.closed, stepless: false, step });
  }
  const rest = s.teeth.filter((t) => !taken.has(t));
  if (rest.length) out.push({ key: planStepKey(s.item, rest), teeth: rest, open: false, stepless: true });
  return out.sort((a, b) => compareFdi(a.teeth[0]!, b.teeth[0]!));
}

/**
 * Which group each remembered line belongs to: the group with exactly that key, else the free group that shares most teeth with the key (a group whose teeth changed since
 * the line was written). A remembered line no group can have is an orphan (its teeth are in another line now, or no longer planned).
 */
export function matchMemory(memory: readonly string[], groups: readonly LineGroup[]): { matched: Map<string, LineGroup>; orphans: string[] } {
  const matched = new Map<string, LineGroup>();
  const used = new Set<string>();
  for (const k of memory) {
    const g = groups.find((x) => x.key === k);
    if (g) {
      matched.set(k, g);
      used.add(g.key);
    }
  }
  const orphans: string[] = [];
  for (const k of memory) {
    if (matched.has(k)) continue;
    const mine = planStepKeyTeeth(k);
    let best: LineGroup | undefined;
    let most = 0;
    for (const g of groups) {
      if (used.has(g.key)) continue;
      const n = g.teeth.filter((t) => mine.includes(t)).length;
      if (n > most) [best, most] = [g, n];
    }
    if (best) {
      matched.set(k, best);
      used.add(best.key);
    } else orphans.push(k);
  }
  return { matched, orphans };
}

/** The remembered keys (`_applied` or `_lineOff`) that belong to this option. */
export const keysOfOption = (keys: Iterable<string>, item: string): string[] => [...keys].filter((k) => planStepOptionOf(k) === item);

/** Some reasons added to a plan line's (each reason once). */
function addReasons(d: Pick<CaseRecord, 'justify'>, label: string, text: string, more: string): void {
  const key = justifyKey(label, text);
  const have = splitReasons(d.justify[key] ?? '');
  const all = [...have];
  for (const r of splitReasons(more)) if (!all.some((x) => sameChip(x, r))) all.push(r);
  const joined = joinReasons(all);
  if (joined) d.justify[key] = joined;
}

/** The reasons of the line `from` (in the row `fromLabel`) go to the line `to` (in `toLabel`, the same row when not said): both kept, each once, and the old key goes. Nothing happens for the same line. */
function moveReasons(d: Pick<CaseRecord, 'justify'>, fromLabel: string, from: string, to: string, toLabel: string = fromLabel): void {
  const a = justifyKey(fromLabel, from);
  if (a === justifyKey(toLabel, to)) return;
  const text = d.justify[a];
  if (text === undefined) return;
  delete d.justify[a];
  addReasons(d, toLabel, to, text);
}

export interface LineTouch {
  /** Treatments whose lines are re-made even though their teeth did not change in the chart (the dentist split or joined their steps). */
  items?: readonly string[];
  /** Groups (`<optionId>@<teeth>`) whose line is written now even though their teeth were planned before (a step the dentist made by splitting or joining). */
  keys?: readonly string[];
  /** Write no new line at all (a colleague's approved chart batch: the lines that are there follow the groups, nothing else is written). */
  noNew?: boolean;
}

/** The label of the plan row this line is in, if it is one of the plan's. */
const rowLabelOf = (d: Pick<CaseRecord, 'plan'>, text: string): string | undefined => locate(d.plan, text)?.row.label;

/**
 * Bring the plan lines of the connected flow in step with the chart AND its steps, on the draft `d` whose chart (with its step records) is final. `before` is the chart
 * as it was before the change that is being made (none: nothing counts as gained). For every treatment:
 *   - a remembered line follows the group it belongs to: the words are made again from the group's teeth (in place, with its reasons), removed when nothing is planned for
 *     them, left alone and forgotten (\`_lineOff\`) when he deleted or reworded it;
 *   - a joined line of the older kind is replaced by one line per group when that treatment changed (or is in \`touch.items\`), its reason going to each; otherwise it stays;
 *   - a group with a step still to do (or no step) that gained teeth in this change (or is in \`touch.keys\`) and has no line gets one, unless he made that line his own;
 *   - a line whose group joined another (the reasons go with it to the line that has its teeth now).
 * Nothing he typed is ever doubled or overwritten. Returns nothing: the draft's plan rows, reasons and chart memory are changed.
 */
export function syncLinesOnDraft(d: CaseRecord, sp: Specialty, before: ToothPlanData | null, ctx: PlanSyncContext, touch: LineTouch = {}): void {
  const tree = ctx.tree ?? BUILTIN_TREE;
  const plan = parseToothPlan(d.widgets?.[STORE_KEY], tree);
  const auto = !!ctx.auto;
  const planned = new Map(summarizePlan(plan, tree).map((s) => [s.item, s]));
  const was = new Map(before ? summarizePlan(before, tree).map((s) => [s.item, s.teeth]) : []);
  const changed = new Set<string>(touch.items ?? []);
  const gained = new Map<string, string[]>();
  if (before) {
    for (const [item, s] of planned) {
      const w = was.get(item) ?? [];
      if (sameTeeth(w, s.teeth)) continue;
      changed.add(item);
      gained.set(item, s.teeth.filter((t) => !w.includes(t)));
    }
    for (const item of was.keys()) if (!planned.has(item)) changed.add(item);
  }
  const forced = new Set(touch.keys ?? []);
  const applied: Record<string, string> = { ...(plan._applied ?? {}) };
  const off = new Set(plan._lineOff ?? []);
  const dentition: Dentition = chipDentition(d, plan, ctx);
  const system: NumberingSystem = ctx.system;
  const textFor = (item: string, teeth: readonly string[]) => planChipTextFor(plan, item, teeth, system, ctx.lang, tree, dentition);

  const items = new Set<string>([...planned.keys(), ...Object.keys(applied).map(planStepOptionOf), ...off].map(planStepOptionOf));
  for (const item of items) {
    const s = planned.get(item);
    const groups = s ? lineGroups(d, sp, tree, s) : [];
    const memory = keysOfOption(Object.keys(applied), item);
    const grouped = memory.filter((k) => k.includes('@'));
    const legacy = memory.includes(item) ? item : undefined;
    /** The text of each group's line in the plan now. */
    const lineOf = new Map<string, string>();
    /** Groups whose line he made his own (or that already have a line of his words): no line is written for them. */
    const blocked = new Set<string>();

    // 1. the lines remembered for a group follow it
    const { matched, orphans } = matchMemory(grouped, groups);
    for (const [mk, g] of matched) {
      const old = applied[mk]!;
      const at = locate(d.plan, old);
      delete applied[mk];
      if (!at) {
        // deleted or reworded by hand: his
        if (auto) off.add(g.key);
        blocked.add(g.key);
        continue;
      }
      const text = textFor(item, g.teeth)!;
      let out = old;
      if (text !== old) {
        if (at.row.values.some((v, i) => i !== at.at && v === text)) {
          at.row.values = at.row.values.filter((_, i) => i !== at.at);
          moveReasons(d, at.row.label, old, text);
        } else {
          at.row.values = at.row.values.map((v, i) => (i === at.at ? text : v));
          moveReasons(d, at.row.label, old, text);
        }
        out = text;
      }
      applied[g.key] = out;
      lineOf.set(g.key, out);
    }
    // a remembered line that no group has any more: its teeth are in another group (the reasons go there) or no longer planned
    for (const mk of orphans) {
      const old = applied[mk]!;
      delete applied[mk];
      const at = locate(d.plan, old);
      if (!at) continue;
      const mine = planStepKeyTeeth(mk);
      const into = groups.find((g) => lineOf.has(g.key) && overlaps(g.teeth, mine));
      at.row.values = at.row.values.filter((_, i) => i !== at.at);
      const to = into ? lineOf.get(into.key) : undefined;
      const toLabel = to ? rowLabelOf(d, to) : undefined;
      if (to && toLabel) moveReasons(d, at.row.label, old, to, toLabel);
    }

    // 2. the joined line of the older kind
    if (legacy) {
      const old = applied[legacy]!;
      const at = locate(d.plan, old);
      if (!at) {
        delete applied[legacy];
        if (auto && s) off.add(legacy);
      } else if (!s) {
        at.row.values = at.row.values.filter((_, i) => i !== at.at); // nothing planned any more; the rationale stays in the case
        delete applied[legacy];
      } else if (!changed.has(item)) {
        // nothing changed for this treatment: the line keeps its words (and only follows a change of numbering)
        const text = planChipTextFor(plan, item, undefined, system, ctx.lang, tree, dentition)!;
        if (text !== old) {
          if (at.row.values.some((v, i) => i !== at.at && v === text)) at.row.values = at.row.values.filter((_, i) => i !== at.at);
          else at.row.values = at.row.values.map((v, i) => (i === at.at ? text : v));
          moveReasons(d, at.row.label, old, text);
          applied[legacy] = text;
        }
      } else {
        // this treatment changed: one line per group instead of the joined one, the reason going to each
        const free = groups.filter((g) => !lineOf.has(g.key) && !blocked.has(g.key));
        const made: Array<{ g: LineGroup; text: string }> = [];
        for (const g of free) {
          const text = textFor(item, g.teeth)!;
          if (d.plan.some((r) => r.values.some((v) => eqi(v, text))) && !(at.row.values[at.at] === text)) continue; // he typed it: never doubled
          made.push({ g, text });
        }
        const reason = d.justify[justifyKey(at.row.label, old)] ?? '';
        const here = at.row.values;
        const index = at.at;
        const texts = made.map((m) => m.text);
        at.row.values = [...here.slice(0, index), ...texts, ...here.slice(index + 1).filter((v) => !texts.includes(v))];
        for (const m of made) {
          applied[m.g.key] = m.text;
          lineOf.set(m.g.key, m.text);
          // the reason belongs to the teeth the joined line was about, not to a tooth that is new in this change
          if (reason && (!was.has(item) || overlaps(m.g.teeth, was.get(item)!))) addReasons(d, at.row.label, m.text, reason);
        }
        if (!texts.includes(old)) delete d.justify[justifyKey(at.row.label, old)];
        delete applied[legacy];
        // the groups that already had a line of their own: the old reason is theirs too, when they have none
        if (reason && !made.length) {
          const to = groups.map((g) => lineOf.get(g.key)).find(Boolean);
          const toLabel = to ? rowLabelOf(d, to) : undefined;
          if (to && toLabel) addReasons(d, toLabel, to, reason);
        }
      }
    }

    // 3. the lines of groups that gained teeth, or that the dentist just made
    if (auto && s && !touch.noNew) {
      const got = gained.get(item) ?? [];
      const offKeys = keysOfOption(off, item);
      for (const g of groups) {
        if (g.open === false && !g.stepless) continue; // a finished step: history, its line is what it was
        if (lineOf.has(g.key) || blocked.has(g.key)) continue;
        if (!forced.has(g.key) && !overlaps(g.teeth, got)) continue;
        if (off.has(item) || off.has(g.key) || offKeys.some((k) => k.includes('@') && overlaps(planStepKeyTeeth(k), g.teeth))) continue;
        const sug = groupSuggestion(plan, item, g.teeth, system, ctx.lang, d.specialty, tree, dentition);
        if (!sug) continue;
        const row = rowFor(d, sp, sug, item, ctx, plan);
        if (row.values.some((v) => eqi(v, sug.text))) continue; // typed by the dentist already: never doubled
        row.values = [...row.values, sug.text];
        applied[g.key] = sug.text;
        lineOf.set(g.key, sug.text);
      }
    }
  }

  // what he made his own is remembered only while its treatment (and those teeth) are planned: planned again later, it is written again
  const kept = auto
    ? [...off].filter((k) => {
        const s = planned.get(planStepOptionOf(k));
        if (!s) return false;
        const mine = planStepKeyTeeth(k);
        return !mine.length || overlaps(mine, s.teeth);
      })
    : [...off];
  const { _applied: _a, _lineOff: _o, ...rest } = plan;
  const next: ToothPlanData = { ...rest, ...(Object.keys(applied).length ? { _applied: applied } : {}), ...(kept.length ? { _lineOff: kept } : {}) };
  if (JSON.stringify(next) !== JSON.stringify(plan)) d.widgets = { ...(d.widgets ?? {}), [STORE_KEY]: next };
}

/** The remembered line of a group and its reasons, read from the case: the group's own entry (or the one that matches it), else the option's joined line, else the words the group would have when they are in the plan. */
export function lineTextOf(plan: ToothPlanData, item: string, group: Pick<LineGroup, 'key' | 'teeth'>, groups: readonly LineGroup[]): { text: string | undefined; joined: boolean; blocked: boolean } {
  const memory = keysOfOption(Object.keys(plan._applied ?? {}), item);
  const { matched } = matchMemory(
    memory.filter((k) => k.includes('@')),
    groups,
  );
  const mine = [...matched].find(([, g]) => g.key === group.key)?.[0];
  if (mine) return { text: plan._applied![mine], joined: false, blocked: false };
  if (memory.includes(item)) return { text: plan._applied![item], joined: true, blocked: false };
  const off = keysOfOption(plan._lineOff ?? [], item);
  const blocked = off.includes(item) || off.some((k) => (k.includes('@') ? overlaps(planStepKeyTeeth(k), group.teeth) : false));
  return { text: undefined, joined: false, blocked };
}


// Merged from planSuggest.ts to break the planLines/planSuggest dependency cycle.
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
import { TOOTH_OPTION_ID_RE, rootOf, type ToothOptionLabels } from '@casecapture/shared';
import type { PlanRow } from '@/domain/types';
import { getSpecialty, useEditor } from '@/app/stores';
import { ensureSteps, gainedTeeth } from '@/features/cases/planDecide';
import { getWayTaught } from '@/features/cases/cycle/wayTaught';
import { offeredWay } from '@/features/cases/stepWay';
import { syncPlanSteps, writePlanStepCase } from '@/features/cases/planSteps';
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

