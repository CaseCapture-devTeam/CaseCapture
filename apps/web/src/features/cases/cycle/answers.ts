/**
 * Which planned treatment answers which problem. Each problem waits for ITS OWN treatment: a treatment that happens to sit on the same teeth (scaling on every tooth for the
 * calculus, while a stain sits on 11 and 21) does not answer the stain. The plan remembers the dentist's choice in `_for` (problem → treatments chosen for it, see `ToothPlanData`),
 * and a treatment nobody linked is judged by the usual choices for the problem (the same rules that suggest it). Whatever else sits on the teeth is only OFFERED: one tap
 * ("Scaling also treats this") and the dentist decides, never the app. Pure.
 */
import { rootOf, type ToothOptionTree } from '@casecapture/shared';
import { FOR_FINDINGS_MAX, FOR_OPTIONS_MAX, summarizePlan, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { suggestPlan } from '@/features/specialties/widgets/teeth/smartSuggest';
import { TEETH_TOOL } from './autoDiagnosis';
import { optionOfRowId, teethOfRowId } from '../toothRows';

/** The id of a tooth problem in the diagnosis ("periodontal.calculus", or "caries.deep@16" for one row of an option that has several) out of the id of its row (`teeth|periodontal.calculus`); null for any other row (a chip, another tool). */
export function findingIdOfRow(rowId: string | null | undefined): string | null {
  const prefix = `${TEETH_TOOL}|`;
  return rowId && rowId.startsWith(prefix) && rowId.length > prefix.length ? rowId.slice(prefix.length) : null;
}

/** The plan with `optionId` counted as a treatment chosen FOR the problem `findingId`. The same plan when it already is. */
export function linkAnswer<T extends ToothPlanData>(plan: T, findingId: string, optionId: string): T {
  if (!findingId || !optionId) return plan;
  const have = plan._for?.[findingId] ?? [];
  if (have.includes(optionId)) return plan;
  if (!have.length && Object.keys(plan._for ?? {}).length >= FOR_FINDINGS_MAX) return plan;
  return { ...plan, _for: { ...(plan._for ?? {}), [findingId]: [...have, optionId].slice(-FOR_OPTIONS_MAX) } };
}

/** The plan with this treatment (and any treatment of its root) taken out of every problem's list: used when it is no longer planned anywhere. The same plan when it is in none. */
export function unlinkOption<T extends ToothPlanData>(plan: T, optionId: string): T {
  if (!plan._for) return plan;
  const root = rootOf(optionId);
  let changed = false;
  const next: Record<string, string[]> = {};
  for (const [finding, ids] of Object.entries(plan._for)) {
    const kept = ids.filter((id) => rootOf(id) !== root);
    if (kept.length !== ids.length) changed = true;
    if (kept.length) next[finding] = kept;
  }
  if (!changed) return plan;
  const { _for: _drop, ...rest } = plan;
  return (Object.keys(next).length ? { ...rest, _for: next } : rest) as T;
}

export interface AnswerItem {
  /** The problem's id in the diagnosis (its tooth-chart option id, plus `@<teeth>` when the option has several rows). */
  id: string;
  /** The id the problem had while its option was ONE row (the option itself): what was chosen for it then is chosen for each of its rows. */
  from?: string;
  /** The tooth-chart option (full id) the usual choices are worked out from. */
  option: string;
  teeth: readonly string[];
}

export interface Answers {
  /** The planned options that are ITS treatment on at least one of its teeth, in the plan summary's order. */
  answering: string[];
  /** The other planned options on its teeth: treatments that could also answer it, if the dentist says so. */
  offers: string[];
  /** Its teeth that hold a treatment answering it there (in the order given). */
  planned: string[];
}

/**
 * Which of the treatments planned on this problem's teeth answer it, and which are only offered. A treatment the dentist chose FOR this problem answers it on every tooth
 * that holds it. A treatment nobody chose for it answers it on a tooth only when it is a usual choice for the problem AND no OTHER problem that sits on that very tooth has
 * it as its chosen treatment (`teethOf`: the teeth of every problem of the diagnosis, by id). So scaling chosen for the calculus of the whole mouth is not taken for the
 * stain on 11 and 21, while a root canal tapped straight onto 22 stays the treatment of 22's caries whatever is later chosen for another tooth. A link that names a problem
 * no longer in the diagnosis claims nothing.
 */
export function answersOf(plan: ToothPlanData, tree: ToothOptionTree, item: AnswerItem, teethOf: ReadonlyMap<string, readonly string[]> = new Map()): Answers {
  const on = summarizePlan(plan, tree).filter((s) => s.teeth.some((f) => item.teeth.includes(f)));
  // what was chosen for a row that is gone (a row of this option that has since been joined or split) is chosen for the rows that hold its teeth
  const gone = (id: string) => id !== item.id && id !== item.from && optionOfRowId(id) === item.option && !teethOf.has(id) && (teethOfRowId(id) ?? []).some((f) => item.teeth.includes(f));
  const mine = new Set([...(plan._for?.[item.id] ?? []), ...(item.from ? (plan._for?.[item.from] ?? []) : []), ...Object.entries(plan._for ?? {}).filter(([id]) => gone(id)).flatMap(([, ids]) => ids)].map(rootOf));
  const others = Object.entries(plan._for ?? {}).filter(([id]) => id !== item.id && id !== item.from && !gone(id));
  const claimed = (root: string, fdi: string): boolean => others.some(([id, ids]) => ids.some((x) => rootOf(x) === root) && (teethOf.get(id)?.includes(fdi) ?? false));
  const usual = new Set(suggestPlan({ teeth: [[item.option]], tree, held: [], limit: 99 }).map((s) => rootOf(s.id)));
  const answering: string[] = [];
  const offers: string[] = [];
  const planned = new Set<string>();
  for (const s of on) {
    const root = rootOf(s.item);
    const here = s.teeth.filter((f) => item.teeth.includes(f));
    const good = mine.has(root) ? here : usual.has(root) ? here.filter((f) => !claimed(root, f)) : [];
    good.forEach((f) => planned.add(f));
    if (good.length) answering.push(s.item);
    if (good.length < here.length) offers.push(s.item);
  }
  return { answering, offers, planned: item.teeth.filter((f) => planned.has(f)) };
}
