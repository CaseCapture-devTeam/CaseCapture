import { isRealTime } from '@casecapture/shared';
import { Suspense, lazy, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Check, CheckCircle2, MoreHorizontal, PencilLine, Plus, RotateCcw, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useEditor, getSpecialty, allSpecialties } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { caseValues } from '@/features/learning/engine';
import { Button, Card, Field, IconButton, Input, SectionTitle, Segmented, cx, inputCls } from '@/ui/primitives';
import { readProtoCalm } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';
import { LinkReviewBar } from '../cycle/LinkReview';
import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { SpecialistField } from './SpecialistField';
import { useGlobalFeatures } from '@/features/appconfig/store';

// "Share the case" for a picked colleague (team switch on): the sharing dialog is its own chunk, fetched when first needed.
const InviteDialog = lazy(() => import('@/features/team/InviteDialog').then((m) => ({ default: m.InviteDialog })));
import { ChipInput, type ChipListApi, type ChipValue } from '@/ui/ChipInput';
import type { AwayOptions } from '@/ui/useReorderGesture';
import { Dialog, Menu, confirmDialog, toast, type MenuItem } from '@/ui/overlays';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { chipKey } from '@/lib/chipAlias';
import { plainName } from '@/lib/text';
import { slotKey } from '@/features/templates/identity';
import type { Specialty } from '@/features/specialties/catalog';
import { deriveJourney, hiddenStages, isGrouped, stagePresets, stageSettings, NOTE_MAX, TITLE_MAX, type JourneyView, type StageView, type StepStatus, type StepView } from '../journey';
import { PatientPageButton, PatientPageUpdateBar } from '@/features/patientPage/ui';
import { ShareUpdateBar } from '@/features/share/ShareUpdateBar';
import { TeamPageButton } from '@/features/team/TeamPageButton';
import { JourneyTimeline } from './JourneyTimeline';
import { PlanStepsStrip } from './PlanStepsStrip';
import { StepPhotoSheet, StepPhotosRow, UnlinkedStepPhotos, usablePhotoIds } from './StepPhotos';
import { useStepGroups } from './StepGroups';
import { useStepCare } from './StepCare';
import { moveStepTo, undoIfLast } from './decideActions';
import { useEditorWords } from './useEditorWords';
import { StepZones, StepZonesContext, useStepZones, useStepZoneValue, type DraggedStep, type StepHit } from './stepDrop';
import { NextVisitFields } from './NextVisitFields';
import { StepTeethDialog, nameWithoutTeeth, teethInName, teethWords, useCaseTeeth } from './StepTeeth';
import { DoneDate, StepBadge, trackChipAction, trackRowBelow, trackRowMenu, type ResolveRow, type TrackRowKit } from './TrackRow';
import { ByProblem } from './ByProblem';
import { DotsNote } from '../cycle/DotsNote';
import { LinkDialog, StepForContext, StepForRow, useStepFor } from '../cycle/StepFor';
import { useStepForCtx } from './useStepForCtx';
import { readStepsView, saveStepsView, type StepsView } from './stepsView';
import { addOwnStage, addStageFrom, bringBackStage, changeNextVisit, changeNote, changeOwner, clearSpecialist, dropStage, inviteSpecialist, pickSpecialist, renameStage, setStageChips, shiftStage, specialistNotified, tapStep } from './journeyActions';
import { scrollBehavior } from '@/features/motion/motion';

/** The element id a stage card can be scrolled to by (a stage id has a colon in it). */
const cardId = (stageId: string) => `journey-stage-${stageId.replace(':', '-')}`;

function scrollToStage(stageId: string) {
  // Wait for the new card to be on screen first.
  setTimeout(() => {
    document.getElementById(cardId(stageId))?.scrollIntoView?.({ block: 'start', behavior: scrollBehavior() });
  }, 50);
}

/**
 * The two faces the connected flow gives the journey: `plan` (the Plan chapter: the stages as columns of ordered steps, where steps are added, put in order (drag), renamed
 * and removed with the pencil and the cross; nothing is ticked there) and `track` (the Track chapter: what is next with one tap to tick it, the steps as rows with
 * their tick, date and photos; every other thing a step can do is behind the one "…" at the end of its row). In both, the add-a-step field is always there, and the
 * specialist of a stage is folded behind "Specialist: you · Change". Without a mode it is the whole journey as it always was (the owner's switch off keeps that).
 */
export type JourneyMode = 'plan' | 'track';

/**
 * "Treatment journey": the steps step grown into ordered stages. The phases of the case's specialty are the first stages; "Add stage" brings in
 * a stage from another specialty. Each step is the same chip as before with a status ring on it (tap: done, tap again: not done).
 * Everything shown comes from `deriveJourney`; every change goes through `journeyActions`.
 */
export function JourneyStep({ mode }: { mode?: JourneyMode } = {}) {
  // One set of drop zones per screen: the stage cards register themselves in it (see stepDrop.ts).
  const [zones] = useState(() => new StepZones());
  return (
    <StepZonesContext.Provider value={zones}>
      <JourneyScreen mode={mode} zones={zones} />
    </StepZonesContext.Provider>
  );
}

