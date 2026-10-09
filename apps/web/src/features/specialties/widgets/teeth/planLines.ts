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
import { eqi } from '@/lib/text';
import { BUILTIN_TREE } from './builtinTree';
import { compareFdi, type Dentition, type NumberingSystem } from './numbering';
import { parseToothPlan, planStepKey, planStepKeyTeeth, planStepOptionOf, summarizePlan, type PlanSummary, type ToothPlanData } from './planModel';
import { chipDentition, groupSuggestion, locate, planChipTextFor, rowFor, type PlanSyncContext } from './planSuggest';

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
