import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight, ClipboardList } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { Button, Card, EmptyState, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import type { Lang } from '@/features/specialties/widgets/schema';
import { useAccountPref } from '@/features/prefs/accountPref';
import { PatientPageUpdateBar } from '@/features/patientPage/ui';
import { NUMBERING_SYSTEMS } from '@/features/specialties/widgets/teeth/numbering';
import { askPlanChart, dropOwnEditorAsk } from '@/features/specialties/widgets/teeth/planChartAsk';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { findingIdOfRow, linkAnswer } from '../cycle/answers';
import { locate } from '@/features/specialties/widgets/teeth/planSuggest';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { deriveJourney } from '../journey';
import { reasonCount, treatmentsOn } from '../planTreatments';
import type { CoverageRow } from '../cycle/coverage';
import { keepRowSteady, planTeeth } from '../cycle/askPlan';
import { firstOpenProblem } from '../cycle/nextProblem';
import { foldOfHash, isFoldOpen, requestPlanSection, usePlanFold, type FoldName } from '../cycle/planFold';
import { ProblemRows } from '../cycle/ProblemRows';
import { useEditorWords } from './useEditorWords';
import { problemWords } from '../cycle/problemWords';
import { useCycleView } from '../cycle/useCycleView';
import { useTreatments } from '../cycle/useTreatments';
import { ChapterHeader } from './CycleBar';
import { addMissingStepsNow, changeStepStage, undoIfLast } from './decideActions';
import { useStepGroups } from './StepGroups';
import { JourneyStep } from './JourneyStep';
import { JustifyStep } from './JustifyStep';
import { PlanChartCard, showsPlanChart } from './PlanChartCard';
import { PlanStep } from './PlanStep';

/**
 * The second chapter of the connected flow: what is going to be done. From the `xl` width the planning chart and "Problems and their treatment" sit side by side. Choosing a
 * treatment on the chart decides everything at once (its plan line and its step are written, see the chart's pop-up), so each problem row tells the whole line: the treatment,
 * its step and the stage the step is in, and the reason. Under them three sections (the steps in order, the plan summary for the files, the reasons) fold to ONE line each with a
 * live summary; they are closed by default and remember how the dentist leaves them on this device, and one opens by itself when a link leads into it (`#steps`, `#summary`,
 * `#why`). A case whose specialty has no planning chart keeps the page as it always was, with the sections open.
 */
export function PlanChapter() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const chart = showsPlanChart(sp, c.widgets);
  const { hash } = useLocation();
  // a link that leads into a section opens it (and brings it into view)
  useEffect(() => {
    const name = foldOfHash(hash);
    if (!name || !chart) return;
    requestPlanSection(name);
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.setTimeout(() => document.querySelector(`[data-fold="${name}"]`)?.scrollIntoView?.({ block: 'start', behavior: reduce ? 'auto' : 'smooth' }), 50);
  }, [hash, chart]);

  return (
    <div className="flex flex-col gap-5">
      <ChapterHeader chapter="plan" subtitle={t('cycle.planSub')} />
      {chart && <NextProblemStrip />}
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
      {chart ? <FoldedSections /> : <PlainSections />}
    </div>
  );
}

/** The numbering and dentition the planning chart draws, and the words of a problem row that follow them. */
function usePlanWords() {
  const { t, i18n } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const [pref] = useAccountPref('toothNumbering');
  // the numbering and the dentition the planning chart draws: the words of a row ("Full mouth", "18, 17, 16 …") and the teeth a button selects follow them
  const ctx = planChartContext(c.widgets, parseToothPlan(c.widgets?.teethPlan), pref && NUMBERING_SYSTEMS.includes(pref) ? pref : 'FDI', c.specialty === 'pedo' ? 'mixed' : 'permanent');
  const lang: Lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const words = useMemo(() => problemWords({ t, lang, system: ctx.system, dentition: ctx.dentition }), [t, lang, ctx.system, ctx.dentition]);
  return { ctx, words };
}

