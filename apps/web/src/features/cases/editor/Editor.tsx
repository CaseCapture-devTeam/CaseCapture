import { Fragment, Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { photoCategoriesFor, type Specialty } from '@/features/specialties/catalog';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'motion/react';
import { useMotionMode } from '@/features/motion/motion';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, CircleAlert, Cloud, FileDown, Menu as MenuIcon, MessageCircle, Redo2, Undo2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useEditor, getSpecialty, useSpecialties } from '@/app/stores';
import { useNavMenu } from '@/app/navMenu';
import { useKeyboardOpen } from '@/app/keyboardSafe';
import { Button, EmptyState, IconButton, cx } from '@/ui/primitives';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { useLightbox } from '@/ui/Lightbox';
import { SyncIndicator } from '@/features/sync/SyncIndicator';
import { objectUrl, useMediaQuery, useRelativeTime, useTick } from '@/lib/hooks';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { clinicalExists, stepFor, stepsFor, type StepId } from './steps';
import { hasNativeUndo } from './keys';
import { openSupport, useSupport } from '@/features/support/store';
import { unreadBadge } from '@/features/support/logic';
import { CaseMenu } from './CaseMenu';
import { PhotosStep } from './PhotosStep';
import { PatientStep } from './PatientStep';
import { FindingsStep } from './FindingsStep';
import { ColumnsStep } from './ColumnsStep';
import { JourneyStep } from './JourneyStep';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { PlanStep } from './PlanStep';
import { PlanChapter } from './PlanChapter';
import { DiagnoseStep } from './DiagnoseStep';
import { GuideButton } from '@/features/guide/GuideButton';
import { readDiagnoseProto, readProtoCalm, readProtoTabs } from '@/app/diagnoseProto';
import { TrackStep } from './TrackStep';
import { JustifyStep } from './JustifyStep';
import { NotesStep } from './NotesStep';
// "The shared copy is behind" bar of a shared case (team switch on): its own chunk, loaded only for a shared case.
const TeamSyncBar = lazy(() => import('@/features/team/TeamSyncBar'));
// The Clinical step and every clinical tool's form load on demand, the first time a case with clinical tools opens that step.
const ClinicalStep = lazy(() => import('./ClinicalStep').then((m) => ({ default: m.ClinicalStep })));
// The Diagnose chapter's Records (the same tools as accordion rows): a chunk of its own too.
const RecordsPanel = lazy(() => import('./RecordsPanel').then((m) => ({ default: m.RecordsPanel })));
import { ExportStep } from './ExportStep';
import { PendingBadge, PendingPhotosNotice } from '@/features/drive/PendingPhotos';
import { NewerCopyBar } from '@/features/drive/NewerCopyBar';
import { PatientPageHost } from '@/features/patientPage/ui';
import { TeamChip } from '@/features/team/TeamChip';
import { dotted } from '@/lib/text';
import { SampleBanner } from '@/features/sample/SampleBanner';
import { useSampleExportCue } from '@/features/sample/cue';
import { isSample } from '@/features/sample/flag';

