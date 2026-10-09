import { useTranslation } from 'react-i18next';
import { ClipboardList } from 'lucide-react';
import { ChartSection, JustifyRead, PlanRead, hasPlanRows, showsChart } from '../view/clinical';
import { ChapterEmpty, ChapterTop } from './Chain';
import type { PageData } from './ctx';
import { useChartsCtx } from './chartsCtx';
import { PlanSteps } from './PlanSteps';
import { ProblemsAndTreatmentSlot } from './ProblemsSlot';

/**
 * Plan, the second chapter: what is going to be done. The planning tooth chart (a colleague the lead allowed edits it), with "Problems and their treatment" beside it from
 * the `xl` width (see `ProblemsAndTreatmentSlot`); under them the treatment plan as the lead wrote it, "Treatment steps, in order" (the stages as columns of numbered steps)
 * and "Why this plan". Only what exists is drawn; a case with no plan yet says so.
 */
export function PlanPanel({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const { c } = data;
  const team = useChartsCtx(data);
  const body = c.body;
  const chart = showsChart(body, 'plan', team);
  const rows = hasPlanRows(body);
  const steps = data.view.journey.stages.some((s) => s.steps.length > 0);
  // a person who may suggest can propose steps for a stage that has none, so the columns are shown to them even before any step exists
  const stepsShown = steps || data.view.canPropose;
  const why = Object.values(body.justify).some((x) => x.trim());
  const nothing = !chart && !rows && !stepsShown && !why;

  return (
    <div className="flex flex-col gap-5" data-testid="plan-panel">
      <ChapterTop data={data} chapter="plan" />
      {nothing ? (
        <ChapterEmpty testId="plan-empty" icon={<ClipboardList className="size-7" aria-hidden />} title={t('team.page.plan.empty')} body={t('team.page.plan.emptyBody')} />
      ) : (
        <>
          <div data-plan-top className="grid gap-5 empty:hidden xl:grid-cols-2 xl:items-start">
            {chart && (
              // the chart sits in half a page from the xl width: it lays out as it does on a phone (see `.chart-stacked` in styles/index.css)
              <div className="chart-stacked min-w-0 xl:only:col-span-2">
                <ChartSection body={body} side="plan" team={team} />
              </div>
            )}
            {/* SLOT: "Problems and their treatment" goes here, between the chart and the plan rows */}
            <ProblemsAndTreatmentSlot data={data} />
          </div>
          <PlanRead body={body} sp={c.specialty} />
          {stepsShown && <PlanSteps data={data} />}
          <JustifyRead body={body} />
        </>
      )}
    </div>
  );
}
