import { Suspense, lazy, useEffect, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, CheckCircle2, MoreHorizontal, PencilLine, Plus, RotateCcw, X } from 'lucide-react';
import { useEditor, getSpecialty, allSpecialties } from '@/app/stores';
import { caseValues } from '@/features/learning/engine';
import { Button, Card, Field, IconButton, Input, SectionTitle, cx, inputCls } from '@/ui/primitives';
import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { SpecialistField } from './SpecialistField';
import { useGlobalFeatures } from '@/features/appconfig/store';

// "Share the case" for a picked colleague (team switch on): the sharing dialog is its own chunk, fetched when first needed.
const InviteDialog = lazy(() => import('@/features/team/InviteDialog').then((m) => ({ default: m.InviteDialog })));
import { ChipInput, type ChipValue } from '@/ui/ChipInput';
import { Dialog, Menu, confirmDialog, toast, type MenuItem } from '@/ui/overlays';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { chipKey } from '@/lib/chipAlias';
import { slotKey } from '@/features/templates/identity';
import type { Specialty } from '@/features/specialties/catalog';
import { deriveJourney, hiddenStages, stageSettings, toDateInput, NOTE_MAX, TITLE_MAX, type StageView, type StepStatus } from '../journey';
import { PatientPageButton, PatientPageUpdateBar } from '@/features/patientPage/ui';
import { TeamPageButton } from '@/features/team/TeamPageButton';
import { JourneyTimeline } from './JourneyTimeline';
import { PlanStepsStrip } from './PlanStepsStrip';
import { StepPhotosRow, usablePhotoIds } from './StepPhotos';
import { addOwnStage, addStageFrom, bringBackStage, changeDoneDate, changeNextVisit, changeNote, changeOwner, clearSpecialist, dropStage, inviteSpecialist, pickSpecialist, renameStage, setStageChips, shiftStage, specialistNotified, tapStep } from './journeyActions';

/** The element id a stage card can be scrolled to by (a stage id has a colon in it). */
const cardId = (stageId: string) => `journey-stage-${stageId.replace(':', '-')}`;

