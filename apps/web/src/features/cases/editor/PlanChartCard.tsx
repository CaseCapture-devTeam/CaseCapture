import { Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Grid2x2Check } from 'lucide-react';
import { useEditor, useSpecialties } from '@/app/stores';
import { ensureTools, toolsLoaded } from '@/features/specialties/widgets/registry';
import { widgetEditor } from '@/features/specialties/widgets/editors';
import { toolIdsForStep } from '@/features/specialties/widgets/effective';
import { usePlanChartAsk } from '@/features/specialties/widgets/teeth/planChartAsk';
import { hasPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { SectionFold } from '@/ui/fold';

export const PLAN_CHART_ID = 'teethPlan';

/**
 * Does the Treatment plan step show the planning chart for this case? When the specialty (after the dentist's template settings, the
 * same list the Clinical step uses) offers it, or when the case already holds plan-chart data (a template that dropped the tool never
 * hides what the case keeps).
 */
export function showsPlanChart(sp: Parameters<typeof toolIdsForStep>[0], widgets: Record<string, unknown> | undefined): boolean {
  return toolIdsForStep(sp, widgets).includes(PLAN_CHART_ID) || hasPlanData(widgets?.[PLAN_CHART_ID]);
}

/** The planning chart as a card under the title of the Treatment plan step: one line with a button while empty, the chart once opened or filled. */
export function PlanChartCard({ level = 3 }: { level?: 3 | 4 } = {}) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  useSpecialties((s) => s.custom); // a template that changes while the case is open
  const value = c.widgets?.[PLAN_CHART_ID];
  const filled = hasPlanData(value);
  const [open, setOpen] = useState(filled);
  const visible = open || filled;
  // a problem asked for the pop-up on its teeth while the chart is folded away: unfold it (the chart takes the request as soon as it is drawn)
  const asked = usePlanChartAsk((a) => a.pending);
  useEffect(() => {
    if (asked && asked.target === 'editor') setOpen(true);
  }, [asked]);

  // The tool's code is loaded when it is needed (it is part of the case's tools, but a template can add it while the case is open).
  const [, setLoaded] = useState(0);
  useEffect(() => {
    if (!visible || toolsLoaded([PLAN_CHART_ID])) return;
    let live = true;
    ensureTools([PLAN_CHART_ID]).then(
      () => live && setLoaded((n) => n + 1),
      (e: unknown) => console.error('the planning chart did not load', e),
    );
    return () => {
      live = false;
    };
  }, [visible]);

  const Editor = visible ? widgetEditor(PLAN_CHART_ID) : undefined;

  // One fold: a header that opens and hides the chart (with the words of what a tap does), and the chart under it. Once the case holds a plan the chart stays: the header is then a plain title.
  return (
    <SectionFold
      level={level}
      open={visible}
      locked={filled}
      onOpenChange={setOpen}
      icon={<Grid2x2Check className="size-5 shrink-0 text-accent-text" aria-hidden />}
      title={t('toothPlan.title')}
      summary={visible ? undefined : t('toothPlan.collapsedHint')}
      toggleWord={{ closed: t('toothPlan.openChart'), open: t('toothPlan.hideChart') }}
      data={{ root: { 'data-plan-chart': visible ? 'open' : 'collapsed' } }}
    >
      {Editor ? (
        <Suspense fallback={<ChartLoading />}>
          <Editor
            value={value}
            onChange={(v) =>
              useEditor.getState().update((d) => {
                d.widgets = { ...(d.widgets ?? {}), [PLAN_CHART_ID]: v };
              }, `widget.${PLAN_CHART_ID}`)
            }
            specialty={c.specialty}
          />
        </Suspense>
      ) : (
        <ChartLoading />
      )}
    </SectionFold>
  );
}

function ChartLoading() {
  const { t } = useTranslation();
  return (
    <div data-plan-chart-loading role="status" aria-live="polite" className="flex items-center gap-3 py-6 text-[13px] text-ink-3">
      <span className="size-5 animate-spin rounded-full border-2 border-line border-t-accent" aria-hidden />
      {t('toothPlan.loading')}
    </div>
  );
}
