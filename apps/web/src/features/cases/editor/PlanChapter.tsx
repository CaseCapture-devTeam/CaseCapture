import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Check, ChevronLeft, ChevronRight, ClipboardList } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { Button, Card, EmptyState, cx } from '@/ui/primitives';
import { readProtoCalm, readTry } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';
import { StepFold, StepList, type FoldState } from '@/ui/fold';
import { toast } from '@/ui/overlays';
import { PatientPageUpdateBar } from '@/features/patientPage/ui';
import { ShareUpdateBar } from '@/features/share/ShareUpdateBar';
import { askPlanChart, dropOwnEditorAsk } from '@/features/specialties/widgets/teeth/planChartAsk';
import { PopupOnlyContext } from '@/features/specialties/widgets/teeth/popupOnly';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { findingIdOfRow, linkAnswer } from '../cycle/answers';
import { locate } from '@/features/specialties/widgets/teeth/planSuggest';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { deriveJourney, isGrouped } from '../journey';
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
import { otherSuggestions, samePick, suggestForMany } from '../cycle/otherPlan';
import { parseOrthoGrowth } from '../orthoGrowth';
import { useLearning } from '@/features/learning/engine';
import { MAIN_FIRST_SPECIALTIES, MainTreatment } from './MainTreatment';
import { skipProblemNow } from '../cycle/unplannedActions';
import { OtherProblems } from '../cycle/OtherProblems';
import { acceptUsualNow, chartHowOf } from '../cycle/toothForProblem';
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
  if (!count || !first || readTry(6) || readTry(8)) return null;
  return (
    <div data-plan-next role="status" className={cx('flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl px-4 py-3', readProtoCalm() ? 'border border-line bg-surface' : 'border border-accent/30 bg-accent-soft/40')}>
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
  const { t, i18n } = useTranslation();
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
  // PROTOTYPE option B (?try=7): problems on teeth that still wait come first, the planned ones fold away, and the problems not on a tooth are their own group
  const listB = readTry(7);
  const linkedOpen = linked.filter((r) => (r.status === 'none' || r.status === 'partly') && !r.skipped);
  const linkedDone = linked.filter((r) => !linkedOpen.includes(r));
  // PROTOTYPE option A (?try=6): the card above is the page; the whole list waits under one line
  const wrapList = (node: ReactNode) =>
    readTry(6) ? (
      <details data-all-problems className="rounded-xl border border-line bg-surface p-3">
        <summary className="min-h-11 cursor-pointer py-2.5 text-[14px] font-semibold text-ink-2">{pt(`See all problems (${linked.length})`, `عرض كل المشكلات (${linked.length})`)}</summary>
        <div className="mt-2">{node}</div>
      </details>
    ) : (
      node
    );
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
      {!readProtoCalm() && <DotsNote show={!!order && order.size > 0} />}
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
          {readTry(6) && (
            <OneAtATime
              rows={rows}
              planned={planned}
              total={total}
              badge={(row) => words.badge(row.teeth).text}
              say={sayDerived}
              onPlan={(row) => {
                keepRowSteady(row.id);
                askPlanChart(planTeeth(row, ctx.dentition), { rowId: row.id, keyboard: false });
              }}
              onAccept={(row) => void acceptUsualNow(row, chartHowOf(c, i18n.language === 'ar' ? 'ar' : 'en'))}
              onSkip={(row) => void skipProblemNow(targetOf(row), true)}
              onOther={(row) => useOtherAsk.getState().open([row.id])}
            />
          )}
          {listB && linked.length > 0 && (
            <h5 className="mt-1 text-[14px] font-bold text-ink" data-group-teeth>
              {pt('Problems on teeth', 'مشكلات على الأسنان')} · {linkedOpen.length ? pt(`${linkedOpen.length} to plan`, `${linkedOpen.length} في انتظار الخطة`) : pt('all planned', 'كلها لها خطة')}
            </h5>
          )}
          {(listB ? linkedOpen : linked).length > 0 && wrapList(
            <ProblemRows
              rows={listB ? linkedOpen : linked}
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
                    ...(readTry(4) ? { onAccept: (row: CoverageRow) => void acceptUsualNow(row, chartHowOf(c, i18n.language === 'ar' ? 'ar' : 'en')) } : {}),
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
          {listB && linkedDone.length > 0 && (
            // PROTOTYPE option B: what is planned waits under one line, so the page shows only what still needs a decision
            <details data-planned-fold className="rounded-xl border border-line bg-surface p-3">
              <summary className="min-h-11 cursor-pointer py-2.5 text-[14px] font-semibold text-ink-2">{pt('Planned already', 'لها خطة بالفعل')} · {linkedDone.length}</summary>
              <div className="mt-2">
                <ProblemRows
                  rows={linkedDone}
                  words={words}
                  say={sayDerived}
                  order={order}
                  onOpenTeeth={(row, keyboard) => {
                    keepRowSteady(row.id);
                    askPlanChart(row.teeth, { rowId: row.id, keyboard });
                  }}
                />
              </div>
            </details>
          )}
          {listB && other.length > 0 && (
            <p className="mt-2 border-t border-line pt-3 text-[12.5px] text-ink-3" data-group-other>
              {pt('Below: problems that are not on a tooth (skeletal, soft tissue, X-ray). Each gets its own treatment.', 'بالأسفل: مشكلات ليست على سن (هيكلية أو أنسجة رخوة أو من الأشعة). لكل منها علاجها الخاص.')}
            </p>
          )}
          {other.length > 0 &&
            (listB ? (
              <OtherProblems rows={other} say={sayDerived} interactive order={order} />
            ) : readProtoCalm() ? (
              // PROTOTYPE (simple Plan): problems that are not on a tooth (skeletal, lips, X-ray readings) can be many; they wait under one line instead of filling the page
              <details data-other-fold className="rounded-xl border border-line bg-surface p-3">
                <summary className="min-h-11 cursor-pointer py-2.5 text-[14px] font-semibold text-ink-2">{pt(`Other problems, not on a tooth: ${other.length} (tap to plan them)`, `مشكلات أخرى ليست على سن: ${other.length} (اضغط لوضع خطتها)`)}</summary>
                <div className="mt-2">
                  <OtherProblems rows={other} say={sayDerived} interactive order={order} />
                </div>
              </details>
            ) : (
              <OtherProblems rows={other} say={sayDerived} interactive order={order} />
            ))}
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

/**
 * PROTOTYPE (guided Plan): the Plan tab walks the dentist through the problems ONE at a time, like steps. On top: "4 of 26 planned" with a bar and a small "Next" chip.
 * Then one card, the problem in focus, told in full: what it is, where (teeth or the record it came from), and what to do: the usual treatment in one tap, a treatment
 * already planned on these teeth that treats it too (a connected plan: braces that answer crowding also answer the rotated tooth), "Choose" (the teeth chart opens in a
 * sheet on its teeth; a problem not on a tooth opens its own pop-up), "Not treating this" or "Later". When the problem gets its treatment the card moves to the next one
 * by itself. Every problem is also in "All problems" under the card, to jump to any of them. Nothing is written until a button is tapped.
 */
function GuidedPlan() {
  const c = useEditor((s) => s.c)!;
  const view = useCycleView();
  const { ctx, words } = usePlanWords();
  const { sayDerived } = useEditorWords();
  const { i18n } = useTranslation();
  const tree = useToothTree(c.specialty);
  const [chartFor, setChartFor] = useState<string | null>(null);
  const popupOnly = useMemo(() => ({ onClosed: () => setChartFor(null) }), []);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [later, setLater] = useState<string[]>([]);
  const learning = useLearning();
  const [learned] = useState(() => ({ items: learning.items, pairs: learning.pairs }));
  // PROTOTYPE: the problems the main treatment treats (or "none"), kept for this tab; `mainEdit` opens the card again to change it
  const [mainSaved, setMainSaved] = useState<MainSaved>(() => {
    try {
      const v = window.sessionStorage.getItem(`main-tx|${c.id}`);
      if (v === 'none') return 'none';
      const parsed = v ? (JSON.parse(v) as unknown) : null;
      return parsed && typeof parsed === 'object' && Array.isArray((parsed as { ids?: unknown }).ids) ? (parsed as { ids: string[] }) : null;
    } catch {
      return null;
    }
  });
  const [mainEdit, setMainEdit] = useState(false);
  const mainSeen = useRef(false);
  const [mainFirstDone, setMainFirstDone] = useState(() => {
    try {
      return window.sessionStorage.getItem(`main-tx-done|${c.id}`) === '1';
    } catch {
      return false;
    }
  });
  const saveMain = (v: Exclude<MainSaved, null>) => {
    try {
      window.sessionStorage.setItem(`main-tx|${c.id}`, v === 'none' ? 'none' : JSON.stringify(v));
    } catch {
      /* private window: kept until the page is left */
    }
    setMainSaved(v);
    setMainEdit(false);
  };
  const rows = view?.coverage.rows ?? [];
  const all = rows.filter((r) => r.kind === 'problem');
  const labels = (r: CoverageRow) => [...r.treatments, ...(r.otherPlans ?? []).map((p) => p.value)];
  const isDone = (r: CoverageRow) => !!r.skipped || (r.status ? r.status === 'planned' : labels(r).length > 0);
  // problems on a tooth first (the chart's), then the others; the ones put off with "Later" go to the end
  const open = [...all.filter((r) => r.status && !isDone(r)), ...all.filter((r) => !r.status && !isDone(r))];
  const todo = [...open.filter((r) => !later.includes(r.id)), ...open.filter((r) => later.includes(r.id))];
  const done = all.filter(isDone);
  const focus = all.find((r) => r.id === focusId) ?? todo[0];
  // the problem in focus got its treatment: move on to the next one by itself
  const doneKey = done.map((r) => r.id).join('|');
  const wasDone = useRef<string>(doneKey);
  useEffect(() => {
    const before = new Set(wasDone.current.split('|'));
    wasDone.current = doneKey;
    if (focus && !before.has(focus.id) && doneKey.split('|').includes(focus.id)) setFocusId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doneKey]);
  if (!view) return null;

  const nameOf = (r: CoverageRow) => {
    const w = sayDerived(r.text);
    return r.status ? w.replace(/:\s[^:]*$/, '') : w;
  };
  const choose = (r: CoverageRow) => {
    if (!r.status) return useOtherAsk.getState().open([r.id]);
    setChartFor(nameOf(r));
    askPlanChart(planTeeth(r, ctx.dentition), { rowId: r.id, keyboard: false });
  };
  const accept = (r: CoverageRow) => void acceptUsualNow(r, chartHowOf(c, i18n.language === 'ar' ? 'ar' : 'en'));
  /** A treatment already planned on these teeth for another problem treats this one too (one undoable step). */
  const alsoTreats = (r: CoverageRow, optionId: string) => {
    const finding = findingIdOfRow(r.id);
    if (!finding) return;
    useEditor.getState().update((d) => {
      const plan = parseToothPlan(d.widgets?.teethPlan, tree);
      const next = linkAnswer(plan, finding, optionId);
      if (next !== plan) d.widgets = { ...(d.widgets ?? {}), teethPlan: next };
    });
  };
  const goNext = () => {
    const i = focus ? todo.findIndex((r) => r.id === focus.id) : -1;
    const next = todo[(i + 1) % Math.max(1, todo.length)];
    if (next) setFocusId(next.id);
  };
  const where = (r: CoverageRow) => (r.status ? (words.badge(r.teeth).full ?? words.badge(r.teeth).text) : r.column ? `${r.column} · ${pt('not on a tooth', 'ليست على سن')}` : pt('Not on a tooth', 'ليست على سن'));
  const position = focus ? all.findIndex((r) => r.id === focus.id) + 1 : 0;
  // the main-treatment choices: treatments the rules (and his habits) suggest for SEVERAL of the open problems, the ones that answer the most first
  const sp = getSpecialty(c.specialty);
  const growth = parseOrthoGrowth(c.orthoGrowth)?.v;
  const refOf = (r: CoverageRow) => ({ text: r.text, keys: [r.key, ...(r.alsoKeys ?? [])] });
  const savedIds = mainSaved && mainSaved !== 'none' ? mainSaved.ids.filter((id) => all.some((r) => r.id === id)) : null;
  // the problems usually treated together: the ones the treatment that answers most of the open problems would treat (a helper such as anchorage or elastics is not a main treatment)
  const together: string[] = (() => {
    const helper = /anchorage|mechanic|elastic|retention|retainer/i;
    const helperValue = /retraction|en-masse|miniscrew|\btad\b|ipr|stripping/i;
    // the clinical rules only: his habits must not tie problems together (one tap on "Increase VD" for every problem would make it "treat" all of them next time)
    const rulesOnly = { items: new Map(), pairs: new Map() } as unknown as typeof learned;
    const best = suggestForMany(sp, open.map(refOf), rulesOnly, growth).find((s) => s.answers >= 2 && !helper.test(s.row) && !helperValue.test(s.value));
    return best ? open.filter((r) => otherSuggestions(sp, refOf(r), rulesOnly, growth).some((x) => samePick(x, best))).map((r) => r.id) : [];
  })();
  // once the card has shown it stays until he says Done or "one by one" (choosing treatments in it plans problems, which must not make it vanish under his finger)
  // the START of planning a bigger case: the main treatment is the page until he finishes it (then it folds under the problem card); kept for this tab
  // the specialties of big treatments (orthodontics, full-mouth rehab, implants...) start with it when 3 or more problems wait; others only when the rules group 2 or more problems
  const wantsMain = !mainFirstDone && open.length >= 3 && (MAIN_FIRST_SPECIALTIES.has(sp.id.split('~')[0] ?? '') || together.length >= 2);
  if (wantsMain) mainSeen.current = true;
  const mainFirst = !mainFirstDone && (mainSeen.current || wantsMain);
  /** The case's plan already has this treatment as a line (the main treatment before any problem is ticked). */
  const inPlan = (p: Pick2) => c.plan.some((r) => r.label.trim().toLowerCase() === p.row.trim().toLowerCase() && r.values.some((v) => v.trim().toLowerCase() === p.value.trim().toLowerCase()));
  const finishMainFirst = () => {
    try {
      window.sessionStorage.setItem(`main-tx-done|${c.id}`, '1');
    } catch {
      /* private window */
    }
    setMainFirstDone(true);
    setFocusId(null);
  };
  void mainEdit;
  const focusDone = focus ? isDone(focus) : false;

  return (
    <div data-guided-plan className="flex flex-col gap-4">
      {/* progress, with the small Next chip beside it */}
      {all.length > 0 && <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-semibold text-ink-2 tnum">
            {pt(`${done.length} of ${all.length} problems planned`, `${done.length} من ${all.length} مشكلة لها خطة`)}
          </p>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
            <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${all.length ? (done.length / all.length) * 100 : 0}%` }} />
          </div>
        </div>
        {position > 1 && (
          <button type="button" onClick={() => setFocusId(all[position - 2]!.id)} data-guided-back className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-ink-2 hover:border-accent">
            <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden /> {pt('Back', 'السابق')}
          </button>
        )}
        {todo.length > 1 && (
          <button type="button" onClick={goNext} data-guided-next className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-accent-text hover:border-accent">
            {pt('Next', 'التالي')} <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
          </button>
        )}
      </div>}

      {/* the one problem in focus, told in full */}
      {mainFirst ? (
        <MainTreatment first onFinish={finishMainFirst} sp={sp} all={all} open={open} together={together} learned={learned} growth={growth} savedIds={savedIds} nameOf={nameOf} inPlan={inPlan} onIds={(ids) => saveMain({ ids })} />
      ) : focus ? (
        <section data-guided-focus aria-label={nameOf(focus)} className="flex flex-col gap-3 rounded-2xl border-2 border-accent/40 bg-surface p-4">
          <p className="text-[12.5px] font-semibold text-ink-3">
            {pt(`Problem ${position} of ${all.length}`, `المشكلة ${position} من ${all.length}`)}
          </p>
          <div>
            <h4 className="break-words text-[18px] font-bold leading-snug text-ink">{nameOf(focus)}</h4>
            <p className="mt-0.5 text-[13px] text-ink-3" dir="auto">
              {where(focus)}
            </p>
          </div>
          {focusDone ? (
            <>
              <p className="rounded-xl bg-ok-soft px-3 py-2.5 text-[14px] font-semibold text-ok">{focus.skipped ? pt('Not treating this', 'لن يتم علاجها') : `${pt('Planned', 'الخطة')}: ${labels(focus).join(' · ')}`}</p>
              <div className="flex flex-wrap gap-2">
                {todo.length > 0 && (
                  <Button variant="primary" className="min-h-11" onClick={() => setFocusId(todo[0]!.id)}>
                    {pt('Next problem', 'المشكلة التالية')}
                  </Button>
                )}
                <Button variant="ghost" className="min-h-11" onClick={() => (focus.skipped ? void skipProblemNow(targetOf(focus), false) : choose(focus))}>
                  {focus.skipped ? pt('Plan it after all', 'وضع خطة لها') : pt('Change', 'تغيير')}
                </Button>
              </div>
            </>
          ) : (
            <>
              {/* a connected plan: a treatment already chosen on these teeth (for crowding, say) that treats this problem too */}
              {focus.offers.length > 0 && (
                <div className="flex flex-col gap-2">
                  <p className="text-[13px] text-ink-2">{pt('Already planned on these teeth. Does it treat this too?', 'يوجد علاج مخطط على هذه الأسنان. هل يعالج هذه المشكلة أيضا؟')}</p>
                  {focus.offers.map((o) => (
                    <Button key={o.id} variant="primary" className="h-auto min-h-11 w-full whitespace-normal py-2.5" icon={<Check className="size-4" />} onClick={() => alsoTreats(focus, o.id)}>
                      {pt(`Yes, ${o.label} treats it`, `نعم، ${o.label} يعالجها`)}
                    </Button>
                  ))}
                </div>
              )}
              {focus.status && focus.suggested && (
                <div className="flex flex-col gap-2">
                  <p className="text-[13px] text-ink-2">{pt('Usual treatment', 'العلاج المعتاد')}</p>
                  <Button variant={focus.offers.length ? 'secondary' : 'primary'} size="lg" className="h-auto min-h-12 w-full whitespace-normal py-2.5" icon={<Check className="size-4" />} onClick={() => accept(focus)}>
                    {focus.suggested.label}
                  </Button>
                </div>
              )}
              <Button variant={focus.status && (focus.suggested || focus.offers.length) ? 'secondary' : 'primary'} size="lg" className="min-h-12 w-full" onClick={() => choose(focus)}>
                {focus.status && (focus.suggested || focus.offers.length) ? pt('Choose another treatment', 'اختر علاجا آخر') : pt('Choose a treatment', 'اختر العلاج')}
              </Button>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button variant="ghost" size="sm" className="min-h-11" onClick={() => void skipProblemNow(targetOf(focus), true)}>
                  {pt('Not treating this', 'لن يتم علاجها')}
                </Button>
                {todo.length > 1 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="min-h-11"
                    onClick={() => {
                      setLater((l) => [...l.filter((x) => x !== focus.id), focus.id]);
                      goNext();
                    }}
                  >
                    {pt('Later', 'لاحقا')}
                  </Button>
                )}
              </div>
            </>
          )}
        </section>
      ) : all.length === 0 ? (
        // nothing recorded yet: never "every problem has its treatment" for a plan with no problems
        <p data-plan-no-problems className="rounded-xl bg-surface-2 px-3 py-2.5 text-[14px] font-semibold text-ink-2">
          {pt('No problems yet. Record them in ', 'لا توجد مشكلات بعد. سجلها أولا في ')}
          <Link to={`/cases/${c.id}/diagnose`} className="text-accent-text underline underline-offset-2">
            {pt('Diagnosis', 'التشخيص')}
          </Link>
          {pt(' first.', '.')}
        </p>
      ) : (
        <p className="rounded-xl bg-ok-soft px-3 py-2.5 text-[14px] font-semibold text-ok">{pt('Every problem has its treatment. The steps are in Track.', 'كل مشكلة لها علاجها. الخطوات في صفحة المتابعة.')}</p>
      )}

      {/* the main treatment of the case (appliance, extractions, retention...), as a few short questions, under the problem card */}
      {!mainFirst && <MainTreatment sp={sp} all={all} open={open} together={together} learned={learned} growth={growth} savedIds={savedIds} nameOf={nameOf} inPlan={inPlan} onIds={(ids) => saveMain({ ids })} />}

      {/* every problem, to jump to any of them */}
      {all.length > 0 && <details data-guided-all className="rounded-xl border border-line bg-surface px-3">
        <summary className="min-h-11 cursor-pointer py-3 text-[14px] font-semibold text-ink-2">{pt('All problems', 'كل المشكلات')} · {all.length}</summary>
        <ul className="pb-2">
          {[...todo, ...done].map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => setFocusId(r.id)}
                aria-current={focus?.id === r.id || undefined}
                className={cx('flex min-h-11 w-full items-center gap-2 border-b border-line py-2 text-start last:border-b-0', focus?.id === r.id && 'font-bold')}
              >
                <span aria-hidden className={cx('size-2.5 shrink-0 rounded-full', isDone(r) ? 'bg-ok' : 'bg-warn')} />
                <span className="min-w-0 flex-1 break-words text-[14px] text-ink">{nameOf(r)}</span>
                <span className="shrink-0 text-[12.5px] text-ink-3">{isDone(r) ? (r.skipped ? pt('Not treating', 'لن يتم علاجها') : pt('Planned', 'لها خطة')) : pt('To plan', 'في انتظار الخطة')}</span>
              </button>
            </li>
          ))}
        </ul>
      </details>}

      {/* "Choose" on a problem on teeth: ONLY the treatment pop-up opens, on that problem's teeth (they were chosen in Diagnose). The chart that owns the
          pop-up is kept out of sight; when the pop-up closes, it goes away. */}
      {chartFor !== null && (
        <PopupOnlyContext.Provider value={popupOnly}>
          <div hidden data-guided-chart>
            <PlanChartCard level={4} />
          </div>
        </PopupOnlyContext.Provider>
      )}
      <OtherPlanDialog />
    </div>
  );
}

type Pick2 = { row: string; value: string };

type MainSaved = { ids: string[] } | 'none' | null;

/**
 * PROTOTYPE option A (?try=6): ONE problem at a time. A card with the problem, the usual treatment as one big button, "Choose another", "Not treating this" and "Later"; it moves to the next
 * problem by itself, with "3 of 18" as progress. Nothing is written until a button is tapped.
 */
function OneAtATime({ rows, planned, total, badge, say, onPlan, onAccept, onSkip, onOther }: { rows: readonly CoverageRow[]; planned: number; total: number; badge: (row: CoverageRow) => string; say: (text: string) => string; onPlan: (row: CoverageRow) => void; onAccept: (row: CoverageRow) => void; onSkip: (row: CoverageRow) => void; onOther: (row: CoverageRow) => void }) {
  useTranslation(); // re-render on a language change (the words below follow it)
  const [later, setLater] = useState<string[]>([]);
  const waiting = rows.filter((r) => firstOpenProblem([r]));
  const open = [...waiting.filter((r) => r.status), ...waiting.filter((r) => !r.status)]; // problems on a tooth first
  const row = open.find((r) => !later.includes(r.id)) ?? open[0];
  if (!row) {
    if (total === 0) return null;
    return (
      <div data-one-done className="rounded-2xl border border-ok/30 bg-ok-soft p-4 text-[15px] font-semibold text-ok">
        {pt('Every problem has its treatment. The steps are in Track.', 'كل مشكلة لها علاجها. الخطوات في صفحة المتابعة.')}
      </div>
    );
  }
  const written = say(row.text);
  const name = row.status ? written.replace(/:\s[^:]*$/, '') : written;
  const tooth = row.status ? badge(row) : '';
  const done = Math.min(total, planned + 1);
  return (
    <div data-one-at-a-time className="flex flex-col gap-3 rounded-2xl border-2 border-accent/40 bg-surface p-4">
      <p className="text-[12.5px] font-semibold text-ink-3">
        {pt(`Problem ${done} of ${total}`, `المشكلة ${done} من ${total}`)}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {tooth && <span className="rounded-md bg-surface-2 px-2 py-0.5 text-[13px] font-semibold tabular-nums text-ink-2">{tooth}</span>}
        <h4 className="min-w-0 break-words text-[17px] font-bold text-ink">{name}</h4>
      </div>
      {row.status && row.suggested ? (
        <>
          <p className="text-[13px] text-ink-2">{pt('Usual treatment for this problem', 'العلاج المعتاد لهذه المشكلة')}</p>
          <Button variant="primary" size="lg" className="h-auto min-h-12 w-full whitespace-normal py-2.5 text-center leading-tight" icon={<Check className="size-4" />} onClick={() => onAccept(row)}>
            {row.suggested.label}
          </Button>
          <Button variant="secondary" className="min-h-11 w-full" onClick={() => onPlan(row)}>
            {pt('Choose another', 'اختر علاجا آخر')}
          </Button>
        </>
      ) : (
        <Button variant="primary" size="lg" className="min-h-12 w-full" onClick={() => (row.status ? onPlan(row) : onOther(row))}>
          {pt('Choose a treatment', 'اختر العلاج')}
        </Button>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" className="min-h-11" onClick={() => onSkip(row)}>
          {pt('Not treating this', 'لن يتم علاجها')}
        </Button>
        {open.length > 1 && (
          <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setLater((l) => [...l, row.id])}>
            {pt('Later', 'لاحقا')}
          </Button>
        )}
      </div>
    </div>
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
    ? readProtoCalm() && !isGrouped(stepsView)
      ? t('cycle.fold.nSteps', { count: stepsView.stepsTotal })
      : t('cycle.fold.stepsIn', { steps: t('cycle.fold.nSteps', { count: stepsView.stepsTotal }), stages: t('cycle.fold.nStages', { count: stages }) })
    : t('cycle.fold.stepsNone');

  // the plan lines the chart wrote for him that are still in the plan
  const plan = parseToothPlan(c.widgets?.teethPlan, tree);
  const written = Object.values(plan._applied ?? {}).filter((text) => locate(c.plan, text));
  const lineCount = c.plan.reduce((n, row) => n + (row.label.trim() ? row.values.filter((v) => v.trim()).length : 0), 0);
  const writtenLines = written.slice(0, 3).map(say).join(' · ') + (written.length > 3 ? ` ${t('cycle.net.more', { count: written.length - 3 })}` : '');
  const summaryLine = written.length
    ? readProtoCalm()
      ? writtenLines
      : t('cycle.fold.summaryWritten', { lines: writtenLines })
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
  const two = readTry(5);
  const listOnly = readTry(7) || readTry(8);
  const chooseLine = problems > 0 ? t('cycle.coverage', { done: planned, total: problems }) : t('cycle.problemsEmpty');
  // PROTOTYPE (guided Plan): no numbered parts and no "Choose treatments" header: the page IS the guided walk through the problems
  if (readProtoCalm()) {
    return (
      <div className="flex flex-col gap-4" data-plan-guided-page>
        <GuidedPlan />
        <PatientPageUpdateBar />
        <ShareUpdateBar />
      </div>
    );
  }
  return (
    <>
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
            {readTry(8) ? (
              <>
                <GuidedPlan />
                <div className="flex min-w-0 flex-col gap-4">
                  <PatientPageUpdateBar />
                  <ShareUpdateBar />
                </div>
              </>
            ) : readTry(7) ? (
              // PROTOTYPE option B: the teeth chart is in view (the tool for the problems on teeth), then the problems
              <>
                <div className="chart-stacked flex min-w-0 flex-col gap-4">
                  <PlanChartCard level={4} />
                  <PatientPageUpdateBar />
                  <ShareUpdateBar />
                </div>
                <ProblemsAndTreatment chart bare />
              </>
            ) : readProtoCalm() ? (
              // PROTOTYPE (clear order): 1 the problems, each with its treatment (the main job), then 2 the teeth chart folded for those who like to pick on the teeth
              <>
                <ProblemsAndTreatment chart bare />
                <div className="flex min-w-0 flex-col gap-4">
                  <details data-chart-fold open={readTry(6) || undefined} className="group rounded-xl border border-line bg-surface p-3">
                    <summary className="min-h-11 cursor-pointer py-2.5 text-[14px] font-semibold text-ink-2">{pt('Pick treatments on the teeth chart', 'اختيار العلاج من مخطط الأسنان')}</summary>
                    <div className="chart-stacked mt-2 flex min-w-0 flex-col gap-4">
                      <PlanChartCard level={4} />
                    </div>
                  </details>
                  <PatientPageUpdateBar />
                  <ShareUpdateBar />
                </div>
              </>
            ) : (
              <>
                <div className="chart-stacked flex min-w-0 flex-col gap-4">
                  <PlanChartCard level={4} />
                  <PatientPageUpdateBar />
                  <ShareUpdateBar />
                </div>
                <ProblemsAndTreatment chart bare />
              </>
            )}
          </div>
        </div>
      </StepFold>
      {/* PROTOTYPE option B (?try=7): Plan only decides what; the steps (when) are in Track, so there is one part only */}
      {!listOnly && (
      <StepFold id="steps" title={t('cycle.stepsTitle')} summary={stepsLine} state={stepsNow} stateWord={stateWord(t, stepsNow, t('cycle.fold.stepsSoFar', { count: stepsTotal }))} keepMounted={false} data={partData('steps', 'data-treatment-steps')}>
        <JourneyStep mode="plan" />
        {two && (
          // PROTOTYPE idea 5 (?try=5): the plan wording and the reasons live inside the steps part, each folded, so the page has two parts only
          <div className="mt-4 flex flex-col gap-2" data-two-parts>
            <details className="rounded-xl border border-line bg-surface p-3">
              <summary className="min-h-11 cursor-pointer py-2.5 text-[14px] font-semibold text-ink-2">{pt('Plan wording in your slides and PDF', 'نص الخطة في الشرائح وملف PDF')} · {summaryLine}</summary>
              <div className="mt-2">
                <PlanStep embedded />
              </div>
            </details>
            <details className="rounded-xl border border-line bg-surface p-3">
              <summary className="min-h-11 cursor-pointer py-2.5 text-[14px] font-semibold text-ink-2">{pt('Why this plan (optional)', 'سبب هذه الخطة (اختياري)')} · {whyLine}</summary>
              <div className="mt-2">
                <JustifyStep embedded />
              </div>
            </details>
          </div>
        )}
      </StepFold>
      )}
      {!two && !listOnly && (
        <StepFold id="summary" title={readProtoCalm() ? pt('Plan wording in your slides and PDF', 'نص الخطة في الشرائح وملف PDF') : t('cycle.summaryTitle')} summary={summaryLine} state={summaryNow} stateWord={stateWord(t, summaryNow, t('cycle.fold.writtenSoFar'))} keepMounted={false} data={partData('summary', 'data-treatment-plan')}>
          <PlanStep embedded />
        </StepFold>
      )}
      {!two && !listOnly && (
        <StepFold id="why" title={t('cycle.why')} summary={whyLine} state={whyState} stateWord={whyWord} optional keepMounted={false} data={partData('why', 'data-why-plan')}>
          <JustifyStep embedded />
        </StepFold>
      )}
    </StepList>
    </>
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
