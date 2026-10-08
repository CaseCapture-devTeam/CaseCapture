import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, ChevronDown, ClipboardList, Plus, TriangleAlert } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { Button, Card, EmptyState, cx } from '@/ui/primitives';
import { useAccountPref } from '@/features/prefs/accountPref';
import { PatientPageUpdateBar } from '@/features/patientPage/ui';
import { NUMBERING_SYSTEMS, toothText } from '@/features/specialties/widgets/teeth/numbering';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import type { CoverageRow } from '../cycle/coverage';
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

/** Scroll to the planning chart (opening it when it is folded away). The chart's own selection cannot be reached from here, so the row says which teeth to tap. */
function goToPlanChart(): void {
  document.querySelector<HTMLElement>('[data-plan-chart="collapsed"] button')?.click();
  window.setTimeout(() => {
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.querySelector<HTMLElement>('[data-plan-chart]')?.scrollIntoView?.({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  }, 60);
}

function ProblemsAndTreatment({ chart }: { chart: boolean }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const view = useCycleView();
  const [pref] = useAccountPref('toothNumbering');
  const [asked, setAsked] = useState<string | null>(null);
  const titleId = useId();
  if (!view) return null;
  const system = planChartContext(c.widgets, parseToothPlan(c.widgets?.teethPlan), pref && NUMBERING_SYSTEMS.includes(pref) ? pref : 'FDI').system;
  const numbered = (teeth: readonly string[]) => `⁦${teeth.map((f) => toothText(f, system)).join(', ')}⁩`;
  const badge = (teeth: readonly string[]) => `⁦${teeth.slice(0, 3).map((f) => toothText(f, system)).join(', ')}${teeth.length > 3 ? ' …' : ''}⁩`;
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
            <ul className="flex flex-col gap-2">
              {linked.map((row) => (
                <ProblemRow key={row.id} row={row} badge={badge} numbered={numbered} chart={chart} asked={asked === row.id} onAsk={() => { setAsked(row.id); goToPlanChart(); }} />
              ))}
            </ul>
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

/**
 * One problem on a tooth: its tooth badge, the problem, an arrow and the treatments planned for it with how many steps they bring. A problem whose teeth are not all planned
 * is a warning row (words and an icon, not only a colour) with the usual choice and a button that takes the dentist to the planning chart.
 */
function ProblemRow({ row, badge, numbered, chart, asked, onAsk }: { row: CoverageRow; badge: (teeth: readonly string[]) => string; numbered: (teeth: readonly string[]) => string; chart: boolean; asked: boolean; onAsk: () => void }) {
  const { t } = useTranslation();
  const open = row.status === 'none' || row.status === 'partly';
  // the badge already says which teeth: the words keep only the problem ("Caries · deep: 16, 26" reads "Caries · deep")
  const label = row.status ? row.text.replace(/:\s[^:]*$/, '') : row.text;
  return (
    <li data-problem-row={row.id} data-status={row.status ?? 'no-teeth'} className={cx('flex flex-col gap-2 rounded-xl border p-3', open ? 'border-warn/40 bg-warn-soft' : 'border-line bg-surface')}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span data-problem-teeth dir="ltr" className="inline-flex shrink-0 items-center rounded-md bg-surface-2 px-2 py-0.5 text-[13px] font-semibold tabular-nums text-ink-2">
          {badge(row.teeth)}
        </span>
        <span className="min-w-0 flex-1 basis-32 break-words text-[14px] font-semibold text-ink">{label}</span>
        <ArrowRight aria-hidden className="size-4 shrink-0 text-ink-3 rtl:rotate-180 max-sm:hidden" />
        {row.status === 'planned' && (
          <>
            <ul data-treatments className="flex min-w-0 flex-wrap gap-1.5 max-sm:basis-full">
              {row.treatments.map((x) => (
                <li key={x} className="rounded-full bg-accent px-3 py-1 text-[13px] font-semibold text-on-accent">
                  {x}
                </li>
              ))}
            </ul>
            <span data-problem-steps className="shrink-0 text-[12.5px] text-ink-3 tnum max-sm:basis-full">
              {t('cycle.stepsCount', { count: row.steps })}
            </span>
          </>
        )}
        {open && (
          <p data-not-planned className="flex min-w-0 items-center gap-1.5 text-[13.5px] font-semibold text-warn">
            <TriangleAlert className="size-4 shrink-0" aria-hidden />
            <span>{row.status === 'partly' ? t('cycle.partlyPlanned', { teeth: numbered(row.unplannedTeeth) }) : t('cycle.notPlanned')}</span>
          </p>
        )}
      </div>
      {open && (
        <div className="flex flex-col items-start gap-1.5">
          {row.treatments.length > 0 && (
            <ul data-treatments className="flex flex-wrap gap-1.5">
              {row.treatments.map((x) => (
                <li key={x} className="rounded-full bg-accent px-3 py-1 text-[13px] font-semibold text-on-accent">
                  {x}
                </li>
              ))}
            </ul>
          )}
          {chart && (
            <Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} className="min-h-11" data-plan-it onClick={onAsk}>
              {t('cycle.planIt')}
            </Button>
          )}
          {row.suggested && <p className="text-[12.5px] text-ink-3">{t('cycle.usualChoice', { treatment: row.suggested.label })}</p>}
          {asked && (
            <p role="status" className="text-[12.5px] font-medium text-ink-2">
              {t('cycle.planItHint', { teeth: numbered(row.unplannedTeeth) })}
            </p>
          )}
        </div>
      )}
    </li>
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