export default function Editor() {
  const mo = useMotionMode();
  const { id = '', step } = useParams();
  const nav = useNavigate();
  const { t, i18n } = useTranslation();
  // Only what this screen draws: "saving…/saved" and the undo history change often and must not redraw the whole case (issue #17).
  const { c, photos, loading, missing, gone, open } = useEditor(useShallow((s) => ({ c: s.c, photos: s.photos, loading: s.loading, missing: s.missing, gone: s.gone, open: s.open })));
  useSpecialties((s) => s.custom);
  const scroller = useRef<HTMLDivElement>(null);
  const wide = useMediaQuery('(min-width: 1024px)');
  // From 640px up everything fits in one row; on a phone the secondary controls move to a second compact row.
  const roomyReal = useMediaQuery('(min-width: 640px)');
  // PROTOTYPE (branch proto/diagnose-simple): on a phone too, the secondary controls (saved time, support, sync, menu) sit in the ONE top row, not in a second row under it
  const proto = !!readDiagnoseProto();
  const roomy = roomyReal || proto;
  const protoTabs = readProtoTabs() ?? (proto ? 'icons' : null);
  const calm = readProtoCalm();
  const keyboardOpen = useKeyboardOpen();
  // The owner can switch the treatment journey off for everyone: the step is then today's plain list of phases, under its old name.
  const journeyOn = useGlobalFeatures().journey;
  const teamsOn = useGlobalFeatures().teams;
  // The owner's switch for the connected flow: seven steps with the chapters Diagnose, Plan and Track, or the earlier ten separate steps.
  const cycleOn = useGlobalFeatures().cycle;
  // with the connected flow the plan step is called just "Plan" (its chapter holds the problems, the plan and its steps)
  const stepName = (sid: StepId) => (sid === 'steps' && journeyOn ? t('journey.stepName') : sid === 'plan' && cycleOn ? t('cycle.plan') : t(`steps.${sid}`));

  useEffect(() => {
    void open(id);
  }, [id, open]);
  useEffect(() => () => useEditor.getState().close(), []);

  // The made-up sample case: a band under the top bar, and a gentle cue on Export the first time it is opened.
  const sample = isSample(c);
  const exportCue = useSampleExportCue(id, sample);
  const sp = c ? getSpecialty(c.specialty) : null;
  const widgetData = c?.widgets;
  // the Clinical step of a template that dropped every tool stays for as long as this case is open once it was there (clearing its last value must not move the dentist away)
  const clinicalSeen = useRef('');
  const steps = useMemo(() => (sp ? stepsFor(sp, widgetData, clinicalSeen.current === id, { cycle: cycleOn }) : []), [sp, widgetData, cycleOn, id]);
  const hasClinical = !!sp && clinicalExists(sp, widgetData, clinicalSeen.current === id);
  if (hasClinical) clinicalSeen.current = id;
  // An address names a step of either flow (an older link, a warning): it opens the step that now holds that work.
  const wanted = step ? stepFor(step as StepId, { cycle: cycleOn }, { hasClinical }) : undefined;
  const current = (steps.find((s) => s.id === wanted)?.id ?? steps[0]?.id ?? 'photos') as StepId;
  const idx = steps.findIndex((s) => s.id === current);
  const go = (sid: StepId) => nav(`/cases/${id}/${sid}`, { replace: false });
  const move = (d: number) => {
    const n = steps[idx + d];
    if (n) go(n.id);
  };

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [current]);

  // Keyboard: undo/redo, save, step navigation.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      // Ctrl+Z belongs to the browser only while typing in a field that has text; from chips and buttons it undoes the last change.
      const typing = hasNativeUndo(e.target as Element | null);
      if (mod && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) useEditor.getState().redo();
        else useEditor.getState().undo();
      } else if (mod && e.key.toLowerCase() === 'y' && !typing) {
        e.preventDefault();
        useEditor.getState().redo();
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void useEditor.getState().flush();
      } else if (e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        const rtl = document.documentElement.dir === 'rtl';
        move((e.key === 'ArrowRight') !== rtl ? 1 : -1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (missing)
    return (
      <EmptyState
        className="mt-20"
        icon={<CircleAlert className="size-6" />}
        // Removed on another device while it was open here: say so (a plain "not found" explains nothing).
        title={gone === 'deleted' ? t('drive.restore.removedElsewhere') : gone === 'trashed' ? t('drive.restore.trashedElsewhere') : t('editor.notFound')}
        body={gone === 'deleted' ? t('drive.restore.removedBody') : gone === 'trashed' ? t('drive.restore.trashedBody') : undefined}
        action={
          <Link to="/cases">
            <Button variant="primary">{t('editor.goToCases')}</Button>
          </Link>
        }
      />
    );
  if (loading || !c || !sp)
    return (
      <div className="grid h-dvh place-items-center">
        <div className="size-6 animate-spin rounded-full border-2 border-line border-t-accent" />
      </div>
    );

  const protoGuide = readDiagnoseProto() ? (['photos', 'patient', 'diagnose', 'plan', 'track', 'notes', 'export'] as const).find((g) => g === current) : undefined;
  const required = steps.filter((s) => !s.optional);
  const doneCount = required.filter((s) => s.done(c, photos)).length;
  const ar = i18n.language === 'ar';

  const clinicalNode = (
    <Suspense fallback={<div className="grid min-h-40 place-items-center"><div className="size-6 animate-spin rounded-full border-2 border-line border-t-accent" /></div>}>
      <ClinicalStep />
    </Suspense>
  );
  const recordsNode = (
    <Suspense fallback={<div className="grid min-h-40 place-items-center"><div className="size-6 animate-spin rounded-full border-2 border-line border-t-accent" /></div>}>
      <RecordsPanel />
    </Suspense>
  );
  const body: Record<StepId, ReactNode> = {
    photos: <PhotosStep />,
    patient: <PatientStep />,
    findings: <FindingsStep />,
    problem: <ColumnsStep kind="problem" />,
    plan: cycleOn ? <PlanChapter /> : <PlanStep />,
    justify: <JustifyStep />,
    steps: journeyOn ? <JourneyStep /> : <ColumnsStep kind="steps" />,
    clinical: clinicalNode,
    diagnose: (
      <DiagnoseStep
        clinical={hasClinical ? recordsNode : null}
        chart={hasClinical ? <Suspense fallback={null}><RecordsPanel mode="chart" /></Suspense> : null}
        others={hasClinical ? <Suspense fallback={null}><RecordsPanel mode="others" /></Suspense> : null}
      />
    ),
    track: <TrackStep />,
    notes: <NotesStep />,
    export: <ExportStep />,
  };

  return (
    <div className="flex h-dvh flex-col">
      {/* Top bar */}
      <header className="safe-top z-[var(--z-sticky)] shrink-0 border-b border-line bg-surface">
        <div className="flex h-16 items-center gap-2 px-2 sm:gap-3 sm:px-4">
          {/* Phones have no side rail: this opens the same menu the rail expands into. */}
          <button
            type="button"
            onClick={() => useNavMenu.getState().show('start')}
            aria-label={t('nav.menu')}
            aria-haspopup="dialog"
            title={t('nav.menu')}
            className="grid size-11 shrink-0 place-items-center rounded-xl text-ink-2 transition-colors hover:bg-surface-2 md:hidden"
          >
            <MenuIcon className="size-5" />
          </button>
          <Link to="/cases" aria-label={t('nav.cases')} className="grid size-11 shrink-0 place-items-center rounded-xl text-ink-2 transition-colors hover:bg-surface-2">
            <ArrowLeft className="size-5 rtl:rotate-180" />
          </Link>
          <SpecialtyIcon id={sp.id} size="sm" className="hidden sm:grid" />
          <div className={proto ? 'min-w-0 flex-1' : 'min-w-0 flex-1 max-sm:min-w-[40%]'}>
            <div data-patient-field title={c.patient.name || undefined} className="truncate text-[15.5px] font-bold leading-tight text-ink">{c.patient.name || t('editor.untitled')}</div>
            <div className="flex items-center gap-2 truncate text-[12.5px] text-ink-3">
              <span className="truncate">{dotted(ar ? sp.nameAr : sp.name, c.casetype)}</span>
              {roomy && <SaveStatus />}
              <TeamChip c={c} />
            </div>
          </div>
          {roomy && (
            <>
              <div className="hidden items-center sm:flex">
                <UndoRedo />
              </div>
              <HelpButton />
              {/* PROTOTYPE: on a phone the saved time already says it, so the sync icon waits for a wider screen */}
              <div className={proto ? 'hidden sm:block' : 'contents'}>
                <SyncIndicator iconOnly={!wide} />
              </div>
              <CaseMenu />
            </>
          )}
          {/* PROTOTYPE (branch proto/diagnose-simple): ONE Guide button in the top bar, above Export, that knows which screen it is on (the buttons inside the screens are gone) */}
          {protoGuide && <GuideButton id={protoGuide} variant={roomyReal ? 'pill' : 'icon'} className="h-9 text-[13px]" />}
          {/* PROTOTYPE: the top-bar Export button is gone from every screen (Review & export has its own Generate button); the Guide takes its place */}
          {current !== 'export' && !readDiagnoseProto() && (
            <Button
              variant="primary"
              icon={<FileDown className="size-4" />}
              className={exportCue.cue ? 'cta-glow cue-gentle' : undefined}
              onClick={() => {
                exportCue.seen();
                go('export');
              }}
              aria-label={t('editor.export')}
            >
              <span className="max-[359px]:hidden">{t('editor.export')}</span>
            </Button>
          )}
        </div>
        {!roomy && (
          <div className="flex h-11 items-center justify-between gap-1 border-t border-line/60 px-3">
            <div className="flex min-w-0 items-center gap-2 truncate text-[12.5px] text-ink-3">
              <SaveStatus lead={false} />
              <TeamChip c={c} />
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <HelpButton />
              <SyncIndicator iconOnly />
              <CaseMenu />
            </div>
          </div>
        )}
        {teamsOn && c.team && (
          <Suspense fallback={null}>
            <TeamSyncBar c={c} />
          </Suspense>
        )}
        {sample && !readProtoCalm() && <SampleBanner step={current} specialty={c.specialty} />}
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Step list — desktop */}
        {wide && (
          <nav className="scroll-thin w-60 shrink-0 overflow-y-auto border-e border-line bg-surface px-3 py-4" aria-label={t('editor.steps')}>
            <Progress done={doneCount} total={required.length} />
            <ol className="mt-4 flex flex-col gap-0.5">
              {steps.map((s, i) => {
                const done = s.done(c, photos);
                const on = s.id === current;
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => go(s.id)}
                      aria-current={on ? 'step' : undefined}
                      className={cx(
                        'flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-start text-[14px] font-medium',
                        'transition-[background-color,color] duration-150',
                        on ? 'bg-accent-soft text-accent-text' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
                      )}
                    >
                      <span
                        className={cx(
                          'grid size-7 shrink-0 place-items-center rounded-lg text-[12px] font-bold',
                          done ? 'bg-accent text-on-accent' : on ? 'bg-surface text-accent-text ring-1 ring-accent/40' : 'bg-surface-2 text-ink-3',
                        )}
                      >
                        {done ? <Check className="size-4" /> : i + 1}
                      </span>
                      <span className="flex-1 truncate">{stepName(s.id)}</span>
                      <s.icon className={cx('size-4 shrink-0', on ? 'text-accent-text' : 'text-ink-3')} />
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Step pills — tablet & phone */}
          {!wide && protoTabs === 'bar' && (
            <nav className="flex shrink-0 flex-col gap-1.5 border-b border-line bg-surface px-3 py-2" aria-label={t('editor.steps')}>
              <div className="flex items-center justify-between text-[13px] font-semibold">
                <span className="text-ink">{stepName(current)}</span>
                <span className="text-ink-3 tnum">
                  {idx + 1}/{steps.length}
                </span>
              </div>
              <div className="flex gap-1">
                {steps.map((s) => {
                  const done = s.done(c, photos);
                  const on = s.id === current;
                  return (
                    <button key={s.id} type="button" onClick={() => go(s.id)} aria-label={stepName(s.id)} aria-current={on ? 'step' : undefined} className="group flex h-6 flex-1 items-center">
                      <span className={cx('h-1.5 w-full rounded-full', on ? 'bg-accent' : done ? 'bg-ink-3/60' : 'bg-line')} />
                    </button>
                  );
                })}
              </div>
            </nav>
          )}
          {!wide && protoTabs === 'icons' && (
            <nav className="no-scrollbar flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-line bg-surface px-2 py-2" aria-label={t('editor.steps')}>
              {steps.map((s) => {
                const done = s.done(c, photos);
                const on = s.id === current;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => go(s.id)}
                    aria-label={stepName(s.id)}
                    aria-current={on ? 'step' : undefined}
                    className={cx(
                      'relative inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full text-[13px] font-semibold',
                      on ? (calm ? 'bg-surface-2 px-3 text-ink ring-1 ring-line' : 'bg-accent px-3 text-on-accent') : 'w-9 text-ink-2 hover:bg-surface-2',
                    )}
                  >
                    <s.icon className="size-[18px]" />
                    {on && stepName(s.id)}
                    {done && !on && <Check className="absolute -end-0.5 -top-0.5 size-3.5 rounded-full bg-surface text-ink-3" />}
                  </button>
                );
              })}
            </nav>
          )}
          {!wide && !protoTabs && (
            <nav className="no-scrollbar flex shrink-0 gap-1.5 overflow-x-auto border-b border-line bg-surface px-3 py-2" aria-label={t('editor.steps')}>
              {steps.map((s) => {
                const done = s.done(c, photos);
                const on = s.id === current;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => go(s.id)}
                    ref={(el) => {
                      if (on && el) el.scrollIntoView({ block: 'nearest', inline: 'center' });
                    }}
                    className={cx(
                      'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold transition-colors duration-150 pointer-coarse:h-11',
                      on ? 'bg-accent text-on-accent' : done ? 'bg-accent-soft text-accent-text' : 'bg-surface-2 text-ink-2',
                    )}
                  >
                    {done && !on ? <Check className="size-3.5" /> : <s.icon className="size-3.5" />}
                    {stepName(s.id)}
                  </button>
                );
              })}
            </nav>
          )}

          <div className="relative flex min-h-0 flex-1">
            <div ref={scroller} className="scroll-thin relative min-w-0 flex-1 overflow-y-auto overscroll-y-contain [--fold-top:0px] [overflow-anchor:auto]">
              <h1 className="sr-only">
                {c.patient.name || t('editor.untitled')} — {stepName(current)}
              </h1>
              <PendingPhotosNotice />
              {current !== 'photos' && current !== 'export' && <PhotoStrip specialty={sp} step={current} />}
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={current}
                  initial={{ opacity: 0, y: mo.y(8) }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, transition: { duration: mo.d(0.08) } }}
                  transition={{ duration: mo.d(0.18), ease: [0.2, 0.8, 0.2, 1] }}
                  className={cx('mx-auto w-full px-4 pb-28 pt-6 sm:px-6 lg:pb-16 lg:pt-8', current === 'export' || current === 'photos' ? 'max-w-[1100px]' : cycleOn && (current === 'diagnose' || current === 'plan' || current === 'track') ? 'max-w-[820px] xl:max-w-[1240px]' : 'max-w-[820px]')}
                >
                  {body[current]}
                  {/* Desktop footer navigation */}
                  <div className="mt-10 hidden items-center justify-between border-t border-line pt-5 lg:flex">
                    <Button variant="ghost" icon={<ChevronLeft className="size-4 rtl:rotate-180" />} disabled={idx <= 0} onClick={() => move(-1)}>
                      {idx > 0 ? stepName(steps[idx - 1].id) : t('common.back')}
                    </Button>
                    {idx < steps.length - 1 && (
                      <Button variant="primary" onClick={() => move(1)}>
                        {stepName(steps[idx + 1].id)}
                        <ChevronRight className="size-4 rtl:rotate-180" />
                      </Button>
                    )}
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>
            {/* "A newer version of this case is on your other device": floats over the bottom of this area, so nothing moves. */}
            <NewerCopyBar />
          </div>
        </div>
      </div>

      {/* Bottom bar — phone & tablet */}
      {!wide && !keyboardOpen && (
        <div className="safe-bottom z-[var(--z-sticky)] flex shrink-0 items-center gap-2 border-t border-line bg-surface px-3 py-2.5">
          <IconButton label={t('common.back')} variant="secondary" disabled={idx <= 0} onClick={() => move(-1)}>
            <ChevronLeft className="size-5 rtl:rotate-180" />
          </IconButton>
          {/* PROTOTYPE: undo and redo live in ONE place: the top bar from 640 px up, this bar on a phone */}
          <div className={proto ? 'flex flex-1 items-center justify-center gap-1 sm:hidden' : 'flex flex-1 items-center justify-center gap-1'}>
            <UndoRedo />
          </div>
          {proto && <div className="hidden flex-1 sm:block" />}
          <div className="text-[12.5px] font-semibold text-ink-3 tnum">
            {idx + 1}/{steps.length}
          </div>
          {idx < steps.length - 1 ? (
            <Button variant={calm ? 'secondary' : 'primary'} onClick={() => move(1)}>
              {t('common.next')}
              <ChevronRight className="size-4 rtl:rotate-180" />
            </Button>
          ) : (
            <span className="w-10" />
          )}
        </div>
      )}
      {/* One "Patient page" dialog for the whole editor: opened from the journey step, the case menu or the library. */}
      <PatientPageHost />
    </div>
  );
}

