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

/** The id of a tooth problem in the diagnosis ("periodontal.calculus") out of the id of its row (`teeth|periodontal.calculus`); null for any other row (a chip, another tool). */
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
  /** The problem's id in the diagnosis (its tooth-chart option id). */
  id: string;
  /** The tooth-chart option (full id) the usual choices are worked out from. */
  option: string;
  teeth: readonly string[];
}

export interface Answers {
  /** The planned options on the problem's teeth that are ITS treatment, in the plan summary's order. */
  answering: string[];
  /** The other planned options on its teeth: treatments that could also answer it, if the dentist says so. */
  offers: string[];
}

/** Which of the treatments planned on this problem's teeth answer it, and which are only offered. A link to a treatment that is not on these teeth any more is ignored. */
export function answersOf(plan: ToothPlanData, tree: ToothOptionTree, item: AnswerItem): Answers {
  const on = summarizePlan(plan, tree).filter((s) => s.teeth.some((f) => item.teeth.includes(f))).map((s) => s.item);
  const mine = new Set((plan._for?.[item.id] ?? []).map(rootOf));
  const linkedAnywhere = new Set(Object.values(plan._for ?? {}).flat().map(rootOf));
  const usual = new Set(suggestPlan({ teeth: [[item.option]], tree, held: [], limit: 99 }).map((s) => rootOf(s.id)));
  const answering: string[] = [];
  const offers: string[] = [];
  for (const id of on) {
    const root = rootOf(id);
    const answers = mine.has(root) || (!linkedAnywhere.has(root) && usual.has(root));
    (answers ? answering : offers).push(id);
  }
  return { answering, offers };
}