/** "N problems still need a treatment · Plan the next one": one button that opens the pop-up on the first problem that is not planned, and takes the dentist through them one by one. */
function NextProblemStrip() {
  const { t } = useTranslation();
  const view = useCycleView();
  const { ctx } = usePlanWords();
  if (!view) return null;
  const count = view.coverage.toPlan;
  const first = firstOpenProblem(view.coverage.rows);
  if (!count || !first) return null;
  return (
    <div data-plan-next role="status" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-accent/30 bg-accent-soft/40 px-4 py-3">
      <p className="min-w-0 text-[14px] text-ink-2">
        <span className="font-bold text-ink">{t('cycle.decide.stripCount', { count })}</span> · {t('cycle.decide.stripHint')}
      </p>
      <Button
        variant="primary"
        icon={<ChevronRight className="size-4 rtl:rotate-180" aria-hidden />}
        data-plan-next-go
        className="min-h-11 max-sm:w-full"
        onClick={(e) => {
          keepRowSteady(first.id);
          askPlanChart(planTeeth(first, ctx.dentition), { rowId: first.id, keyboard: e.detail === 0 });
        }}
      >
        {t('cycle.decide.planNext')}
      </Button>
    </div>
  );
}

function ProblemsAndTreatment({ chart }: { chart: boolean }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const view = useCycleView();
  const treatments = useTreatments();
  const titleId = useId();
  const { ctx, words } = usePlanWords();
  const { sayDerived } = useEditorWords();
  const groups = useStepGroups();
  const tree = useToothTree(c.specialty);
  /** "Scaling also treats this": the plan remembers it as this problem's treatment too (one undoable step). */
  const alsoTreats = (row: CoverageRow, optionId: string) => {
    const finding = findingIdOfRow(row.id);
    if (!finding) return;
    useEditor.getState().update((d) => {
      const plan = parseToothPlan(d.widgets?.teethPlan, tree);
      const next = linkAnswer(plan, finding, optionId);
      if (next !== plan) d.widgets = { ...(d.widgets ?? {}), teethPlan: next };
    });
  };
  // a request that nobody took (the page was left before the chart was drawn) must not open a pop-up the next time a chart is drawn
  useEffect(() => () => dropOwnEditorAsk(), []);
  if (!view) return null;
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
      {groups.dialog}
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
              say={sayDerived}
              {...(chart
                ? {
                    onPlan: (row: CoverageRow, keyboard: boolean) => {
                      keepRowSteady(row.id);
                      askPlanChart(planTeeth(row, ctx.dentition), { rowId: row.id, keyboard });
                    },
                    onAlso: alsoTreats,
                    onOpenTeeth: (row: CoverageRow, keyboard: boolean) => {
                      keepRowSteady(row.id);
                      askPlanChart(row.teeth, { rowId: row.id, keyboard });
                    },
                  }
                : {})}
              {...(chart && treatments
                ? {
                    decided: {
                      treatmentsOf: (row: CoverageRow) => treatmentsOn(treatments.treatments, row.teeth).filter((x) => row.answering.includes(x.item)),
                      stages: treatments.stages,
                      onStage: (step, stageId) => changeStepStage({ stageId: step.stageId, text: step.text }, stageId),
                      stepMenu: (step) => groups.menuFor({ stageId: step.stageId, text: step.text }),
                      onAddStep: (treatment) => {
                        const undo = undoIfLast();
                        const made = addMissingStepsNow(treatments.ctx, [treatment.item]);
                        if (!made.count) return;
                        const stage = treatments.stages.find((s) => s.id === made.stageId)?.title ?? '';
                        toast(t('journey.planSteps.added', { stage }), { tone: 'ok', action: { label: t('common.undo'), run: undo } });
                      },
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
                    <bdi>{sayDerived(row.text)}</bdi>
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

/** The page as it always was, for a specialty with no planning chart: the plan, the steps and the reasons, open. */
function PlainSections() {
  const { t } = useTranslation();
  return (
    <>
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
    </>
  );
}

/** "Why this plan" as it always was: the reasons for each part of the plan, folded away while there are none. */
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

/* ------------------------------ the short page: three sections of one line each ------------------------------ */

function FoldedSections() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const tree = useToothTree(c.specialty);
  const { say } = useEditorWords();
  const stepsView = useMemo(() => deriveJourney(c, sp, { untitled: (n) => t('journey.untitled', { n }) }), [c, sp, t]);

  const stages = stepsView.stages.filter((s) => s.steps.length > 0).length;
  const stepsLine = stepsView.stepsTotal
    ? `${t('cycle.fold.stepsIn', { steps: t('cycle.fold.nSteps', { count: stepsView.stepsTotal }), stages: t('cycle.fold.nStages', { count: stages }) })} · ${t('cycle.fold.stepsHint')}`
    : `${t('cycle.fold.stepsNone')} · ${t('cycle.fold.stepsHint')}`;

  // the plan lines the chart wrote for him that are still in the plan
  const plan = parseToothPlan(c.widgets?.teethPlan, tree);
  const written = Object.values(plan._applied ?? {}).filter((text) => locate(c.plan, text));
  const lineCount = c.plan.reduce((n, row) => n + (row.label.trim() ? row.values.filter((v) => v.trim()).length : 0), 0);
  const summaryLine = written.length
    ? t('cycle.fold.summaryWritten', { lines: written.slice(0, 3).map(say).join(' · ') + (written.length > 3 ? ` ${t('cycle.net.more', { count: written.length - 3 })}` : '') })
    : lineCount
      ? t('cycle.fold.summaryLines', { count: lineCount })
      : `${t('cycle.fold.summaryNone')} · ${t('cycle.fold.summaryHint')}`;

  const { written: reasons, lines } = reasonCount(c);
  const whyLine = !lines ? t('cycle.fold.whyNoLines') : !reasons ? t('cycle.fold.whyNone') : reasons === lines ? t('cycle.fold.whyAll', { count: reasons }) : t('cycle.fold.whyWritten', { count: reasons });

  return (
    <div className="flex flex-col gap-3" data-plan-folds>
      <PlanFold name="steps" title={t('cycle.stepsTitle')} summary={stepsLine} marker="data-treatment-steps">
        <JourneyStep mode="plan" />
      </PlanFold>
      <PlanFold name="summary" title={t('cycle.summaryTitle')} summary={summaryLine} marker="data-treatment-plan" bare>
        <PlanStep embedded />
      </PlanFold>
      <PlanFold name="why" title={t('cycle.why')} summary={whyLine} marker="data-why-plan">
        <JustifyStep embedded />
      </PlanFold>
    </div>
  );
}

/** One of the three sections, folded to a title and one live line. `bare`: its content is cards of its own, so it sits under the header instead of inside it. */
function PlanFold({ name, title, summary, marker, bare, children }: { name: FoldName; title: string; summary: string; marker: string; bare?: boolean; children: ReactNode }) {
  const open = usePlanFold((s) => isFoldOpen(s, name));
  const toggle = usePlanFold((s) => s.toggle);
  const id = useId();
  return (
    <section data-fold={name} data-open={open ? 'true' : 'false'} {...{ [marker]: '' }}>
      <Card className="p-4 sm:p-5">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          data-fold-toggle={name}
          onClick={() => toggle(name)}
          className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg text-start outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50"
        >
          <span className="min-w-0">
            <span className="block text-[16px] font-bold text-ink">{title}</span>
            <span data-fold-summary className="block break-words text-[13px] text-ink-3">
              {summary}
            </span>
          </span>
          <ChevronDown aria-hidden className={cx('size-5 shrink-0 text-ink-3 transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-180')} />
        </button>
        {!bare && open && (
          <div id={id} className="mt-4">
            {children}
          </div>
        )}
      </Card>
      {bare && open && (
        <div id={id} className="mt-3">
          {children}
        </div>
      )}
    </section>
  );
}