function Progress({ done, total }: { done: number; total: number }) {
  const { t } = useTranslation();
  const pct = total ? done / total : 0;
  const r = 17;
  const C = 2 * Math.PI * r;
  return (
    <div className="flex items-center gap-3 rounded-xl bg-surface-2 p-3">
      <svg viewBox="0 0 40 40" className="size-10 -rotate-90" aria-hidden>
        <circle cx="20" cy="20" r={r} fill="none" stroke="var(--border)" strokeWidth="4" />
        <circle cx="20" cy="20" r={r} fill="none" stroke="var(--accent)" strokeWidth="4" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - pct)} style={{ transition: 'stroke-dashoffset 300ms ease-out' }} />
      </svg>
      <div className="min-w-0">
        <div className="text-[15px] font-bold text-ink tnum">{Math.round(pct * 100)}%</div>
        <div className="text-[12px] leading-tight text-ink-3">{t('editor.progress', { done, total })}</div>
      </div>
    </div>
  );
}

/** Opens the support chat from the top bar (the floating bubble is hidden in the editor so it never covers Next). */
function HelpButton() {
  const { t } = useTranslation();
  const enabled = useSupport((s) => s.enabled);
  const unread = useSupport((s) => s.unread);
  if (!enabled) return null;
  const label = unread > 0 ? t('support.openUnread', { count: unread }) : t('support.open');
  return (
    <button
      type="button"
      onClick={openSupport}
      aria-label={label}
      title={t('support.open')}
      className="relative grid size-11 shrink-0 place-items-center rounded-xl text-ink-2 transition-colors hover:bg-surface-2"
    >
      <MessageCircle className="size-5" aria-hidden />
      {unread > 0 && (
        <span className="absolute end-0.5 top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-danger px-1 text-[10.5px] font-bold leading-none text-white ring-2 ring-surface tnum" aria-hidden>
          {unreadBadge(unread)}
        </span>
      )}
    </button>
  );
}

