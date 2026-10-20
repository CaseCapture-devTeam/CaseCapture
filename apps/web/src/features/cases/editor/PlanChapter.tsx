import { useEffect, useId, useMemo, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ChevronRight, ClipboardList } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { Button, Card, EmptyState, cx } from '@/ui/primitives';
import { StepFold, StepList, type FoldState } from '@/ui/fold';
import { toast } from '@/ui/overlays';
import { PatientPageUpdateBar } from '@/features/patientPage/ui';
import { ShareUpdateBar } from '@/features/share/ShareUpdateBar';
import { askPlanChart, dropOwnEditorAsk } from '@/features/specialties/widgets/teeth/planChartAsk';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { findingIdOfRow, linkAnswer } from '../cycle/answers';
import { locate } from '@/features/specialties/widgets/teeth/planSuggest';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { deriveJourney } from '../journey';
import { reasonCount, treatmentsOn } from '../planTreatments';
import type { CoverageRow } from '../cycle/coverage';
import { keepRowSteady, planTeeth } from '../cycle/askPlan';
import { firstOpenProblem } from '../cycle/nextProblem';
import { foldOfHash, type FoldName } from '../cycle/planFold';
import { FindingsFold } from '../cycle/FindingsFold';
import { ProblemRows } from '../cycle/ProblemRows';
import { DotsNote } from '../cycle/DotsNote';
import { OtherPlanDialog } from '../cycle/OtherPlanDialog';
import { LinkStepsDialog } from '../cycle/LinkStepsDialog';
import { UnplannedMenu } from '../cycle/UnplannedMenu';
import { targetOf } from '../cycle/otherPlanActions';
import { skipProblemNow } from '../cycle/unplannedActions';
import { OtherProblems } from '../cycle/OtherProblems';
import { useOtherAsk } from '../cycle/useOtherAsk';
import { setKindOnDraft } from '../cycle/problemList';
import { useEditorWords } from './useEditorWords';
import { usePlanWords } from './usePlanWords';
import { useCycleView } from '../cycle/useCycleView';
import { useProblemOrder } from '../cycle/useProblemOrder';
import { useTreatments } from '../cycle/useTreatments';
import { ChapterHeader } from './CycleBar';
import { addMissingStepsNow, changeStepStage, undoIfLast } from './decideActions';
import { useStepGroups } from './StepGroups';
import { JourneyStep } from './JourneyStep';
import { JustifyStep } from './JustifyStep';
import { PlanChartCard, showsPlanChart } from './PlanChartCard';
import { PlanStep } from './PlanStep';

/**
 * The second chapter of the connected flow: what is going to be done, as ONE numbered sequence the dentist follows: 1 choose a treatment for each problem (the planning chart and
 * "Problems and their treatment", side by side from the `xl` width), 2 the treatment steps in order, 3 the plan summary for the files, 4 why this plan (optional). Choosing a treatment on the
 * chart decides everything at once (its plan line and its step are written, see the chart's pop-up), so each problem row tells the whole line: the treatment, its step and the stage the step
 * is in, and the reason. Each part shows its number (a tick once it is done), one live line and where it stands; the first one that is not done is open, and "Next" at the foot of a part opens
 * the following one. A link that leads into a part (`#steps`, `#summary`, `#why`) opens it. A case whose specialty has no planning chart is the same sequence without the first part.
 */
export function PlanChapter() {
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const chart = showsPlanChart(sp, c.widgets);
  const { hash, key } = useLocation();
  // a link that leads into a part opens it (and brings it into view)
  const name = foldOfHash(hash);
  const request = useMemo(() => (name && chart ? { id: name, n: key } : null), [name, key, chart]);

  return (
    <div className="flex flex-col gap-5">
      <ChapterHeader chapter="plan" />
      {chart ? <PlanSteps request={request} /> : <PlainSteps />}
    </div>
  );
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
        <span className="font-bold text-ink">{t('cycle.decide.stripCount', { count })}</span>
      </p>
      <Button
        variant="primary"
        icon={<ChevronRight className="size-4 rtl:rotate-180" aria-hidden />}
        data-plan-next-go
        className="min-h-11 max-sm:w-full"
        onClick={(e) => {
          // a problem that is not tied to a tooth has no chart to ask: its own pop-up opens
          if (!first.status) {
            useOtherAsk.getState().open([first.id]);
            return;
          }
          keepRowSteady(first.id);
          askPlanChart(planTeeth(first, ctx.dentition), { rowId: first.id, keyboard: e.detail === 0 });
        }}
      >
        {t('cycle.decide.planNext')}
      </Button>
    </div>
  );
}

