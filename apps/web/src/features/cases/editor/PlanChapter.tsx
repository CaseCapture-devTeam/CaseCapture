import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ClipboardList } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { Button, Card, EmptyState, cx } from '@/ui/primitives';
import type { Lang } from '@/features/specialties/widgets/schema';
import { useAccountPref } from '@/features/prefs/accountPref';
import { PatientPageUpdateBar } from '@/features/patientPage/ui';
import { NUMBERING_SYSTEMS } from '@/features/specialties/widgets/teeth/numbering';
import { askPlanChart, usePlanChartAsk } from '@/features/specialties/widgets/teeth/planChartAsk';
import { POPOVER_QUERY } from '@/features/specialties/widgets/teeth/useChartPopup';
import { applyScrollDelta, findScrollParent, scrollDelta } from '@/ui/scrollStable';
import { toothGroupOf } from '@/features/specialties/widgets/teeth/toothGroups';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import type { CoverageRow } from '../cycle/coverage';
import { ProblemRows } from '../cycle/ProblemRows';
import { problemWords } from '../cycle/problemWords';
import { useCycleView } from '../cycle/useCycleView';
import { ChapterHeader } from './CycleBar';
import { JourneyStep } from './JourneyStep';
import { JustifyStep } from './JustifyStep';
import { PlanChartCard, showsPlanChart } from './PlanChartCard';
import { PlanStep } from './PlanStep';
import { useAutoPlanSteps } from './useAutoPlanSteps';

/**
 * The second chapter of the connected flow: what is going to be done. From the `xl` width the planning chart and "Problems and their treatment" sit side by side; under them
 * the treatment plan as it always was (case type, plan rows), then "Treatment steps, in order" (the journey's stages as columns of steps, with "From your plan" on top), then
 * "Why this plan" (the reasons, folded away while there are none). Choosing a treatment on the chart brings its steps in by itself (see `useAutoPlanSteps`).
 */
export function PlanChapter() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  useAutoPlanSteps();
  const chart = showsPlanChart(sp, c.widgets);

  return (
    <div className="flex flex-col gap-5">
      <ChapterHeader chapter="plan" subtitle={t('cycle.planSub')} />
      <div data-plan-top className={cx('grid gap-5', chart && 'xl:grid-cols-2 xl:items-start')}>
        {chart && (
          // the chart sits in half a page: it lays out as it does on a phone (see `.chart-stacked` in styles/index.css)
          <div className="chart-stacked flex min-w-0 flex-col gap-4">
            <PlanChartCard />
            <PatientPageUpdateBar />
          </div>
        )}
        <ProblemsAndTreatment chart={chart} />
      </div>
      <section aria-labelledby="treatment-plan-title" data-treatment-plan className="flex flex-col gap-3">
        <h3 id="treatment-plan-title" className="text-[16px] font-bold text-ink">
          {t('cycle.treatmentPlanTitle')}
        </h3>
        <PlanStep embedded />
      </section>
      <Card as="section" aria-labelledby="treatment-steps-title" data-treatment-steps className="flex flex-col gap-4 p-4 sm:p-5">
        <div>
          <h3 id="treatment-steps-title" className="text-[16px] font-bold text-ink">
            {t('cycle.stepsTitle')}
          </h3>
          <p className="mt-0.5 text-[13px] text-ink-3">{t('cycle.stepsHint')}</p>
        </div>
        <JourneyStep mode="plan" />
      </Card>
      <WhyThisPlan />
    </div>
  );
}

/**
 * Nothing moves under the finger. On a phone or a tablet the pop-up is a sheet over the page and the planning chart sits ABOVE the list of problems: when the chart
 * unfolds or finishes loading for a request, everything under it is pushed down. The row that was tapped is kept exactly where it was (the page is scrolled by what
 * the chart grew), so when the sheet closes the dentist is still looking at the same problem. From the popover width the chart scrolls itself into view instead.
 */
function keepRowSteady(rowId: string): void {
  if (typeof matchMedia !== 'function' || typeof ResizeObserver !== 'function' || matchMedia(POPOVER_QUERY).matches) return;
  const find = () => [...document.querySelectorAll<HTMLElement>('[data-problem-row]')].find((r) => r.dataset.problemRow === rowId);
  const row = find();
  const above = document.querySelector<HTMLElement>('[data-plan-top] .chart-stacked');
  if (!row || !above) return;
  const top = row.getBoundingClientRect().top;
  const watch = new ResizeObserver(() => {
    const now = find();
    if (now) applyScrollDelta(findScrollParent(now), scrollDelta(top, now.getBoundingClientRect().top, { max: 4000 }));
  });
  watch.observe(above);
  // long enough for the chart's own code to arrive on a slow connection the first time
  window.setTimeout(() => watch.disconnect(), 6000);
}

