import { useMemo } from 'react';
import type { ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { chainNumbers } from '@/features/cases/cycle/chain';
import { wordsKindResolver } from '@/features/cases/cycle/pointKind';
import { coverageOf } from '@/features/cases/cycle/coverage';
import { deriveDiagnosis, diagnosisLang } from '@/features/cases/cycle/autoDiagnosis';
import type { CycleView } from '@/features/cases/cycle/useCycleView';
import type { Specialty } from '@/features/specialties/catalog';
import { parseToothChart } from '@/features/specialties/widgets/teeth/model';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { chartWithWaiting, waitingChartBatches } from '../charts/overlay';
import type { TeamView } from '../journal';

/**
 * The shared case as the chain counts it. The charts on the page draw two kinds of tooth-chart edit that are not in the lead's copy yet: the ones still waiting for the lead
 * (marked "waiting") and the ones he approved that have not reached the shared copy yet (not marked, they already look part of the chart). The numbers follow what the
 * page treats as the case: the approved ones count, the waiting ones do not (an addition is not a problem found, or a treatment planned, until the lead says so; the
 * chart still shows it, marked). Returns `body` itself when there is nothing to fold in, so everything built from it stays the same object.
 */
export function chainBodyOf(body: CaseRecord, view: Pick<TeamView, 'chartBatches'>, tree: ToothOptionTree): CaseRecord {
  const settled = waitingChartBatches(view).filter((b) => b.state !== 'waiting');
  if (!settled.length) return body;
  const teeth = chartWithWaiting(parseToothChart(body.widgets?.teeth, tree), settled, tree, 'findings').chart;
  const teethPlan = chartWithWaiting(parseToothPlan(body.widgets?.teethPlan, tree), settled, tree, 'plan').chart;
  return { ...body, widgets: { ...body.widgets, teeth, teethPlan } };
}

/** What the connected flow's bar and lists say about the team's case. Never throws: a case that cannot be read gives an empty reading, not a broken page. */
export function cycleOf(body: CaseRecord, sp: Specialty, tree: ToothOptionTree, journey: TeamView['journey'], lang: 'en' | 'ar', findingWords?: readonly string[]): CycleView {
  try {
    // the lead's split, by words (the copy has no flips of its own); a copy without it shows every point as a problem
    const kindOf = wordsKindResolver(findingWords);
    const items = deriveDiagnosis(body, sp, tree, diagnosisLang(body));
    const coverage = coverageOf(body, sp, tree, lang, { items, view: journey, kindOf });
    return { items, coverage, chain: chainNumbers(body, sp, tree, { lang, items, view: journey, coverage, kindOf }) };
  } catch {
    const coverage = { rows: [], planned: 0, toPlan: 0 };
    return { items: [], coverage, chain: { found: 0, problems: 0, planned: 0, toPlan: 0, stepsDone: journey.stepsDone, stepsTotal: journey.stepsTotal } };
  }
}

/**
 * The chapters' numbers for the page: from the shared copy, the tooth-chart edits already approved, and the team's LIVE journey (the colleagues' ticks included).
 * Worked out once per change of any of them (not on every render); the Overview's chain card and the three chapter headers all read this one object.
 */
export function useTeamCycle(body: CaseRecord, sp: Specialty, view: Pick<TeamView, 'chartBatches' | 'journey'>, lang: 'en' | 'ar', findingWords?: readonly string[]): { chainBody: CaseRecord; cycle: CycleView } {
  const tree = useToothTree(body.specialty);
  const { chartBatches, journey } = view;
  const chainBody = useMemo(() => chainBodyOf(body, { chartBatches }, tree), [body, chartBatches, tree]);
  const cycle = useMemo(() => cycleOf(chainBody, sp, tree, journey, lang, findingWords), [chainBody, sp, tree, journey, lang, findingWords]);
  return { chainBody, cycle };
}
