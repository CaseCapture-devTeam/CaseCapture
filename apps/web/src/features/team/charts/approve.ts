import { rootOf, type ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { currentGlobalFeatures } from '@/features/appconfig/store';
import { applyPlanStep, planStepSuggestionId, planStepTeethText, syncPlanSteps, writePlanStepCase, type PlanStepSuggestion } from '@/features/cases/planSteps';
import type { Specialty } from '@/features/specialties/catalog';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { parseToothChart, storedSystem } from '@/features/specialties/widgets/teeth/model';
import type { NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { parseToothPlan, summarizePlan } from '@/features/specialties/widgets/teeth/planModel';
import { syncLinesOnDraft } from '@/features/specialties/widgets/teeth/planLines';
import { chipDentition, legacyIds, planSuggestions, pruneDismissed, syncAppliedChips } from '@/features/specialties/widgets/teeth/planSuggest';
import { applyToFindings, applyToPlan } from './apply';
import { answerOf, recordAnswer, removePending } from './layer';
import { CHART_WIDGET, type ChartEditCore, type ChartSide } from './types';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

/**
 * The lead's answer to a colleague's batch, applied to the lead's REAL case. Pure: a new case record comes back (the input is never changed), and the same
 * object when there is nothing to do.
 *
 * IDEMPOTENT by `chartId`: the case remembers every answer in the chart's `_decided`, so approving a batch twice (a replay, the app closed half way, the
 * lead's other device) changes nothing the second time, and a batch that was refused is never approved afterwards (the first answer is the only one).
 */

export interface ChartApplyContext {
  /** The lead's specialty (the steps of its stages). */
  sp: Pick<Specialty, 'steps'>;
  /** The option tree the lead's charts use (default: the built-in tree). */
  tree?: ToothOptionTree;
  /** Stamped on the case's `updatedAt`. */
  now: number;
  /** The numbering of the plan chips when the case has no findings chart that states it (default FDI). */
  system?: NumberingSystem;
  /** The connected flow is on: the plan lines follow the groups of teeth (one line per step group, see planLines.ts). Default: what the owner switched for everybody. */
  cycle?: boolean;
}

/** What approving or refusing needs of a batch. */
export interface AnsweredBatch extends ChartEditCore {
  chartId: string;
  side: ChartSide;
}

const caseLang = (c: Pick<CaseRecord, 'output'>): 'ar' | 'en' => (c.output?.lang === 'ar' ? 'ar' : 'en');

/**
 * APPROVE: the batch's ops go onto the real chart through the chart's own functions (so the rules about a branch and its parent hold, and the names of the
 * lead's-own options are kept), the notes are written, and the batch leaves `_pending` for `_decided`. On the plan side the same follow-ups a change the lead
 * made himself runs: the plan chips follow the teeth (`syncAppliedChips`), dismissed suggestions are forgotten when their teeth changed (`pruneDismissed`), and
 * the steps already added from the plan follow the teeth (`syncPlanSteps`). Then the batch's steps are put into ITS stage (`stageId`, the colleague's) the way "From
 * your plan" does it for the lead (`applyPlanStep` with that stage); a stage the case no longer has gets no steps, and the lead can add them himself.
 */
export function approveChartBatch(c: CaseRecord, batch: AnsweredBatch, ctx: ChartApplyContext): CaseRecord {
  if (answerOf(c, batch.chartId)) return c;
  const tree = ctx.tree ?? BUILTIN_TREE;
  let d = structuredClone(c);
  if (batch.side === 'findings') {
    const before = d.widgets?.[CHART_WIDGET.findings];
    const data = applyToFindings(parseToothChart(before, tree), batch, tree);
    // A chart that never stated a numbering system keeps saying nothing: the dentist's own preference applies when it is opened.
    const { system, ...rest } = data;
    d.widgets = { ...(d.widgets ?? {}), [CHART_WIDGET.findings]: storedSystem(before) ? data : rest };
    void system;
  } else {
    const was = parseToothPlan(d.widgets?.[CHART_WIDGET.plan], tree);
    const plan = applyToPlan(was, batch, tree);
    const system = planChartContext(d.widgets, plan, ctx.system ?? defaultSystem(), 'permanent', tree).system;
    const grouped = ctx.cycle ?? currentGlobalFeatures().cycle;
    const sync = { lang: caseLang(d), system, tree, ...(grouped ? { auto: { lang: caseLang(d) } } : {}) };
    // with the connected flow the lines follow the steps' groups, once the steps are final (below); otherwise they follow their option here
    const synced = grouped ? plan : syncAppliedChips(d, plan, sync);
    const dentition = chipDentition(d, synced, sync);
    const pruned = pruneDismissed(synced, planSuggestions(synced, system, sync.lang, d.specialty, tree, dentition), legacyIds(synced, system, sync.lang, d.specialty, tree, dentition));
    d.widgets = { ...(d.widgets ?? {}), [CHART_WIDGET.plan]: pruned };
    writePlanStepCase(d, syncPlanSteps(d, ctx.sp, tree, { system }));
    d = addSteps(d, batch, ctx, tree, system);
    // the lines already there follow their groups (a batch makes one step as selected; nothing new is written here, as before)
    if (grouped) syncLinesOnDraft(d, ctx.sp as Specialty, was, sync, { noNew: true });
  }
  d = recordAnswer(removePending(d, batch.chartId), batch.side, batch.chartId, 'a');
  d.updatedAt = ctx.now;
  return d;
}

/**
 * The batch's steps, into the colleague's stage; only for options that are planned now, and only the teeth that hold them. A step of the same wording that is done
 * or skipped in that stage is history and is never reused: the colleague's treatment gets a new open step worded "name: teeth" (see `applyPlanStep`).
 */
function addSteps(c: CaseRecord, batch: AnsweredBatch, ctx: ChartApplyContext, tree: ToothOptionTree, system: NumberingSystem): CaseRecord {
  if (!batch.stageId || !batch.steps?.length) return c;
  let next = c;
  for (const step of batch.steps) {
    const plan = parseToothPlan(next.widgets?.[CHART_WIDGET.plan], tree);
    const planned = summarizePlan(plan, tree).find((s) => s.item === step.optionId);
    const teeth = planned ? step.teeth.filter((t) => planned.teeth.includes(t)) : [];
    if (!planned || !teeth.length) continue;
    const suggestion: PlanStepSuggestion = {
      id: planStepSuggestionId(step.optionId, teeth),
      optionId: step.optionId,
      root: rootOf(step.optionId),
      text: step.text,
      teeth,
      // the teeth in the words of the colleague's step name (a group reads "full mouth" / الفم كامل), else their numbers
      teethText: planStepTeethText(next, plan, tree, step.optionId, teeth, /\p{Script=Arabic}/u.test(step.text) ? 'ar' : 'en', system),
      stageId: batch.stageId,
      stageTitle: '',
      sure: true,
    };
    next = applyPlanStep(next, ctx.sp, tree, suggestion, batch.stageId);
  }
  return next;
}

/** REFUSE: the batch is taken off `_pending` and the refusal is remembered in `_decided`; the chart is untouched. */
export function refuseChartBatch(c: CaseRecord, batch: Pick<AnsweredBatch, 'chartId' | 'side'>, now: number): CaseRecord {
  if (answerOf(c, batch.chartId)) return c;
  const d = recordAnswer(removePending(structuredClone(c), batch.chartId), batch.side, batch.chartId, 'r');
  d.updatedAt = now;
  return d;
}