function JourneyScreen({ mode, zones }: { mode?: JourneyMode; zones: StepZones }) {
  const { t, i18n } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const storePhotos = useEditor((s) => s.photos);
  // A link to a photo that is gone (or in "Don't use") is not shown.
  const photoIds = useMemo(() => usablePhotoIds(storePhotos, c.specialty), [storePhotos, c.specialty]);
  const view = useMemo(() => deriveJourney(c, sp, { untitled: (n) => t('journey.untitled', { n }), photoIds }), [c, sp, t, photoIds]);
  // which problem each step is for (Track only): the links, the problems and what the dentist can do about them
  const { ctx: stepFor, target: linkTarget, close: closeLink } = useStepForCtx(view, mode === 'track');
  const hasProblems = !!stepFor && stepFor.rows.length > 0;
  const [arranged, setArranged] = useState<StepsView>(readStepsView);
  // PROTOTYPE (simple steps): until the dentist groups them, Track is one flat list of steps (no stage cards, no by-stage / by-problem switch)
  const flat = readProtoCalm() && !!mode && !isGrouped(view);
  const byProblem = mode === 'track' && hasProblems && arranged === 'problem' && !flat;
  const adderId = [...view.stages].reverse().find((s) => s.steps.length > 0)?.id ?? view.stages[0]?.id;
  const ctx = caseValues(c);
  const [adding, setAdding] = useState(false);
  const lang = i18n.language === 'ar' ? 'ar' : 'en';

  // Moving a step to another stage: by dragging it there (the zones know where every stage is) or from its "…" menu (a dialog that lists the stages). Both are ONE editor update
  // and say so in a toast with Undo, offered only while the move is still the last change.
  const [moving, setMoving] = useState<DraggedStep | null>(null);
  const stagesNow = useRef(view.stages);
  stagesNow.current = view.stages;
  const moveStep = (from: DraggedStep, toStageId: string, at?: number): boolean => {
    const undo = undoIfLast();
    if (!moveStepTo(from, toStageId, at)) return false;
    const title = stagesNow.current.find((x) => x.id === toStageId)?.title ?? '';
    toast(t('cycle.stepMoved', { stage: title }), { action: { label: t('common.undo'), run: undo } });
    return true;
  };
  zones.mover = (from, hit) => void moveStep(from, hit.stageId, hit.slot);
  // After the dialog moved a step its row is somewhere else: keyboard focus goes to it there (once the dialog is gone), without scrolling the page.
  const refocus = useRef<{ stageId: string; at: number } | null>(null);
  const pickStage = (stageId: string) => {
    const from = moving;
    setMoving(null);
    if (!from) return;
    const at = stagesNow.current.find((x) => x.id === stageId)?.steps.length ?? 0;
    if (moveStep(from, stageId)) refocus.current = { stageId, at };
  };
  useEffect(() => {
    const r = refocus.current;
    if (!r) return;
    refocus.current = null;
    window.setTimeout(() => {
      const active = document.activeElement;
      if (active && active !== document.body && active.isConnected && !active.closest('[role="dialog"]')) return;
      const rows = document.getElementById(cardId(r.stageId))?.querySelector('ul')?.querySelectorAll(':scope > li');
      const row = [...(rows ?? [])].filter((li) => li.querySelector('[data-chip-main]'))[r.at];
      row?.querySelector<HTMLElement>('[data-chip-main]')?.focus({ preventScroll: true });
    }, 260);
  });

  return (
    <StepForContext.Provider value={mode === 'track' ? stepFor : null}>
    <div className={cx('flex flex-col', mode ? 'gap-4' : 'gap-6')} data-journey-mode={mode}>
      {!mode && <SectionTitle title={t('journey.title')} />}

      {!mode && (
        <Card className="flex flex-col gap-4 p-4 sm:p-5">
          <JourneyTimeline stages={view.stages} />
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <NextLine view={view} />
            <NextVisit value={view.nextVisit} />
          </div>
          {/* The patient's own page (hidden when the owner switched it off for everyone). */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3">
            <PatientPageButton className="max-sm:w-full" />
            {/* The team: the detailed page of a shared case, or the way to share it (team switch on). */}
            <TeamPageButton c={c} className="max-sm:w-full" />
          </div>
        </Card>
      )}

      {mode === 'track' && <TrackHead view={view} c={c} />}
      {mode === 'track' && stepFor && readProtoCalm() && <LinkReviewBar view={view} ctx={stepFor} />}
      {mode === 'track' && stepFor && !flat && <DotsNote show={stepFor.order.size > 0} />}
      {mode === 'track' && hasProblems && !flat && !(readProtoCalm() && view.stepsTotal === 0) && (
        <div data-steps-view className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span id="steps-view-label" className="text-[13px] font-semibold text-ink-3">
            {t('stepFor.view')}
          </span>
          <Segmented<StepsView>
            value={arranged}
            options={[
              { value: 'stage', label: t('stepFor.byStage') },
              { value: 'problem', label: t('stepFor.byProblem') },
            ]}
            onChange={(v) => {
              setArranged(v);
              saveStepsView(v);
            }}
          />
        </div>
      )}

      {/* the Plan chapter has nothing to pick up: choosing a treatment on the chart already made its step (see planDecide.ts) */}
      {!mode && <PlanStepsStrip stages={view.stages} onGo={scrollToStage} />}

      {byProblem && stepFor ? (
        <ByProblem view={view} ctx={stepFor} next={view.next} onMoveStep={setMoving} />
      ) : (
        <div
          className={cx(
            !mode && 'flex flex-col gap-4',
            mode === 'plan' && !flat && 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] items-start gap-4',
            mode === 'plan' && flat && 'flex flex-col',
            mode === 'track' && 'flex flex-col gap-4',
            flat && 'rounded-[var(--radius)] border border-line bg-surface p-3 shadow-sm sm:p-4 [&>section+section]:mt-0',
          )}
        >
          {view.stages.map((stage, i) => (
            <StageCard
              key={stage.id}
              stage={stage}
              index={i}
              count={view.stages.length}
              ctx={ctx}
              caseSpecialty={c.specialty}
              sp={sp}
              lang={lang}
              mode={mode}
              next={view.next}
              onMoveStep={mode ? setMoving : undefined}
              flat={flat ? (stage.id === adderId ? 'adder' : stage.steps.length > 0 ? 'list' : 'hidden') : undefined}
              offset={flat ? view.stages.slice(0, i).reduce((n, s) => n + s.steps.length, 0) : 0}
            />
          ))}
        </div>
      )}

      {/* the photos of the treatment steps that no step has claimed yet, with the one tap that puts each on a step */}
      {mode === 'track' && <UnlinkedStepPhotos view={view} />}

      <div>
        {/* PROTOTYPE: grouping is offered, never forced: the same clear "Add stage" button whether the steps are one flat list or already grouped */}
        <Button variant="secondary" size="lg" icon={<Plus className="size-4" />} onClick={() => setAdding(true)} className="max-sm:w-full" data-add-stage>
          {t('journey.addStage')}
        </Button>
      </div>

      {mode === 'track' && (
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          {!readProtoCalm() && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <PatientPageButton className="max-sm:w-full" />
              <TeamPageButton c={c} className="max-sm:w-full" />
            </div>
          )}
          <NextVisit value={view.nextVisit} />
        </div>
      )}

      <AddStageDialog
        open={adding}
        onOpenChange={setAdding}
        exclude={c.specialty}
        removed={hiddenStages(c, sp, { untitled: (n) => t('journey.untitled', { n }) })}
        onBringBack={(id) => {
          setAdding(false);
          bringBackStage(id);
          scrollToStage(id);
        }}
        onPick={(picked) => {
          setAdding(false);
          const id = addStageFrom(picked, lang);
          if (id) scrollToStage(id);
        }}
        onOwn={(title, from) => {
          setAdding(false);
          const id = addOwnStage(title, from);
          if (id) scrollToStage(id);
        }}
      />
      {mode && <MoveStepDialog from={moving} stages={view.stages} onClose={() => setMoving(null)} onPick={pickStage} />}
      {mode === 'track' && stepFor?.actions && <LinkDialog target={linkTarget} onClose={closeLink} ctx={{ ...stepFor, actions: stepFor.actions }} />}
      <PatientPageUpdateBar />
      <ShareUpdateBar />
    </div>
    </StepForContext.Provider>
  );
}