/** `bare`: it sits inside a step already, so it is a plain section (no card of its own). */
function ProblemsAndTreatment({ chart, bare }: { chart: boolean; bare?: boolean }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const view = useCycleView();
  const treatments = useTreatments();
  const titleId = useId();
  const { ctx, words } = usePlanWords();
  const { sayDerived } = useEditorWords();
  const groups = useStepGroups();
  const tree = useToothTree(c.specialty);
  const order = useProblemOrder();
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
  const Root = bare ? BareSection : Card;
  const { rows, planned, toPlan } = view.coverage;
  // only PROBLEMS wait for a treatment; the findings are folded away below, quietly
  const linked = rows.filter((r) => r.kind === 'problem' && r.status);
  const other = rows.filter((r) => r.kind === 'problem' && !r.status);
  const findings = rows.filter((r) => r.kind === 'finding');
  const total = planned + toPlan;
  const makeProblem = (row: CoverageRow) => {
    useEditor.getState().update((d) => setKindOnDraft(d, row.key, 'problem'));
    toast(t('cycle.findings.nowProblem', { text: sayDerived(row.text) }), { action: { label: t('common.undo'), run: () => useEditor.getState().undo() } });
  };

  return (
    <Root as="section" aria-labelledby={titleId} data-problems-treatment className={cx('flex min-w-0 flex-col gap-3', !bare && 'p-4 sm:p-5')}>
      <div>
        {bare ? (
          <h4 id={titleId} className="text-[14.5px] font-bold text-ink">
            {t('cycle.problemsTitle')}
          </h4>
        ) : (
          <h3 id={titleId} className="text-[16px] font-bold text-ink">
            {t('cycle.problemsTitle')}
          </h3>
        )}
      </div>
      <DotsNote show={!!order && order.size > 0} />
      {groups.dialog}
      <OtherPlanDialog />
      <LinkStepsDialog />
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
              order={order}
              menuOf={(row, said) => <UnplannedMenu row={row} said={said} />}
              onUnskip={(row) => void skipProblemNow(targetOf(row), false)}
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
          {other.length > 0 && <OtherProblems rows={other} say={sayDerived} interactive order={order} />}
          <FindingsFold rows={findings} say={sayDerived} onMakeProblem={makeProblem} />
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
    </Root>
  );
}

/** A section with the content of the problems card but no card (a step already frames it). */
function BareSection({ as: As = 'section', className, children, ...rest }: { as?: 'section'; className?: string; children: ReactNode } & Record<string, unknown>) {
  return (
    <As className={className} {...rest}>
      {children}
    </As>
  );
}

/** The word each part's state wears: "Done", how many are left, or "Not started" / "Optional". */
const stateWord = (t: TFunction, state: FoldState, partlyWord?: string, todoWord?: string): string =>
  state === 'done' ? t('fold.state.done') : state === 'partly' ? (partlyWord ?? t('fold.state.partly')) : (todoWord ?? t('fold.state.todo'));

/** The attributes the older tests and links find a part by (`data-fold`, its toggle, its summary line, and a marker of its own). */
const partData = (name: FoldName, marker: string) => ({
  li: { 'data-fold': name, [marker]: '' } as Record<`data-${string}`, string>,
  button: { 'data-fold-toggle': name },
  summary: { 'data-fold-summary': '' },
});

/** What the plan says about itself, in words and numbers: shared by both versions of the page. */
function usePlanFacts() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const tree = useToothTree(c.specialty);
  const { say } = useEditorWords();
  const stepsView = useMemo(() => deriveJourney(c, sp, { untitled: (n) => t('journey.untitled', { n }) }), [c, sp, t]);

  const stages = stepsView.stages.filter((x) => x.steps.length > 0).length;
  const stepsLine = stepsView.stepsTotal
    ? t('cycle.fold.stepsIn', { steps: t('cycle.fold.nSteps', { count: stepsView.stepsTotal }), stages: t('cycle.fold.nStages', { count: stages }) })
    : t('cycle.fold.stepsNone');

  // the plan lines the chart wrote for him that are still in the plan
  const plan = parseToothPlan(c.widgets?.teethPlan, tree);
  const written = Object.values(plan._applied ?? {}).filter((text) => locate(c.plan, text));
  const lineCount = c.plan.reduce((n, row) => n + (row.label.trim() ? row.values.filter((v) => v.trim()).length : 0), 0);
  const summaryLine = written.length
    ? t('cycle.fold.summaryWritten', { lines: written.slice(0, 3).map(say).join(' · ') + (written.length > 3 ? ` ${t('cycle.net.more', { count: written.length - 3 })}` : '') })
    : lineCount
      ? t('cycle.fold.summaryLines', { count: lineCount })
      : t('cycle.fold.summaryNone');

  const { written: reasons, lines } = reasonCount(c);
  const whyLine = !lines ? t('cycle.fold.whyNoLines') : !reasons ? t('cycle.fold.whyNone') : reasons === lines ? t('cycle.fold.whyAll', { count: reasons }) : t('cycle.fold.whyWritten', { count: reasons });

  const stepsState: FoldState = stepsView.stepsTotal > 0 ? 'done' : 'todo';
  const summaryState: FoldState = lineCount > 0 ? 'done' : 'todo';
  const whyState: FoldState = lines > 0 && reasons >= lines ? 'done' : reasons > 0 ? 'partly' : 'todo';
  const whyWord = stateWord(t, whyState, t('fold.count', { done: reasons, total: lines }), t('fold.state.optional'));
  return { t, stepsLine, stepsState, stepsTotal: stepsView.stepsTotal, summaryLine, summaryState, lineCount, whyLine, whyState, whyWord };
}