function scrollToStage(stageId: string) {
  // Wait for the new card to be on screen first.
  setTimeout(() => {
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(cardId(stageId))?.scrollIntoView?.({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  }, 50);
}

/**
 * "Treatment journey": the steps step grown into ordered stages. The phases of the case's specialty are the first stages; "Add stage" brings in
 * a stage from another specialty. Each step is the same chip as before with a status ring on it (tap: planned, done, skipped, planned).
 * Everything shown comes from `deriveJourney`; every change goes through `journeyActions`.
 */
export function JourneyStep() {
  const { t, i18n } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const storePhotos = useEditor((s) => s.photos);
  // A link to a photo that is gone (or in "Don't use") is not shown.
  const photoIds = useMemo(() => usablePhotoIds(storePhotos, c.specialty), [storePhotos, c.specialty]);
  const view = deriveJourney(c, sp, { untitled: (n) => t('journey.untitled', { n }), photoIds });
  const ctx = caseValues(c);
  const [adding, setAdding] = useState(false);
  const lang = i18n.language === 'ar' ? 'ar' : 'en';

  return (
    <div className="flex flex-col gap-6">
      <SectionTitle title={t('journey.title')} subtitle={t('journey.subtitle')} />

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

      <PlanStepsStrip stages={view.stages} onGo={scrollToStage} />

      <div className="flex flex-col gap-4">
        {view.stages.map((stage, i) => (
          <StageCard key={stage.id} stage={stage} index={i} count={view.stages.length} ctx={ctx} caseSpecialty={c.specialty} sp={sp} lang={lang} />
        ))}
      </div>

      <div>
        <Button variant="secondary" size="lg" icon={<Plus className="size-4" />} onClick={() => setAdding(true)} className="max-sm:w-full">
          {t('journey.addStage')}
        </Button>
      </div>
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
      <PatientPageUpdateBar />
    </div>
  );
}

/** "Next: <first planned step of the first unfinished stage> · <its owner>", or the words for "nothing left" and "nothing yet". */
function NextLine({ view }: { view: ReturnType<typeof deriveJourney> }) {
  const { t } = useTranslation();
  const next = view.next;
  const text = next ? (next.owner ? t('journey.nextWithOwner', { step: next.text, owner: next.owner }) : t('journey.next', { step: next.text })) : view.complete ? t('journey.allDone') : t('journey.firstStep');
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
        <div className="w-44">
          <Input id={id} type="date" value={value ?? ''} onChange={(e) => changeNextVisit(e.target.value || null)} />
        </div>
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
}

function StageCard({ stage, index, count, ctx, caseSpecialty, sp, lang }: StageCardProps) {
  const { t, i18n } = useTranslation();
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

  // The chips look exactly as before. A phase suggests from all of the case's phases; an added stage from ITS specialty's phases, which are
  // only suggestions (nothing is filled in for the dentist).
  const slot = stage.id.slice(2);
  const phaseCol = isAdded ? undefined : sp.steps.find((col, i) => slotKey(col, i) === slot);
  // A stage the dentist wrote with "No suggestions" offers no presets (its specialty is only a placeholder).
  const noSuggest = isAdded && !!stage.noSuggest;
  const presets = useMemo(
    () => (noSuggest ? [] : isAdded ? [...new Set(specialty.steps.flatMap((col) => col.presets))] : (phaseCol?.presets ?? [])),
    [noSuggest, isAdded, specialty, phaseCol],
  );
  const firstSlot = specialty.steps[0] ? slotKey(specialty.steps[0], 0) : '0';
  // Own stages learn under their own key, so what the dentist types there never mixes into a specialty's suggestions.
  const field = noSuggest ? 'own|steps' : isAdded ? `${stage.specialty}|steps.${firstSlot}` : `${caseSpecialty}|steps.${slot}`;
  const suggest = noSuggest ? { pool: 'own|', poolPresets: [] } : isAdded ? { pool: `${stage.specialty}|`, poolPresets: presets } : { pool: `${caseSpecialty}|`, poolPresets: sp.steps.flatMap((col) => col.presets) };

  const values: ChipValue[] = stage.steps.map((s) => ({ text: s.text, hl: s.hl }));
  const statusByKey = new Map(stage.steps.map((s) => [s.key, s.status]));
  const statusOf = (text: string): StepStatus => statusByKey.get(chipKey(text)) ?? 'planned';
  const doneSteps = stage.steps.filter((s) => s.status === 'done');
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
  // Every stage can be renamed and removed in this case; only a stage the dentist added can also be moved (a phase's place comes from the template).
  const items: MenuItem[] = [
    { label: t('journey.rename'), onSelect: () => setRenaming(true) },
    ...(isAdded
      ? [
          { label: t('journey.moveUp'), onSelect: () => shiftStage(stage.id, -1), disabled: index === 0 },
          { label: t('journey.moveDown'), onSelect: () => shiftStage(stage.id, 1), disabled: index === count - 1 },
        ]
      : []),
    { label: t('journey.remove'), onSelect: () => void remove(), danger: true, separatorBefore: true },
  ];
  const fmt = new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

  return (
    <Card as="section" id={cardId(stage.id)} aria-labelledby={headingId} data-stage={stage.id} data-state={stage.state} className="scroll-mt-4 p-4 sm:p-5">
      <div className="mb-3 flex items-center gap-2.5">
        <span
          className={cx(
            'grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-bold',
            stage.state === 'done' ? 'bg-ok-soft text-ok' : 'bg-accent-soft text-accent-text',
          )}
        >
          {stage.state === 'done' ? <Check className="size-3.5" aria-hidden /> : index + 1}
        </span>
        <h3 id={headingId} className="min-w-0 flex-1 truncate text-[14.5px] font-bold text-ink" title={stage.title}>
          {stage.title}
        </h3>
        {isAdded && !noSuggest && specialtyName !== stage.title && (
          <span className="max-w-[9rem] shrink-0 truncate rounded-full bg-surface-2 px-2.5 py-0.5 text-[12px] font-semibold text-ink-2">{specialtyName}</span>
        )}
        {stage.total > 0 && (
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
      {stage.total > 0 && (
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
        highlightable
        reorderable
        editable
        suggest={suggest}
        context={ctx}
        statusOf={statusOf}
        onStatus={(text) => tapStep(t, stage.id, text)}
      />

      <StepPhotosRow stage={stage} />

      {doneSteps.length > 0 && (
        <div data-done-steps className="mt-3 border-t border-line pt-2.5">
          <div className="text-[12px] font-semibold text-ink-3">{t('journey.doneSteps')}</div>
          <ul className="mt-1 flex flex-col">
            {doneSteps.map((s) => (
              <li key={s.key} className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-ink-2">
                  <Check className="size-3.5 shrink-0 text-ok" aria-hidden />
                  <span className="truncate">{s.text}</span>
                  {s.photos.length > 0 && <span className="shrink-0 text-ink-3 tnum">{t('journey.photos.count', { count: s.photos.length })}</span>}
                </span>
                <DoneDate text={s.text} at={s.doneAt} stageId={stage.id} label={s.doneAt ? fmt.format(new Date(s.doneAt)) : t('journey.pickDate')} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <label className="mt-3 flex flex-col gap-1">
        <span className="text-[12px] font-semibold text-ink-3">{t('journey.note')}</span>
        <Input value={settings.note} maxLength={NOTE_MAX} placeholder={t('journey.notePh')} onChange={(e) => changeNote(stage.id, e.target.value)} autoComplete="off" />
      </label>
    </Card>
  );
}

/**
 * The date a step was done, written in the app language. It is a quiet text button; the real (native) date input lies invisibly over it, so a
 * tap opens the device's own date picker.
 */
function DoneDate({ stageId, text, at, label }: { stageId: string; text: string; at: number | null; label: string }) {
  const { t } = useTranslation();
  return (
    <span className="relative inline-flex min-h-9 shrink-0 items-center rounded-lg px-2 text-[12.5px] font-semibold text-accent-text hover:bg-accent-soft focus-within:ring-[3px] focus-within:ring-accent/30 pointer-coarse:min-h-11">
      <span aria-hidden className="tnum">
        {label}
      </span>
      <input
        type="date"
        value={at ? toDateInput(at) : ''}
        aria-label={t('journey.doneDateLabel', { step: text })}
        onChange={(e) => changeDoneDate(stageId, text, e.target.value)}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker?.();
          } catch {
            /* the browser only opens it from a tap; the input still works by typing */
          }
        }}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
      />
    </span>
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
  // Always opens at the list, with an empty form.
  useEffect(() => {
    if (!open) return;
    setStep('pick');
    setName('');
    setFrom('');
    setTried(false);
  }, [open]);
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
      title={own ? t('journey.ownTitle') : t('journey.addStageTitle')}
      description={own ? t('journey.ownIntro') : t('journey.addStageHint')}
      size={own ? 'md' : 'lg'}
      footer={
        own ? (
          <>
            <Button variant="ghost" onClick={() => setStep('pick')}>
              {t('common.back')}
            </Button>
            <Button variant="primary" icon={<Plus className="size-4" aria-hidden />} onClick={add}>
              {t('journey.addStage')}
            </Button>
          </>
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
