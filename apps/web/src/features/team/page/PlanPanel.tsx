import { useTranslation } from 'react-i18next';
import { ClipboardList } from 'lucide-react';
import { ChartFold, JustifyRead, PlanRead, hasPlanRows, showsChart } from '../view/clinical';
import { ChapterEmpty, ChapterTop } from './Chain';
import type { PageData } from './ctx';
import { useChartsCtx } from './chartsCtx';
import { PlanSteps } from './PlanSteps';
import { PlanProblems } from './PlanProblems';

/**
 * Plan, the second chapter: what is going to be done. On top how far the plan covers the problems, then "Problems and their treatment" and the other problems (read only and calm, see `PlanProblems`),
 * then folds: the planning tooth chart ("Planned treatment", which a colleague the lead allowed edits; open on a PC), the treatment plan as the lead wrote it, "Treatment steps, in order" (the stages as
 * columns of numbered steps) and "Why this plan". Every fold is closed on a phone. Only what exists is drawn; a case with nothing yet says so.
 */
export function PlanPanel({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const { c } = data;
  const team = useChartsCtx(data);
  const body = c.body;
  const chart = showsChart(body, 'plan', team);
  const rows = hasPlanRows(body);
  const problems = data.cycle.coverage.rows.length > 0;
  const steps = data.view.journey.stages.some((s) => s.steps.length > 0);
  // a person who may suggest can propose steps for a stage that has none, so the columns are shown to them even before any step exists
  const stepsShown = steps || data.view.canPropose;
  const why = Object.values(body.justify).some((x) => x.trim());
  const nothing = !chart && !problems && !rows && !stepsShown && !why;

  return (
    <div className="flex flex-col gap-5" data-testid="plan-panel">
      <ChapterTop data={data} chapter="plan" />
      {nothing ? (
        <ChapterEmpty testId="plan-empty" icon={<ClipboardList className="size-7" aria-hidden />} title={t('team.page.plan.empty')} body={t('team.page.plan.emptyBody')} />
      ) : (
        <>
          <PlanProblems data={data} team={team} />
          <ChartFold body={body} side="plan" team={team} />
          <PlanRead body={body} sp={c.specialty} />
          {stepsShown && <PlanSteps data={data} />}
          <JustifyRead body={body} />
        </>
      )}
    </div>
  );
}