/**
 * The head of the Track chapter: "Next: <step> · tooth 16" with one button that ticks it (the next one then takes its place), and the bar of all the steps. The strip keeps its
 * place and its size whatever it says, and the button stays where it is: after a tap it rests for a moment, so a second quick tap cannot tick the step after it.
 */
function TrackHead({ view, c }: { view: JourneyView; c: CaseRecord }) {
  const { t, i18n } = useTranslation();
  const { system, dentition } = useCaseTeeth(c);
  const { say } = useEditorWords();
  const [resting, setResting] = useState(false);
  useEffect(() => {
    if (!resting) return;
    const id = window.setTimeout(() => setResting(false), 700);
    return () => window.clearTimeout(id);
  }, [resting]);
  const next = view.next;
  const nextStep = next ? view.stages.find((x) => x.id === next.stageId)?.steps.find((x) => x.text === next.text) : undefined;
  // a step made from the plan already has its teeth in its name ("Extraction: 16"): they are not said twice
  const teeth = nextStep?.teeth.length && !teethInName(next!.text, nextStep.teeth, system) ? teethWords(nextStep.teeth, { system, dentition, lang: i18n.language === 'ar' ? 'ar' : 'en' }) : null;
  const line = next
    ? teeth
      ? teeth.group
        ? t('cycle.nextLineGroup', { step: say(next.text), group: teeth.text })
        : t(nextStep!.teeth.length > 1 ? 'cycle.nextLineMany' : 'cycle.nextLine', { step: say(next.text), teeth: `\u2066${teeth.text}\u2069` })
      : say(next.text)
    : view.complete
      ? t('cycle.allDone')
      : t('cycle.noStepsYet');
  const pct = view.stepsTotal ? view.stepsDone / view.stepsTotal : 0;
  const caseId = c?.id;
  const quiet = readProtoCalm() && !next && !view.complete;
  const calmTop = readProtoCalm();
  return (
    <div className="flex flex-col gap-3" data-track-head>
      {/* PROTOTYPE (simple Track): the dentist knows where he is, so the big "Next · Mark done" box is gone (each step has its own tick); the patient page and the team page sit in its place */}
      {calmTop && (
        <div className="grid grid-cols-2 gap-2" data-track-links>
          <PatientPageButton className="w-full" />
          <TeamPageButton c={c} className="w-full" />
        </div>
      )}
      {(!calmTop || quiet) && (
      <div
        data-next-strip
        className={cx(
          'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl p-3 sm:px-4',
          // PROTOTYPE (calm): nothing to tick yet = one quiet line, not a tall blue box
          quiet ? 'border border-line bg-surface' : 'min-h-[4.5rem] border border-accent/40 bg-accent-soft/50',
        )}
      >
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
          {view.complete ? <CheckCircle2 className="size-5 shrink-0 text-ok" aria-hidden /> : <ArrowRight className="size-5 shrink-0 text-accent-text rtl:rotate-180" aria-hidden />}
          <div className="min-w-0" aria-live="polite">
            {next && <div className="text-[11.5px] font-bold uppercase tracking-wide text-accent-text">{t('cycle.nextLabel')}</div>}
            <div data-next-line className="break-words text-[15px] font-bold text-ink">
              {line}
            </div>
            {!next && !view.complete && caseId && (
              <Link to={`/cases/${caseId}/plan`} className="text-[13px] font-semibold text-accent-text underline-offset-2 hover:underline">
                {t('cycle.goToPlan')}
              </Link>
            )}
          </div>
        </div>
        {/* the button always has its place (the strip does not change size when the last step is done) */}
        {!quiet && (
          <Button
            variant="primary"
            size="lg"
            icon={<Check className="size-4" aria-hidden />}
            data-mark-done
            disabled={resting}
            aria-label={next ? t('cycle.markDoneFor', { step: say(next.text) }) : undefined}
            className={cx('min-h-11 max-sm:w-full', !next && 'invisible')}
            tabIndex={next ? undefined : -1}
            onClick={() => {
              if (!next) return;
              setResting(true);
              tapStep(t, next.stageId, next.text);
            }}
          >
            {t('cycle.markDone')}
          </Button>
        )}
      </div>
      )}
      {view.stepsTotal > 0 && (
        <div data-steps-bar>
          <div className="mb-1 flex items-baseline justify-between text-[13.5px] font-semibold text-ink-2 tnum">
            <span>{t('cycle.stepsBar', { done: view.stepsDone, total: view.stepsTotal })}</span>
            <span className="text-ink-3">{Math.round(pct * 100)}%</span>
          </div>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={view.stepsTotal}
            aria-valuenow={view.stepsDone}
            aria-label={t('cycle.stepsBar', { done: view.stepsDone, total: view.stepsTotal })}
            className="h-2 overflow-hidden rounded-full bg-surface-3"
          >
            <div className="h-full origin-left rounded-full bg-accent transition-transform duration-200 ease-out motion-reduce:transition-none rtl:origin-right" style={{ transform: `scaleX(${pct})` }} />
          </div>
        </div>
      )}
    </div>
  );
}

/** "Next: <first planned step of the first unfinished stage> · <its owner>", or the words for "nothing left" and "nothing yet". */
function NextLine({ view }: { view: ReturnType<typeof deriveJourney> }) {
  const { t } = useTranslation();
  const { say } = useEditorWords();
  const next = view.next;
  const text = next ? (next.owner ? t('journey.nextWithOwner', { step: say(next.text), owner: next.owner }) : t('journey.next', { step: say(next.text) })) : view.complete ? t('journey.allDone') : t('journey.firstStep');
  return (
    <p aria-live="polite" className="flex min-w-0 flex-1 items-center gap-2 text-[14.5px] font-semibold text-ink">
      {view.complete && <CheckCircle2 className="size-[18px] shrink-0 text-ok" aria-hidden />}
      <span className="min-w-0 break-words">{text}</span>
    </p>
  );
}

