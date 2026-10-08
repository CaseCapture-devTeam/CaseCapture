import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Clock } from 'lucide-react';
import type { ToothOptionTree } from '@casecapture/shared';
import { useEditor } from '@/app/stores';
import type { HostWaiting } from '@/features/specialties/widgets/teeth/host';
import type { ToothChartData } from '@/features/specialties/widgets/teeth/model';
import type { ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { sharedCaseRoute } from '../links';
import { chartWithWaiting, pendingBatches } from './overlay';
import type { ChartBatch, ChartSide } from './types';

/**
 * The lead's EDITOR and the colleagues' edits that wait for him. The editor shows the lead's REAL charts (what a file, a link and the patient's page print): a
 * colleague's edit is not drawn into them. It is flagged instead, in two places: a clock on every tooth that something waits on, and a slim bar above the chart
 * that leads to the team page, where the edits are answered (a phone has no room for a second review list here, and one place to answer is simpler).
 */

/** The edits of the open case that wait for the lead (its `_pending` layer), oldest first; the same list for every call until the case changes. */
export function useEditorBatches(side: ChartSide): ChartBatch[] {
  const widgets = useEditor((s) => s.c?.widgets);
  return useMemo(() => pendingBatches(widgets).filter((b) => b.side === side), [widgets, side]);
}

/** The teeth of the open case's chart that have something waiting, in the shape the chart's tooth marks read. Undefined when nothing waits (the chart is then drawn exactly as always). */
export function useEditorWaiting(side: ChartSide, chart: ToothChartData | ToothPlanData, tree: ToothOptionTree): Record<string, HostWaiting> | undefined {
  const { t } = useTranslation();
  const batches = useEditorBatches(side);
  return useMemo(() => {
    if (!batches.length) return undefined;
    const ov = side === 'plan' ? chartWithWaiting(chart as ToothPlanData, batches, tree, 'plan') : chartWithWaiting(chart as ToothChartData, batches, tree, 'findings');
    const out: Record<string, HostWaiting> = {};
    for (const [fdi, w] of Object.entries(ov.waiting)) out[fdi] = { add: w.add, by: w.by.map((a) => a.name), label: t('team.charts.edit.waitingForLead'), line: '' };
    return Object.keys(out).length ? out : undefined;
  }, [batches, side, chart, tree, t]);
}

/** "2 additions from colleagues are waiting for your approval" + Review. Draws nothing when nothing waits (or the case is not open / not shared). */
export function ChartsWaitingBar({ side }: { side: ChartSide }) {
  const { t } = useTranslation();
  const teamId = useEditor((s) => s.c?.team?.id);
  const batches = useEditorBatches(side);
  if (!batches.length || !teamId) return null;
  return (
    <div role="status" data-charts-waiting-bar className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-warn/40 bg-warn-soft/50 px-3 py-1.5">
      <Clock className="size-4 shrink-0 text-warn" aria-hidden />
      <p className="min-w-0 flex-1 basis-56 text-[13.5px] font-medium leading-snug text-ink">{t('team.charts.bar.n', { count: batches.length })}</p>
      <Link
        to={`${sharedCaseRoute(teamId)}?review=1`}
        className="inline-flex min-h-11 items-center rounded-lg px-2 text-[13.5px] font-semibold text-accent-text underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/40"
      >
        {t('team.charts.bar.review')}
      </Link>
    </div>
  );
}
