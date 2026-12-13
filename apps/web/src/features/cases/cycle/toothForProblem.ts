import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord, ProblemPlanItem } from '@/domain/types';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { applyPlanItem, parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { commitPlanOnDraft } from '@/features/specialties/widgets/teeth/planSuggest';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { recordUse } from '@/features/specialties/widgets/teeth/usage';
import { compareFdi, type Dentition, type NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import type { Lang } from '@/features/specialties/widgets/schema';
import { addStepFor, writeJourney } from '../journey';
import { planTreatments } from '../planTreatments';
import { itemsOf, parseProblemPlans, setProblemItems, writeProblemPlans } from '../problemPlans';
import type { OtherTarget } from './otherPlanActions';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

/**
 * A TOOTH treatment chosen for a problem that is not on a tooth ("Generalised calculus" + Scaling, "Missing teeth" + Crown): the pop-up asks "Which teeth?", then the treatment is written
 * exactly as the tooth chart writes it (the chart's planned teeth, the plan line and the step of those teeth, in one editor update), and the problem remembers the link (`problemPlans`, with
 * the chart option and the teeth, so the treatment can be taken off the chart again). Pure over the editor store; no React.
 */

/** How the chart words things: the numbering and dentition it draws, the app's language and its word for an untitled stage (the case editor passes what its chart would). */
export interface ChartHow {
  system: NumberingSystem;
  dentition: Dentition;
  lang: Lang;
  untitled?: (n: number) => string;
}

const caseLang = (c: Pick<CaseRecord, 'output'>): Lang => (c.output?.lang === 'ar' ? 'ar' : 'en');

const ctxOf = (d: CaseRecord, how: ChartHow, tree: ReturnType<typeof treeFor>) => ({
  lang: caseLang(d),
  system: how.system,
  specialtyId: d.specialty,
  tree,
  dentition: how.dentition,
  auto: { lang: how.lang, ...(how.untitled ? { untitled: how.untitled } : {}) },
});

/** The chart's numbering and dentition for a case that has not been asked yet (no hook available): its own charts say, else FDI and permanent teeth. */
export function chartHowOf(c: CaseRecord, lang: Lang): ChartHow {
  const tree = treeFor(c);
  const ctx = planChartContext(c.widgets, parseToothPlan(c.widgets?.teethPlan, tree), defaultSystem(), 'permanent', tree);
  return { system: ctx.system, dentition: ctx.dentition, lang };
}

const sameTeeth = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((t, i) => t === b[i]);

/**
 * These problems get the tooth treatment `itemId` on `teeth`. Returns whether anything changed. One editor update (one Undo takes the chart, the line, the step and the link back).
 */
export function chooseToothItemNow(targets: readonly OtherTarget[], itemId: string, teeth: readonly string[], how: ChartHow): boolean {
  const c = useEditor.getState().c;
  if (!c || !targets.length || !teeth.length) return false;
  const sorted = [...new Set(teeth)].sort(compareFdi);
  const tree = treeFor(c);
  const at = Date.now();
  let changed = false;
  useEditor.getState().update((d) => {
    const sp = getSpecialty(d.specialty);
    const plan = parseToothPlan(d.widgets?.teethPlan, tree);
    commitPlanOnDraft(d, applyPlanItem(plan, sorted, itemId, true, tree), ctxOf(d, how, tree));
    // what the chart wrote for these teeth: the plan line and the step the problem now stands behind
    const found = planTreatments(d, sp, tree, { lang: how.lang, system: how.system, ...(how.untitled ? { untitled: how.untitled } : {}) }).find((t) => t.item === itemId);
    // the chart may have made one line and step for all the teeth, or one for each tooth (the way the dentist taught it): the problem links to each of them
    const groups = (found?.groups ?? []).filter((g) => g.teeth.some((f) => sorted.includes(f)));
    const links: ProblemPlanItem[] = groups.length
      ? groups.map((g) => {
          const step = g.steps[0];
          return { row: g.line?.row ?? sp.plan[sp.plan.length - 1]?.label ?? 'Plan', value: g.line?.text ?? g.label, ...(step ? { step: step.text } : {}), ...(step?.guess ? { guess: true as const } : {}), item: itemId, teeth: g.teeth.filter((f) => sorted.includes(f)) };
        })
      : [{ row: sp.plan[sp.plan.length - 1]?.label ?? 'Plan', value: found?.label ?? itemId, item: itemId, teeth: sorted }];
    let pp = d.problemPlans;
    for (const t of targets) {
      const have = itemsOf(pp, t.key);
      const fresh = links.filter((l) => !have.some((i) => i.item === itemId && sameTeeth(i.teeth ?? [], l.teeth ?? [])));
      if (fresh.length) pp = setProblemItems(pp, t.key, [...have, ...fresh], at, t.about);
    }
    writeProblemPlans(d, pp);
    // the steps those treatments made are for these problems: said straight away
    for (const g of groups) {
      const step = g.steps[0];
      if (step) for (const t of targets) writeJourney(d, addStepFor(d.journey, step.stageId, step.text, t.key));
    }
    changed = true;
  });
  if (changed) recordUse('plan', itemId);
  return changed;
}

/**
 * PROTOTYPE idea 4 (?try=4): "Accept the usual treatment" on a problem row: the treatment the plan chart would suggest is planned on the row's open teeth, written exactly as the chart writes it
 * (the chart's planned teeth, the plan line and the step) in one editor update, so one Undo takes it all back.
 */
export function acceptUsualNow(row: { teeth: readonly string[]; unplannedTeeth: readonly string[]; suggested?: { id: string } }, how: ChartHow): boolean {
  const c = useEditor.getState().c;
  const itemId = row.suggested?.id;
  const teeth = row.unplannedTeeth.length ? row.unplannedTeeth : row.teeth;
  if (!c || !itemId || !teeth.length) return false;
  const tree = treeFor(c);
  useEditor.getState().update((d) => {
    const plan = parseToothPlan(d.widgets?.teethPlan, tree);
    commitPlanOnDraft(d, applyPlanItem(plan, [...teeth].sort(compareFdi), itemId, true, tree), ctxOf(d, how, tree));
  });
  recordUse('plan', itemId);
  return true;
}

/** The tooth treatment of a link comes off the chart (its teeth are un-planned, so its line and step go with it); a draft inside an editor update. Nothing happens for a link without teeth. */
export function unplanLinkOnDraft(d: CaseRecord, link: Pick<ProblemPlanItem, 'item' | 'teeth'>, how: ChartHow): void {
  if (!link.item || !link.teeth?.length) return;
  const tree = treeFor(d);
  const plan = parseToothPlan(d.widgets?.teethPlan, tree);
  commitPlanOnDraft(d, applyPlanItem(plan, link.teeth, link.item, false, tree), ctxOf(d, how, tree));
}

/**
 * The tooth treatment `itemId` comes off these problems, and off the chart for the teeth no other problem links it to any more (its line and step follow the chart). One editor update.
 * Returns whether anything changed.
 */
export function removeToothItemNow(targets: readonly OtherTarget[], itemId: string, how: ChartHow): boolean {
  const c = useEditor.getState().c;
  if (!c) return false;
  const at = Date.now();
  let changed = false;
  useEditor.getState().update((d) => {
    let pp = d.problemPlans;
    const removed = new Set<string>();
    for (const t of targets) {
      const have = itemsOf(pp, t.key);
      const gone = have.filter((i) => i.item === itemId);
      if (!gone.length) continue;
      gone.forEach((i) => i.teeth?.forEach((f) => removed.add(f)));
      pp = setProblemItems(pp, t.key, have.filter((i) => i.item !== itemId), at, t.about);
      changed = true;
    }
    if (!changed) return;
    writeProblemPlans(d, pp);
    // the teeth another problem still links this treatment to stay planned
    const kept = new Set(Object.values(parseProblemPlans(pp) ?? {}).flatMap((p) => p.items).filter((i) => i.item === itemId).flatMap((i) => i.teeth ?? []));
    unplanLinkOnDraft(d, { item: itemId, teeth: [...removed].filter((f) => !kept.has(f)) }, how);
  });
  return changed;
}