/** A request to open one part (a link led into it). */
type PartRequest = { id: string; n: number | string } | null;

function PlanSteps({ request }: { request: PartRequest }) {
  const { t, stepsLine, stepsState, stepsTotal, summaryLine, summaryState, lineCount, whyLine, whyState, whyWord } = usePlanFacts();
  const view = useCycleView();
  const navigate = useNavigate();
  const caseId = useEditor((s) => s.c)!.id;
  const planned = view?.coverage.planned ?? 0;
  const toPlan = view?.coverage.toPlan ?? 0;
  const problems = planned + toPlan;
  const chooseState: FoldState = problems > 0 && toPlan === 0 ? 'done' : planned > 0 ? 'partly' : 'todo';
  // The steps and the summary are written by the chart as each treatment is chosen: they only count as done once every problem has its treatment (until then they are "so far").
  const afterChoose = (state: FoldState, held: number): FoldState => (chooseState === 'done' ? state : held > 0 ? 'partly' : 'todo');
  const stepsNow = afterChoose(stepsState, stepsTotal);
  const summaryNow = afterChoose(summaryState, lineCount);
  const chooseLine = problems > 0 ? t('cycle.coverage', { done: planned, total: problems }) : t('cycle.problemsEmpty');
  return (
    <StepList label={t('cycle.planPartsLabel')} progress request={request} onLast={{ label: t('fold.next', { name: t('cycle.track') }), run: () => navigate(`/cases/${caseId}/track`) }} data={{ 'data-plan-folds': '' }}>
      <StepFold
        id="choose"
        title={t('cycle.chooseTitle')}
        summary={chooseLine}
        state={chooseState}
        stateWord={stateWord(t, chooseState, t('fold.left', { count: toPlan }))}
        keepMounted="always"
        data={partData('choose', 'data-plan-choose')}
      >
        <div className="flex flex-col gap-5">
          <NextProblemStrip />
          <div data-plan-top className="grid gap-5 xl:grid-cols-2 xl:items-start">
            {/* the chart sits in half a page: it lays out as it does on a phone (see `.chart-stacked` in styles/index.css) */}
            <div className="chart-stacked flex min-w-0 flex-col gap-4">
              <PlanChartCard level={4} />
              <PatientPageUpdateBar />
              <ShareUpdateBar />
            </div>
            <ProblemsAndTreatment chart bare />
          </div>
        </div>
      </StepFold>
      <StepFold id="steps" title={t('cycle.stepsTitle')} summary={stepsLine} state={stepsNow} stateWord={stateWord(t, stepsNow, t('cycle.fold.stepsSoFar', { count: stepsTotal }))} keepMounted={false} data={partData('steps', 'data-treatment-steps')}>
        <JourneyStep mode="plan" />
      </StepFold>
      <StepFold id="summary" title={t('cycle.summaryTitle')} summary={summaryLine} state={summaryNow} stateWord={stateWord(t, summaryNow, t('cycle.fold.writtenSoFar'))} keepMounted={false} data={partData('summary', 'data-treatment-plan')}>
        <PlanStep embedded />
      </StepFold>
      <StepFold id="why" title={t('cycle.why')} summary={whyLine} state={whyState} stateWord={whyWord} optional keepMounted={false} data={partData('why', 'data-why-plan')}>
        <JustifyStep embedded />
      </StepFold>
    </StepList>
  );
}

/** A specialty with no planning chart: the problems with their coverage, then the same numbered parts (the plan, the steps, the reasons), the forms kept in the page. */
function PlainSteps() {
  const { t, stepsLine, stepsState, summaryLine, summaryState, whyLine, whyState, whyWord } = usePlanFacts();
  return (
    <>
      <div data-plan-top className="grid gap-5">
        <ProblemsAndTreatment chart={false} />
      </div>
      <StepList label={t('cycle.planPartsLabel')} progress>
        <StepFold id="plan" title={t('cycle.treatmentPlanTitle')} summary={summaryLine} state={summaryState} stateWord={stateWord(t, summaryState)} keepMounted="always" data={{ li: { 'data-treatment-plan': '' } }}>
          <PlanStep embedded />
        </StepFold>
        <StepFold id="steps" title={t('cycle.stepsTitle')} summary={stepsLine} state={stepsState} stateWord={stateWord(t, stepsState)} keepMounted="always" data={{ li: { 'data-treatment-steps': '' } }}>
          <JourneyStep mode="plan" />
        </StepFold>
        <StepFold id="why" title={t('cycle.why')} summary={whyLine} state={whyState} stateWord={whyWord} optional keepMounted={false} data={{ li: { 'data-why-plan': '' } }}>
          <JustifyStep embedded />
        </StepFold>
      </StepList>
    </>
  );
}