function UndoRedo() {
  const { t } = useTranslation();
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  return (
    <>
      <IconButton label={`${t('common.undo')} (Ctrl+Z)`} size="sm" disabled={!canUndo} onClick={() => useEditor.getState().undo()}>
        <Undo2 className="size-[18px] rtl:-scale-x-100" />
      </IconButton>
      <IconButton label={`${t('common.redo')} (Ctrl+Shift+Z)`} size="sm" disabled={!canRedo} onClick={() => useEditor.getState().redo()}>
        <Redo2 className="size-[18px] rtl:-scale-x-100" />
      </IconButton>
    </>
  );
}

function SaveStatus({ lead = true }: { lead?: boolean }) {
  const { t } = useTranslation();
  const save = useEditor((s) => s.save);
  const savedAt = useEditor((s) => s.savedAt);
  const rel = useRelativeTime();
  useTick(20_000);
  const dot = lead ? '· ' : '';
  if (save === 'saving') return <span className="shrink-0 text-ink-3">{dot}{t('common.saving')}</span>;
  if (save === 'error') return <span className="shrink-0 text-danger">{dot}!</span>;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-ink-3" title={t('common.saved')}>
      {dot}<Cloud className="size-3.5" /> {rel(savedAt)}
    </span>
  );
}

/** Sticky reference strip of the case photos while filling the other steps. */
function PhotoStrip({ specialty, step }: { specialty: Specialty; step: StepId }) {
  const { t } = useTranslation();
  const all = useEditor((s) => s.photos).filter((p) => p.category !== 'unused');
  // PROTOTYPE (branch proto/diagnose-simple): the strip puts the photos this step needs first (Patient: the face; Diagnose and Plan: the mouth and the x-rays; Track: the treatment photos), with a thin line between kinds
  const cats = photoCategoriesFor(specialty);
  const kindOf = (p: (typeof all)[number]) => cats.find((x) => x.id === p.category)?.kind ?? 'other';
  const smartOrder: Record<string, string[]> = {
    patient: ['face', 'profile', 'intra'],
    diagnose: ['intra', 'opg', 'ceph', 'rad', 'face'],
    plan: ['intra', 'opg', 'ceph', 'rad', 'face'],
    track: ['during', 'final', 'intra', 'face'],
  };
  const wanted = smartOrder[step] ?? [];
  const rank = (p: (typeof all)[number]) => {
    const i = wanted.indexOf(kindOf(p));
    return i < 0 ? wanted.length : i;
  };
  const photos = readDiagnoseProto() ? [...all].sort((a, b) => rank(a) - rank(b)) : all;
  const openLb = useLightbox((s) => s.open);
  const strip = useRef<HTMLDivElement>(null);
  const shown = photos.length > 0;
  // The bar stays at the top of the page; an open step's header (ui/fold.tsx) sticks under it: tell the page how tall it is (`--fold-top`), whatever the width.
  useLayoutEffect(() => {
    const el = strip.current;
    const page = el?.parentElement;
    if (!el || !page) return;
    const set = () => page.style.setProperty('--fold-top', `${el.offsetHeight}px`);
    set();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(set) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      page.style.removeProperty('--fold-top');
    };
  }, [shown]);
  if (!photos.length) return null;
  const items = photos.map((p) => ({ src: objectUrl(p.blob)!, caption: p.name }));
  return (
    <div ref={strip} className="sticky top-0 z-[var(--z-sticky)] border-b border-line bg-bg/90 backdrop-blur">
      <div className="no-scrollbar mx-auto flex max-w-[1100px] items-center gap-2 overflow-x-auto px-4 py-2 sm:px-6">
        <span className="shrink-0 text-[12px] font-semibold text-ink-3">{t('editor.reference')}</span>
        {photos.map((p, i) => (
          <Fragment key={p.id}>
            {readDiagnoseProto() && i > 0 && kindOf(p) !== kindOf(photos[i - 1]!) && <span aria-hidden className="h-8 w-px shrink-0 bg-line" />}
            <button
              type="button"
              onClick={() => openLb(items, i)}
              title={t('editor.referenceHint')}
              className="relative size-12 shrink-0 overflow-hidden rounded-lg border border-line bg-surface-2 transition-transform duration-150 hover:scale-105"
            >
              <img data-patient-photo src={thumbUrl(p)} alt="" className="size-full object-cover" loading="lazy" />
              {p.pending && <PendingBadge />}
            </button>
          </Fragment>
        ))}
      </div>
    </div>
  );
}