/** The date of the next visit: typed by the dentist, one tap to clear. */
function NextVisit({ value }: { value: string | null }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="flex items-end gap-1.5">
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="text-[12px] font-semibold text-ink-3">
          {t('journey.nextVisit')}
        </label>
        <NextVisitFields value={value} dateId={id} timeId={`${id}-time`} />
      </div>
      {value && (
        <IconButton label={t('journey.nextVisitClear')} variant="secondary" onClick={() => changeNextVisit(null)}>
          <X className="size-4" />
        </IconButton>
      )}
    </div>
  );
}

interface StageCardProps {
  stage: StageView;
  index: number;
  count: number;
  ctx: string[];
  caseSpecialty: string;
  sp: Specialty;
  lang: 'en' | 'ar';
  /** The face of the connected flow (see `JourneyMode`); none = the whole card as it always was. */
  mode?: JourneyMode;
  /** The step that is next (Track marks it). */
  next?: JourneyView['next'];
  /** "Move to stage…" was chosen in a step's menu (Plan and Track): the screen opens its list of stages for that step. */
  onMoveStep?: (step: DraggedStep) => void;
  /**
   * PROTOTYPE (flat list): the case's steps are one list, so a stage has no card, no title and no specialist line. `adder`: the stage the add-a-step field belongs to;
   * `list`: its steps only; `hidden`: an empty stage that shows nothing.
   */
  flat?: 'adder' | 'list' | 'hidden';
  /** Flat list: how many steps come before this stage's, so the numbers of the Plan list run on from one stage to the next. */
  offset?: number;
}

/** The frame of a stage: a white card; in the Plan chapter a tinted column (the steps inside it are the white rows). */
function Frame({ plan, flat, className, children, ...rest }: { plan: boolean; flat?: boolean; className?: string; children: ReactNode } & Record<string, unknown>) {
  if (flat) {
    return (
      <section className={cx('scroll-mt-4', className)} {...rest}>
        {children}
      </section>
    );
  }
  return plan ? (
    <section className={cx('scroll-mt-4 rounded-[var(--radius)] border border-line bg-surface-2 p-3 sm:p-4', className)} {...rest}>
      {children}
    </section>
  ) : (
    <Card as="section" className={cx('scroll-mt-4 p-4 sm:p-5', className)} {...rest}>
      {children}
    </Card>
  );
}