function ProblemsAndTreatment({ chart }: { chart: boolean }) {
  const { t, i18n } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const view = useCycleView();
  const [pref] = useAccountPref('toothNumbering');
  const titleId = useId();
  // the numbering and the dentition the planning chart draws: the words of a row ("Full mouth", "18, 17, 16 …") and the teeth a button selects follow them
  const ctx = planChartContext(c.widgets, parseToothPlan(c.widgets?.teethPlan), pref && NUMBERING_SYSTEMS.includes(pref) ? pref : 'FDI', c.specialty === 'pedo' ? 'mixed' : 'permanent');
  const lang: Lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const words = useMemo(() => problemWords({ t, lang, system: ctx.system, dentition: ctx.dentition }), [t, lang, ctx.system, ctx.dentition]);
  // a request that nobody took (the page was left before the chart was drawn) must not open a pop-up the next time a chart is drawn
  useEffect(() => () => usePlanChartAsk.setState({ pending: null }), []);
  if (!view) return null;
  /** The teeth a button of a row opens the pop-up on: a group (full mouth, an arch, a quarter) as a whole, else the teeth that still need a plan. */
  const planTeeth = (row: CoverageRow): string[] => (toothGroupOf(row.teeth, ctx.dentition) ? row.teeth : row.unplannedTeeth);
  const { rows, planned, toPlan } = view.coverage;
  const linked = rows.filter((r) => r.status);
  const other = rows.filter((r) => !r.status);
  const total = planned + toPlan;

  return (
    <Card as="section" aria-labelledby={titleId} data-problems-treatment className="flex min-w-0 flex-col gap-3 p-4 sm:p-5">
      <div>
        <h3 id={titleId} className="text-[16px] font-bold text-ink">
          {t('cycle.problemsTitle')}
        </h3>
        <p className="mt-0.5 text-[13px] text-ink-3">{t('cycle.problemsHint')}</p>
      </div>
      {rows.length === 0 ? (
        <EmptyState
          icon={<ClipboardList className="size-6" />}
          title={t('cycle.problemsEmpty')}
          action={
            <Link to={`/cases/${c.id}/diagnose`} data-go-diagnose>
              <Button variant="secondary">{t('cycle.problemsEmptyLink')}</Button>
            </Link>
          }
        />
      ) : (
        <>
          {linked.length > 0 && (
            <ProblemRows
              rows={linked}
              words={words}
              {...(chart
                ? {
                    onPlan: (row: CoverageRow, keyboard: boolean) => {
                      keepRowSteady(row.id);
                      askPlanChart(planTeeth(row), { rowId: row.id, keyboard });
                    },
                    onOpenTeeth: (row: CoverageRow, keyboard: boolean) => {
                      keepRowSteady(row.id);
                      askPlanChart(row.teeth, { rowId: row.id, keyboard });
                    },
                  }
                : {})}
            />
          )}
          {other.length > 0 && (
            <div data-other-problems className="flex flex-col gap-1.5">
              <h4 className="text-[12.5px] font-semibold text-ink-3">{t('cycle.otherProblems')}</h4>
              <ul className="flex flex-wrap gap-1.5">
                {other.map((row) => (
                  <li key={row.id} data-problem-row={row.id} data-status="no-teeth" className="rounded-full bg-surface-2 px-3 py-1 text-[13px] font-medium text-ink-2">
                    {row.text}
                  </li>
                ))}
              </ul>
              <p className="text-[12px] text-ink-3">{t('cycle.otherProblemsHint')}</p>
            </div>
          )}
          {total > 0 && (
            <div data-coverage className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line pt-3">
              <span className="text-[13.5px] font-semibold text-ink-2 tnum">{t('cycle.coverage', { done: planned, total })}</span>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={total}
                aria-valuenow={planned}
                aria-label={t('cycle.coverage', { done: planned, total })}
                className="h-1.5 min-w-24 flex-1 overflow-hidden rounded-full bg-surface-3"
              >
                <div className="h-full origin-left rounded-full bg-accent transition-transform duration-200 ease-out motion-reduce:transition-none rtl:origin-right" style={{ transform: `scaleX(${planned / total})` }} />
              </div>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

/** "Why this plan": the reasons for each part of the plan (today's Justification step). Folded away while there are none. */
function WhyThisPlan() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const filled = Object.values(c.justify).some((x) => x.trim());
  const [open, setOpen] = useState(filled);
  const id = useId();
  return (
    <Card as="section" data-why-plan className="p-4 sm:p-5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg text-start outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50"
      >
        <span className="min-w-0">
          <span className="block text-[16px] font-bold text-ink">{t('cycle.why')}</span>
          <span className="block text-[13px] text-ink-3">{t('cycle.whyHint')}</span>
        </span>
        <ChevronDown aria-hidden className={cx('size-5 shrink-0 text-ink-3 transition-transform duration-150', open && 'rotate-180')} />
      </button>
      <div id={id} hidden={!open} className="mt-4">
        {open && <JustifyStep embedded />}
      </div>
    </Card>
  );
}
