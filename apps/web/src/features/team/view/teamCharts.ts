import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { StageView } from '@/features/cases/journey';
import type { Specialty } from '@/features/specialties/catalog';
import { pick } from '@/features/specialties/widgets/schema';
import type { HostWaiting } from '@/features/specialties/widgets/teeth/host';
import { parseToothChart, pathOf, type ToothChartData } from '@/features/specialties/widgets/teeth/model';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { parseToothPlan, planPathOf, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import type { ChartBatch, ChartEditDraft } from '../charts/types';
import { chartWithWaiting, waitingChartBatches, type ChartOverlay } from '../charts/overlay';
import type { TeamView } from '../journal';
import { drName } from '../names';

/**
 * What the team page's Records tab knows about the two tooth charts: the lead's charts as they will look once everything waiting is approved, and what waits where.
 * Shared by the read-only drawing and by the editable one (a colleague the lead allowed to edit). Nothing here draws anything.
 */

export interface ChartsCtx {
  view: TeamView;
  viewerId: string;
  /** The shared copy of the case (its `widgets` are the lead's REAL charts: nothing waiting is in them). */
  body: CaseRecord;
  lang: 'en' | 'ar';
  isLead: boolean;
  /** The viewer may edit the charts here (a contributor the lead allowed, on a real case, with room for more waiting edits). */
  canEdit: boolean;
  /** The stages the viewer owns, in journey order, and the lead's specialty (the presets `matchStage` compares). */
  myStages: readonly StageView[];
  specialty: Specialty;
  /** Sends ONE batch (a pop-up session). */
  writeChart?: (draft: ChartEditDraft) => Promise<string | null>;
}

export interface TeamCharts {
  tree: ToothOptionTree;
  findings: ToothChartData;
  plan: ToothPlanData;
  ovF: ChartOverlay<ToothChartData>;
  ovP: ChartOverlay<ToothPlanData>;
  /** The batches drawn into the charts: waiting, or approved and not yet in the shared copy (an approved edit never flickers off). */
  batches: ChartBatch[];
  /** Only the ones still waiting for the lead's answer (they carry the marks and the list). */
  waiting: ChartBatch[];
  hostF: Record<string, HostWaiting>;
  hostP: Record<string, HostWaiting>;
  words: { waitingTitle: string; waitingNone: string; pill: string };
}

/** Reads both charts out of the shared body (tolerantly) and lays the waiting batches over them. */
export function useTeamCharts(widgets: Record<string, unknown> | undefined, specialtyId: string, ctx: ChartsCtx | undefined): TeamCharts {
  const { t } = useTranslation();
  const tree = useToothTree(specialtyId);
  const lang = ctx?.lang ?? 'en';
  const findings = useMemo(() => parseToothChart(widgets?.teeth, tree), [widgets, tree]);
  const plan = useMemo(() => parseToothPlan(widgets?.teethPlan, tree), [widgets, tree]);
  const all = ctx?.view.chartBatches;
  const batches = useMemo(() => (all ? waitingChartBatches({ chartBatches: all }) : []), [all]);
  const waiting = useMemo(() => batches.filter((b) => b.state === 'waiting'), [batches]);
  const settled = useMemo(() => batches.filter((b) => b.state !== 'waiting'), [batches]);
  // An approved edit is already part of the chart as far as the drawing goes (it just has not reached the shared copy yet): it carries no mark. Only what still waits does.
  const ovF = useMemo(() => chartWithWaiting(chartWithWaiting(findings, settled, tree, 'findings').chart, waiting, tree, 'findings'), [findings, settled, waiting, tree]);
  const ovP = useMemo(() => chartWithWaiting(chartWithWaiting(plan, settled, tree, 'plan').chart, waiting, tree, 'plan'), [plan, settled, waiting, tree]);
  const isLead = !!ctx?.isLead;

  const words = useMemo(
    () => ({
      waitingTitle: t(isLead ? 'team.charts.edit.storyWaitingLead' : 'team.charts.edit.storyWaiting'),
      waitingNone: t('team.charts.edit.storyNone'),
      pill: t(isLead ? 'team.charts.edit.pillLead' : 'team.charts.edit.pill'),
    }),
    [t, isLead],
  );

  const byId = useMemo(() => new Map(waiting.map((b) => [b.chartId, b])), [waiting]);
  const hostFor = (ov: ChartOverlay<ToothChartData | ToothPlanData>, side: 'findings' | 'plan'): Record<string, HostWaiting> => {
    const out: Record<string, HostWaiting> = {};
    const sep = lang === 'ar' ? '، ' : ', ';
    for (const [fdi, w] of Object.entries(ov.waiting)) {
      const parts: string[] = [];
      for (const id of w.chartIds) {
        const b = byId.get(id);
        if (!b) continue;
        const name = (optionId: string) => pick(side === 'plan' ? planPathOf(tree, b.labels, optionId) : pathOf(tree, b.labels, optionId), lang);
        const adds = b.ops.filter((o) => o.fdi === fdi && o.on).map((o) => name(o.id));
        const removes = b.ops.filter((o) => o.fdi === fdi && !o.on).map((o) => name(o.id));
        const what = [adds.length ? t('team.charts.edit.adds', { items: adds.join(sep) }) : '', removes.length ? t('team.charts.edit.removes', { items: removes.join(sep) }) : '', (b.note ?? []).some((n) => n.fdi === fdi) ? t('team.charts.edit.addsNote') : '']
          .filter(Boolean)
          .join('; ');
        parts.push(t('team.charts.edit.line', { who: drName(b.by.name, lang), what }));
      }
      out[fdi] = {
        add: w.add,
        by: w.by.map((a) => drName(a.name, lang)),
        label: t(isLead ? 'team.charts.edit.waitingForLead' : 'team.charts.edit.waitingFor'),
        line: parts.join(' · '),
      };
    }
    return out;
  };
  const hostF = useMemo(() => hostFor(ovF, 'findings'), [ovF, byId, tree, lang, t, isLead]); // eslint-disable-line react-hooks/exhaustive-deps -- `hostFor` is made from these
  const hostP = useMemo(() => hostFor(ovP, 'plan'), [ovP, byId, tree, lang, t, isLead]); // eslint-disable-line react-hooks/exhaustive-deps

  return { tree, findings, plan, ovF, ovP, batches, waiting, hostF, hostP, words };
}