function StageCard({ stage, index, count, ctx, caseSpecialty, sp, lang, mode, next, onMoveStep, flat, offset = 0 }: StageCardProps) {
  const { t, i18n } = useTranslation();
  const { say } = useEditorWords();
  const headingId = useId();
  const settings = stageSettings(useEditor((s) => s.c)?.journey, stage.id);
  const doctor = useSettings((s) => s.doctor);
  const accountName = useSession((s) => s.user?.name ?? '');
  const isAdded = stage.kind === 'added';
  const specialty = isAdded ? getSpecialty(stage.specialty) : sp;
  const specialtyName = lang === 'ar' && specialty.nameAr ? specialty.nameAr : specialty.name;
  const [renaming, setRenaming] = useState(false);
  const teamsOn = useGlobalFeatures().teams;
  const [shareWith, setShareWith] = useState<{ userId: string; name: string } | null>(null);
  // Once opened the dialog stays mounted (closed), so it can give focus back to the button that opened it.
  const [shareUsed, setShareUsed] = useState(false);
  const wholeCase = useEditor((s) => s.c);
  const plan = mode === 'plan';
  const track = mode === 'track';
  const [unfold, setUnfold] = useState(false);
  const folded = track && readProtoCalm() && stage.steps.length === 0 && !unfold && !flat;
  const { system, dentition } = useCaseTeeth(wholeCase);
  const [teethFor, setTeethFor] = useState<{ key?: string } | null>(null);
  // split and join: a "…" menu on a step the plan made (Plan: at the end of its row; Track: in the row's menu)
  const groups = useStepGroups(!!mode);
  const care = useStepCare();
  // Track: the step whose camera button was tapped (its add-a-photo sheet is open); the sheet stays mounted, closed, so it can give focus back to that button
  const [photoFor, setPhotoFor] = useState<string | null>(null);
  const [photoUsed, setPhotoUsed] = useState(false);
  // Plan and Track keep the specialist folded behind one quiet line ("Specialist: you · Change"); the stage's menu opens it too (and then moves focus into it).
  const [specOpen, setSpecOpen] = useState(false);
  const [specFocus, setSpecFocus] = useState(0);
  const specRef = useRef<HTMLDivElement>(null);
  const specId = useId();
  useEffect(() => {
    if (specFocus) specRef.current?.querySelector<HTMLElement>('input,button')?.focus();
  }, [specFocus]);
  const who = (settings.specialist?.name ?? settings.owner).trim();

  // Dragging a step into another stage (see stepDrop.ts): this card is a target (the zones find it, and its list of steps), and its own steps can be picked up and carried to the others.
  const zones = useStepZones();
  useEffect(() => {
    if (!zones) return;
    zones.setSection(stage.id, () => document.getElementById(cardId(stage.id)));
    return () => zones.setSection(stage.id, null);
  }, [zones, stage.id]);
  const registerList = useCallback((api: ChipListApi | null) => zones?.setList(stage.id, api), [zones, stage.id]);
  // Primitives only, so this card is redrawn when ITS slot changes and not on every pointer move.
  const targeted = useStepZoneValue(zones, (z) => z.over?.stageId === stage.id, false);
  const inSlot = useStepZoneValue(zones, (z) => (z.over?.stageId === stage.id ? z.over.slot : -1), -1);
  const slotW = useStepZoneValue(zones, (z) => (z.over?.stageId === stage.id ? (z.drag?.w ?? 0) : 0), 0);
  const slotH = useStepZoneValue(zones, (z) => (z.over?.stageId === stage.id ? (z.drag?.h ?? 0) : 0), 0);

  // The chips look exactly as before. A phase suggests from all of the case's phases; an added stage from ITS specialty's phases, which are
  // only suggestions (nothing is filled in for the dentist).
  const slot = stage.id.slice(2);
  // A stage the dentist wrote with "No suggestions" offers no presets (its specialty is only a placeholder).
  const noSuggest = isAdded && !!stage.noSuggest;
  const presets = useMemo(
    () => stagePresets({ id: stage.id, kind: stage.kind, specialty: stage.specialty, noSuggest: stage.noSuggest }, sp, () => specialty),
    [stage.id, stage.kind, stage.specialty, stage.noSuggest, sp, specialty],
  );
  const firstSlot = specialty.steps[0] ? slotKey(specialty.steps[0], 0) : '0';
  // Own stages learn under their own key, so what the dentist types there never mixes into a specialty's suggestions.
  const field = noSuggest ? 'own|steps' : isAdded ? `${stage.specialty}|steps.${firstSlot}` : `${caseSpecialty}|steps.${slot}`;
  // the specialty's step phrases, then its plan words (appliances, extractions, anchorage, retention...): a step is often named after what was planned
  const planWords = useMemo(() => sp.plan.flatMap((col) => col.presets), [sp]);
  const suggest = noSuggest
    ? { pool: 'own|', poolPresets: [] }
    : isAdded
      ? { pool: `${stage.specialty}|`, poolPresets: presets }
      : { pool: `${caseSpecialty}|`, poolPresets: [...sp.steps.flatMap((col) => col.presets), ...planWords] };

  const values: ChipValue[] = stage.steps.map((s) => ({ text: s.text, hl: s.hl }));
  const valuesNow = useRef(values);
  valuesNow.current = values;
  const away = useMemo<AwayOptions<StepHit> | undefined>(
    () =>
      zones
        ? {
            ...zones.away,
            begin: (_from, size) => zones.begin(stage.id, size),
            drop: (from, hit) => {
              const text = valuesNow.current[from]?.text;
              if (text !== undefined) zones.drop({ stageId: stage.id, text }, hit);
            },
          }
        : undefined,
    [zones, stage.id],
  );
  const statusByKey = new Map(stage.steps.map((s) => [s.key, s.status]));
  const statusOf = (text: string): StepStatus => statusByKey.get(chipKey(text)) ?? 'planned';
  const doneSteps = stage.steps.filter((s) => s.status === 'done');
  const stepOf = (text: string): StepView | undefined => stage.steps.find((x) => x.key === chipKey(text));
  const pct = stage.total ? stage.done / stage.total : 0;

  // Any stage can be removed from THIS case (the specialty's template is not changed). One tap on Undo in the toast brings everything back exactly.
  const remove = async () => {
    const body = t(isAdded ? 'journey.removeBodyAdded' : 'journey.removeBody', { title: stage.title });
    const ok = await confirmDialog({
      title: t('journey.removeTitle'),
      body: wholeCase?.team ? `${body} ${t('journey.removeTeam')}` : body,
      confirmLabel: t('journey.removeConfirm'),
      danger: true,
    });
    if (!ok) return;
    dropStage(stage.id);
    // Undo is the editor's own undo, offered only while the removal is still the last change (a later edit would otherwise be undone instead).
    const store = useEditor.getState();
    const [caseId, steps] = [store.c?.id, store.past.length];
    toast(t('journey.removed'), {
      action: {
        label: t('common.undo'),
        run: () => {
          const now = useEditor.getState();
          if (now.c?.id === caseId && now.past.length === steps) now.undo();
        },
      },
    });
  };
  // A step taken out from its menu: one tap on Undo in the toast brings it back with its tick, date, teeth and photos (the editor's own undo, offered only while the removal is still the last change).
  const stepRemoved = (v: ChipValue) => {
    const store = useEditor.getState();
    const [caseId, steps] = [store.c?.id, store.past.length];
    toast(t('cycle.stepRemoved', { step: say(v.text) }), {
      action: {
        label: t('common.undo'),
        run: () => {
          const now = useEditor.getState();
          if (now.c?.id === caseId && now.past.length === steps) now.undo();
        },
      },
    });
  };
  // "Move to stage…" in a step's menu (Plan and Track), when the case has another stage to move it to.
  const moveLine = (v: ChipValue): MenuItem[] => (onMoveStep && count > 1 ? [{ label: t('cycle.moveToStage'), onSelect: () => onMoveStep({ stageId: stage.id, text: v.text }) }] : []);
  // Every stage can be renamed and removed in this case; only a stage the dentist added can also be moved (a phase's place comes from the template).
  const items: MenuItem[] = [
    { label: t('journey.rename'), onSelect: () => setRenaming(true) },
    ...(mode
      ? [
          {
            label: t('cycle.specialistMenu'),
            onSelect: () => {
              setSpecOpen(true);
              setSpecFocus((n) => n + 1);
            },
          },
        ]
      : []),
    ...(isAdded
      ? [
          { label: t('journey.moveUp'), onSelect: () => shiftStage(stage.id, -1), disabled: index === 0 },
          { label: t('journey.moveDown'), onSelect: () => shiftStage(stage.id, 1), disabled: index === count - 1 },
        ]
      : []),
    { label: t('journey.remove'), onSelect: () => void remove(), danger: true, separatorBefore: true },
  ];
  const specialistField = (
    <SpecialistField
      owner={settings.owner}
      specialist={settings.specialist}
      stageTitle={stage.title}
      onType={(text) => changeOwner(stage.id, text)}
      onPick={(match) => pickSpecialist(stage.id, match)}
      onClear={() => clearSpecialist(stage.id)}
      onInvite={inviteSpecialist}
      onNotified={({ userId, at, sent }) => specialistNotified(stage.id, userId, at, sent)}
      onShare={teamsOn ? (s) => (setShareUsed(true), setShareWith({ userId: s.userId, name: s.name })) : undefined}
      me={doctor || accountName}
      lang={lang}
    />
  );
  const fmt = new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  // Track: the pieces of a step's row that are the same wherever the step is listed (see TrackRow.tsx)
  const stepFor = useStepFor();
  const resolveRow: ResolveRow = (v) => {
    const step = stepOf(v.text);
    return step ? { stageId: stage.id, stageTitle: stage.title, step } : undefined;
  };
  const kit: TrackRowKit = {
    t,
    say,
    fmt,
    next,
    groups,
    moveLine: (_stageId, text) => moveLine({ text }),
    careLine: care.line,
    ...(stepFor?.actions && stepFor.rows.length > 0 ? { linkLine: (stageId: string, text: string): MenuItem[] => [{ label: t('stepFor.menu'), onSelect: () => stepFor.actions!.open(stageId, text) }] } : {}),
    onTeeth: (_stageId, key) => setTeethFor({ key }),
    onCamera: (_stageId, step) => (setPhotoUsed(true), setPhotoFor(step.key)),
    onRemoved: stepRemoved,
    under: (r) => <StepForRow stageId={r.stageId} step={r.step} />,
  };

  if (flat === 'hidden') return null;
  return (
    <Frame
      plan={plan}
      flat={!!flat}
      id={cardId(stage.id)}
      aria-labelledby={headingId}
      data-stage={stage.id}
      data-state={stage.state}
      data-drop-target={targeted ? '' : undefined}
      // a step dragged from another stage is over this card: it is the target, and the dashed slot in its list shows where the step lands
      className={targeted ? 'outline-2 outline-offset-2 outline-accent' : undefined}
    >
      <div className={cx('mb-3 flex items-center gap-2.5', flat && 'hidden')}>
        <span
          className={cx(
            'grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-bold',
            stage.state === 'done' ? 'bg-ok-soft text-ok' : 'bg-accent-soft text-accent-text',
          )}
        >
          {stage.state === 'done' ? <Check className="size-3.5" aria-hidden /> : index + 1}
        </span>
        {mode ? (
          // the specialist, when there is one, sits beside the title ("with Dr Sara"); a long name wraps under it instead of pushing the menu away
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            <h3 id={headingId} className="min-w-0 break-words text-[14.5px] font-bold text-ink" title={stage.title}>
              {stage.title}
            </h3>
            {who && (
              <span data-stage-specialist className="max-w-full truncate rounded-full bg-accent-soft px-2.5 py-0.5 text-[12px] font-semibold text-accent-text">
                {t('cycle.specialistWith', { name: plainName(who) })}
              </span>
            )}
          </div>
        ) : (
          <h3 id={headingId} className="min-w-0 flex-1 truncate text-[14.5px] font-bold text-ink" title={stage.title}>
            {stage.title}
          </h3>
        )}
        {isAdded && !noSuggest && specialtyName !== stage.title && (
          <span className="max-w-[9rem] shrink-0 truncate rounded-full bg-surface-2 px-2.5 py-0.5 text-[12px] font-semibold text-ink-2">{specialtyName}</span>
        )}
        {plan && stage.steps.length > 0 && (
          <span data-stage-count className="shrink-0 text-[13px] font-semibold text-ink-3 tnum">
            {t('cycle.stageSteps', { count: stage.steps.length })}
          </span>
        )}
        {!plan && stage.total > 0 && (
          <span className="shrink-0 text-[13px] font-semibold text-ink-2 tnum" aria-hidden>
            {t('journey.progress', { done: stage.done, total: stage.total })}
          </span>
        )}
        <Menu
          trigger={
            <IconButton label={t('journey.stageMenu')} variant="ghost" size="sm" className="-me-1.5">
              <MoreHorizontal className="size-[18px]" />
            </IconButton>
          }
          items={items}
        />
      </div>
      <RenameStageDialog open={renaming} onOpenChange={setRenaming} stage={stage} />
      {!mode && stage.total > 0 && (
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={stage.total}
          aria-valuenow={stage.done}
          aria-label={t('journey.progressLabel', { count: stage.total, done: stage.done })}
          className="-mt-1 mb-3 h-1 overflow-hidden rounded-full bg-surface-3"
        >
          <div className="h-full origin-left rounded-full bg-ok-fill transition-transform duration-200 ease-out motion-reduce:transition-none rtl:origin-right" style={{ transform: `scaleX(${pct})` }} />
        </div>
      )}

      {folded ? (
        // PROTOTYPE (calm): a stage with no steps yet is one quiet line in Track, not a whole screen of suggestions
        <Button size="sm" variant="ghost" icon={<Plus className="size-4" aria-hidden />} onClick={() => setUnfold(true)} className="pointer-coarse:min-h-11" data-stage-unfold>
          {t('cycle.addStep')}
        </Button>
      ) : (
        <>
      {!mode && specialistField}
      {teamsOn && shareUsed && wholeCase && (
        <Suspense fallback={null}>
          <InviteDialog open={!!shareWith} onOpenChange={(o) => !o && setShareWith(null)} c={wholeCase} stageId={stage.id} forUser={shareWith ?? undefined} />
        </Suspense>
      )}

      <ChipInput
        field={field}
        presets={presets}
        label={stage.title}
        values={values}
        onChange={(next) => setStageChips(stage.id, next.map((v) => ({ text: v.text, hl: !!v.hl })))}
        highlightable={!mode}
        // a step whose teeth are in its badge does not repeat them in its name (the new design)
        labelOf={(v) => {
          const teeth = stepOf(v.text)?.teeth;
          return readProtoCalm() && teeth?.length ? nameWithoutTeeth(say(v.text), teeth) : say(v.text);
        }}
        reorderable
        away={away}
        incoming={inSlot >= 0 ? { slot: inSlot, w: slotW, h: slotH } : null}
        register={zones ? registerList : undefined}
        editable={!track}
        // the connected flow's add field is always there (its placeholder says how it works); the usual suggestions sit under it, six at a time
        noAdd={flat === 'list'}
        noChips={readProtoCalm()}
        {...(mode ? { placeholder: t('cycle.addStepPh'), visible: flat ? 3 : 6, reorderHint: t('cycle.reorderHint'), quietHint: true } : {})}
        suggest={suggest}
        context={ctx}
        statusOf={plan ? undefined : statusOf}
        onStatus={plan ? undefined : (text) => tapStep(t, stage.id, text)}
        {...(mode
          ? {
              rows: true,
              noRemove: track,
              // Track: everything a step can do is behind one "…" at the end of its row, so the tick stays the only big, safe target
              rowMenu: track ? trackRowMenu(kit, resolveRow) : undefined,
              renderChipExtra: (v: ChipValue, i: number) => {
                const step = stepOf(v.text);
                return (
                  <>
                    {plan && (
                      <span aria-hidden className="w-5 shrink-0 text-center text-[12px] font-semibold text-ink-3 tnum">
                        {i + 1 + offset}
                      </span>
                    )}
                    {step && <StepBadge step={step} system={system} dentition={dentition} onClick={plan ? () => setTeethFor({ key: step.key }) : undefined} />}
                  </>
                );
              },
              chipTone: (v: ChipValue) => (track && next?.stageId === stage.id && next.text === v.text ? ('next' as const) : ('default' as const)),
              // Track: the date (or "Next") and the camera button of the step. On a phone the date goes under the name (a second line of the row, aligned with the name), so the name keeps
              // its room beside the tick, the camera and the "…"; from 640 px up it stays on the line, before the camera.
              chipAction: track
                ? trackChipAction(kit, resolveRow)
                : plan
                  ? (v: ChipValue) => groups.menuFor({ stageId: stage.id, text: v.text }, { ariaLabel: t('cycle.stepMenu', { step: say(v.text) }), extra: moveLine(v) })
                  : undefined,
              // Track: the step's pictures sit under its row, inside its card
              renderRowBelow: track ? trackRowBelow(kit, resolveRow) : undefined,
            }
          : {})}
      />

      {mode && !flat && stage.steps.length > 0 && (
        <div className="mt-2">
          <Button size="sm" variant="ghost" icon={<Plus className="size-4" aria-hidden />} onClick={() => setTeethFor({})} className="pointer-coarse:min-h-11" data-step-teeth-open>
            {t('journey.teeth.add')}
          </Button>
        </div>
      )}
      {mode && groups.dialog}
      {track && care.dialog}
      {mode && <StepTeethDialog stage={stage} open={teethFor !== null} onOpenChange={(o) => !o && setTeethFor(null)} initialKey={teethFor?.key} />}

      {/* the whole journey keeps its block of photos under the steps; in Track every step has its own camera and its pictures under it */}
      {!mode && <StepPhotosRow stage={stage} />}
      {track && photoUsed && <StepPhotoSheet stage={stage} open={photoFor !== null} onOpenChange={(o) => !o && setPhotoFor(null)} stepKey={photoFor ?? undefined} />}

      {!mode && doneSteps.length > 0 && (
        <div data-done-steps className="mt-3 border-t border-line pt-2.5">
          <div className="text-[12px] font-semibold text-ink-3">{t('journey.doneSteps')}</div>
          <ul className="mt-1 flex flex-col">
            {doneSteps.map((s) => (
              <li key={s.key} className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-ink-2">
                  <Check className="size-3.5 shrink-0 text-ok" aria-hidden />
                  <span className="truncate">
                    <bdi>{say(s.text)}</bdi>
                  </span>
                  {s.photos.length > 0 && <span className="shrink-0 text-ink-3 tnum">{t('journey.photos.count', { count: s.photos.length })}</span>}
                </span>
                <DoneDate text={s.text} at={s.doneAt} stageId={stage.id} label={isRealTime(s.doneAt) ? fmt.format(new Date(s.doneAt)) : t('journey.pickDate')} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {!plan && !flat && (
        <label className="mt-3 flex flex-col gap-1">
          <span className="text-[12px] font-semibold text-ink-3">{t('journey.note')}</span>
          <Input value={settings.note} maxLength={NOTE_MAX} placeholder={t('journey.notePh')} onChange={(e) => changeNote(stage.id, e.target.value)} autoComplete="off" />
        </label>
      )}

      {mode && !flat && (
        <div data-specialist-block className="mt-2 flex flex-col">
          <div className="flex flex-wrap items-center gap-x-1 text-[13px] text-ink-3">
            <span>{t('cycle.specialistLine', { who: who ? t('cycle.specialistWho', { name: plainName(who) }) : t('cycle.specialistYou') })}</span>
            <button
              type="button"
              data-specialist-change
              aria-expanded={specOpen}
              aria-controls={specOpen ? specId : undefined}
              aria-label={t('cycle.specialistChangeFor', { stage: stage.title })}
              onClick={() => setSpecOpen((o) => !o)}
              className="inline-flex min-h-11 items-center rounded-lg px-2 text-[13px] font-semibold text-accent-text outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-accent/40"
            >
              {t('cycle.specialistChange')}
            </button>
          </div>
          {/* opens below the line, so the button that was tapped stays where it is */}
          {specOpen && (
            <div id={specId} ref={specRef} className="mt-1">
              {specialistField}
            </div>
          )}
        </div>
      )}
        </>
      )}
    </Frame>
  );
}

/**
 * "Move to stage…": every stage of the case in its order (number, title, how many steps), and one tap sends the step to the END of that stage. The stage the step is in is marked
 * and cannot be chosen. It is the precise, keyboard way to do what dragging a step into another stage does; a ticked or skipped step can move too and keeps its tick and date.
 */
function MoveStepDialog({ from, stages, onClose, onPick }: { from: DraggedStep | null; stages: StageView[]; onClose: () => void; onPick: (stageId: string) => void }) {
  const { t } = useTranslation();
  const { say } = useEditorWords();
  return (
    <Dialog open={from !== null} onOpenChange={(o) => !o && onClose()} title={t('cycle.moveTitle')} description={t('cycle.moveHint')} size="sm">
      <div data-move-stage-dialog className="flex flex-col gap-3 pt-1">
        {from && (
          <p className="break-words text-[14px] font-semibold text-ink">
            <bdi>{say(from.text)}</bdi>
          </p>
        )}
        <ul aria-label={t('cycle.moveStages')} className="flex flex-col gap-2">
          {stages.map((stage, i) => {
            const here = stage.id === from?.stageId;
            return (
              <li key={stage.id}>
                <button
                  type="button"
                  data-move-to={stage.id}
                  disabled={here}
                  aria-current={here ? 'true' : undefined}
                  onClick={() => onPick(stage.id)}
                  className={cx(
                    'flex min-h-11 w-full items-center gap-3 rounded-xl border px-3 py-2 text-start outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-accent/50',
                    here ? 'border-accent/40 bg-accent-soft/40 text-ink-2' : 'border-line bg-surface text-ink hover:bg-surface-2',
                  )}
                >
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-[12px] font-bold text-accent-text tnum" aria-hidden>
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1 break-words text-[14.5px] font-bold">{stage.title}</span>
                  {here ? (
                    <span data-move-here className="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-semibold text-accent-text">
                      <Check className="size-3.5" aria-hidden />
                      {t('cycle.moveHere')}
                    </span>
                  ) : (
                    <span className="shrink-0 text-[13px] font-semibold text-ink-3 tnum">{t('cycle.moveCount', { count: stage.steps.length })}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Dialog>
  );
}

/** The rename box for a stage of this case: its name, a live counter, Save, and (for a phase that was renamed) "Use the standard name". */
function RenameStageDialog({ open, onOpenChange, stage }: { open: boolean; onOpenChange: (o: boolean) => void; stage: StageView }) {
  const { t } = useTranslation();
  const inputId = useId();
  const [name, setName] = useState(stage.title);
  // A fresh box every time it opens, showing the name the stage has now.
  useEffect(() => {
    if (open) setName(stage.title);
  }, [open, stage.title]);
  const empty = !name.trim();
  const save = () => {
    if (empty) return;
    onOpenChange(false);
    renameStage(stage.id, name);
  };
  const standard = () => {
    onOpenChange(false);
    renameStage(stage.id, '');
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('journey.renameTitle')}
      description={t('journey.renameHint')}
      size="sm"
      footer={
        <>
          {stage.kind === 'phase' && stage.renamed && (
            <Button variant="ghost" onClick={standard} className="me-auto">
              {t('journey.renameStandard')}
            </Button>
          )}
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={empty} onClick={save}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        className="pt-1"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field
          label={t('journey.renameName')}
          htmlFor={inputId}
          aside={
            <span className="text-[12px] text-ink-3 tnum">
              {name.length}/{TITLE_MAX}
            </span>
          }
        >
          <Input id={inputId} value={name} maxLength={TITLE_MAX} autoFocus autoComplete="off" onChange={(e) => setName(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}

/**
 * "Add a stage": the first tile writes a stage of your own (a second step in the same dialog: its name, and which specialty, if any, suggests its
 * steps); the other tiles are the other specialties, and one tap adds a stage from that specialty.
 */
function AddStageDialog({
  open,
  onOpenChange,
  exclude,
  removed,
  onBringBack,
  onPick,
  onOwn,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  exclude: string;
  /** The stages removed from this case (their standard names), offered first. */
  removed: ReadonlyArray<{ id: string; title: string }>;
  onBringBack: (stageId: string) => void;
  onPick: (sp: Specialty) => void;
  onOwn: (title: string, from: Specialty | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const nameId = useId();
  const fromId = useId();
  const backId = useId();
  const [step, setStep] = useState<'pick' | 'own'>('pick');
  const [name, setName] = useState('');
  const [from, setFrom] = useState('');
  const [tried, setTried] = useState(false);
  // PROTOTYPE (simple Track): opens on "Name the stage" with one-tap suggestions; the list of specialties is behind "More options"
  const simple = readProtoCalm();
  // Always opens at the list, with an empty form.
  useEffect(() => {
    if (!open) return;
    setStep(simple ? 'own' : 'pick');
    setName('');
    setFrom('');
    setTried(false);
  }, [open, simple]);
  const all = open ? allSpecialties() : [];
  const list = all.filter((s) => s.id !== exclude);
  const missing = tried && !name.trim();
  const add = () => {
    if (!name.trim()) return void setTried(true);
    onOwn(name, all.find((s) => s.id === from) ?? null);
  };
  const own = step === 'own';
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={simple ? pt('Add a stage', 'إضافة مرحلة') : own ? t('journey.ownTitle') : t('journey.addStageTitle')}
      description={simple ? (own ? pt('Give a part of the treatment a name. Your steps stay as they are; you can move steps into it.', 'اكتب اسما لجزء من العلاج. خطواتك تبقى كما هي، ويمكنك نقل خطوات إليه.') : t('journey.addStageHint')) : own ? t('journey.ownIntro') : t('journey.addStageHint')}
      size={own ? 'md' : 'lg'}
      footer={
        own ? (
          <>
            <Button variant="ghost" onClick={() => setStep('pick')}>
              {simple ? pt('More options', 'خيارات أخرى') : t('common.back')}
            </Button>
            <Button variant="primary" icon={<Plus className="size-4" aria-hidden />} onClick={add}>
              {t('journey.addStage')}
            </Button>
          </>
        ) : simple ? (
          <Button variant="ghost" onClick={() => setStep('own')}>
            {t('common.back')}
          </Button>
        ) : undefined
      }
    >
      {own ? (
        <form
          className="flex flex-col gap-4 pt-1"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Field
            label={t('journey.ownName')}
            htmlFor={nameId}
            aside={
              <span className="text-[12px] text-ink-3 tnum">
                {name.length}/{TITLE_MAX}
              </span>
            }
          >
            <Input
              id={nameId}
              value={name}
              maxLength={TITLE_MAX}
              autoFocus
              autoComplete="off"
              aria-invalid={missing || undefined}
              aria-describedby={missing ? `${nameId}-issue` : undefined}
              className={cx(missing && '!border-danger')}
              onChange={(e) => setName(e.target.value)}
            />
            {missing && (
              <p id={`${nameId}-issue`} role="alert" className="text-[12.5px] font-medium text-danger">
                {t('journey.ownNameRequired')}
              </p>
            )}
          </Field>
          {simple && (
            <div className="flex flex-wrap gap-2" role="group" aria-label={pt('Quick names', 'أسماء سريعة')} data-stage-quick>
              {[pt('Initial', 'المرحلة الأولى'), pt('In progress', 'أثناء العلاج'), pt('Finishing', 'المرحلة النهائية'), pt('Retention', 'التثبيت')].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setName(n)}
                  className={cx(
                    'inline-flex min-h-11 items-center rounded-full border px-4 text-[14px] font-semibold transition-colors',
                    name === n ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:border-line-strong',
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
          )}
          {!simple && (
            <Field label={t('journey.ownSuggest')} htmlFor={fromId} hint={t('journey.ownSuggestHint')}>
              <select id={fromId} className={cx(inputCls, 'h-11 cursor-pointer')} value={from} onChange={(e) => setFrom(e.target.value)}>
                <option value="">{t('journey.ownSuggestNone')}</option>
                {all.map((s) => (
                  <option key={s.id} value={s.id}>
                    {ar && s.nameAr ? s.nameAr : s.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </form>
      ) : (
        <div className="flex flex-col gap-5 pt-1">
          {removed.length > 0 && (
            <section aria-labelledby={backId} className="flex flex-col gap-2">
              <div>
                <h3 id={backId} className="text-[13.5px] font-bold text-ink">
                  {t('journey.bringBack')}
                </h3>
                <p className="text-[12.5px] text-ink-3">{t('journey.bringBackHint')}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {removed.map((r) => (
                  <Button key={r.id} variant="secondary" icon={<RotateCcw className="size-4" aria-hidden />} onClick={() => onBringBack(r.id)}>
                    {r.title}
                  </Button>
                ))}
              </div>
            </section>
          )}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            <button
              type="button"
              onClick={() => setStep('own')}
              className={cx(
                'group flex min-h-11 flex-col items-start gap-2 rounded-2xl border border-dashed border-accent/60 bg-accent-soft/30 p-3.5 text-start',
                'transition-[border-color,background-color] duration-150 hover:border-accent hover:bg-accent-soft/60',
              )}
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
                <PencilLine className="size-5" strokeWidth={2} aria-hidden />
              </span>
              <span className="text-[14.5px] font-bold leading-tight text-accent-text">{t('journey.ownStage')}</span>
            </button>
            {list.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onPick(s)}
                className={cx(
                  'group flex min-h-11 flex-col items-start gap-2 rounded-2xl border border-line bg-surface p-3.5 text-start',
                  'transition-[border-color,background-color] duration-150 hover:border-accent/60 hover:bg-accent-soft/40',
                )}
              >
                <SpecialtyIcon id={s.id} />
                <span className="text-[14.5px] font-bold leading-tight text-ink">{ar && s.nameAr ? s.nameAr : s.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </Dialog>
  );
}
