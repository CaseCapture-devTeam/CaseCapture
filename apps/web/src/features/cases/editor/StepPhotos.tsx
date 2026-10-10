import { useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Check, FolderOpen, ImagePlus, Images, Plus } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { addPhotos } from '@/features/photos/service';
import { PhotoPickerDialog } from '@/features/photos/PhotoPickerDialog';
import { Button, Segmented, cx } from '@/ui/primitives';
import { Dialog, Menu, confirmDialog, toast, type MenuItem } from '@/ui/overlays';
import { useLightbox } from '@/ui/Lightbox';
import { objectUrl, useMediaQuery } from '@/lib/hooks';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { STEP_PHOTOS_MAX, unlinkedBucketPhotos, type JourneyView, type StageView, type StepPhotoRole, type StepView } from '../journey';
import { changeStepPhotoRole, linkStepPhotos, moveStepPhoto, pickStepPhotos, unlinkStepPhoto } from './journeyActions';
import { removePhoto } from './usePhotoActions';
import { StepTeethDialog, StepTeethLine, useCaseTeeth } from './StepTeeth';
import { useEditorWords } from './useEditorWords';

/** The most photos that are picked from the case in one go. */
const PICK_MAX = 12;

const ROLES: StepPhotoRole[] = ['before', 'during', 'after'];

/** The ids of the photos a journey may show: not the ones in "Don't use", and not the ones in a category the specialty no longer has. */
export function usablePhotoIds(photos: readonly PhotoRecord[], specialty: string): Set<string> {
  const known = new Set(photoCategoriesFor(getSpecialty(specialty)).map((x) => x.id));
  return new Set(photos.filter((p) => known.has(p.category) && p.category !== 'unused').map((p) => p.id));
}

/** The step a photo is added to by default: the one still to do first (the "now" step), else the last one. */
export const nowStep = (steps: readonly StepView[]): StepView | undefined => steps.find((s) => s.status === 'planned') ?? steps[steps.length - 1];

/**
 * What a photo added to this step shows, to begin with: During, or After when the step is ticked and already has a Before (and no After yet), because that is the
 * photo the dentist takes then. The dentist can change it in the sheet before adding.
 */
export const defaultRoleFor = (step: StepView | undefined): StepPhotoRole =>
  step && step.status === 'done' && step.photos.some((x) => x.role === 'before') && !step.photos.some((x) => x.role === 'after') ? 'after' : 'during';

/**
 * Under the steps of a stage: the photos of each step as small pictures with a word for what they show (Before / During / After), a menu on
 * each picture, and "Add photo". Everything is read from `deriveJourney` (the stage) and the case's photos; every change goes through
 * `journeyActions`, so it is saved, can be undone and reaches the backup like any other edit.
 */
export function StepPhotosRow({ stage }: { stage: StageView }) {
  const { t } = useTranslation();
  const { say } = useEditorWords();
  const photos = useEditor((s) => s.photos);
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  const [adding, setAdding] = useState(false);
  const [teethFor, setTeethFor] = useState<{ key?: string } | null>(null);
  const { system, dentition } = useCaseTeeth(useEditor((s) => s.c));
  if (stage.steps.length === 0) return null;
  // A step is listed when it has photos or teeth; a step with neither only has the two compact buttons of the header.
  const groups = stage.steps.map((step) => ({ step, list: step.photos.flatMap((x) => (byId.has(x.id) ? [{ photo: byId.get(x.id)!, role: x.role }] : [])) })).filter((g) => g.list.length > 0 || g.step.teeth.length > 0);

  return (
    <div data-step-photos className="mt-3 border-t border-line pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] font-semibold text-ink-3">{t('journey.photos.rowLabel')}</span>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon={<Plus className="size-4" aria-hidden />} onClick={() => setTeethFor({})} className="pointer-coarse:min-h-11" data-step-teeth-open>
            {t('journey.teeth.add')}
          </Button>
          <Button size="sm" variant="secondary" icon={<ImagePlus className="size-4" aria-hidden />} onClick={() => setAdding(true)} className="pointer-coarse:min-h-11">
            {t('journey.photos.add')}
          </Button>
        </div>
      </div>
      {groups.length > 0 && (
        <div className="mt-2.5 flex flex-col gap-3">
          {groups.map(({ step, list }) => (
            <section key={step.key} aria-label={t('journey.photos.group', { step: say(step.text) })} data-step-group={step.key}>
              <h4 className="mb-1.5 flex min-w-0 items-baseline gap-2 text-[12.5px] font-semibold text-ink-2">
                <span className="min-w-0 truncate">
                  <bdi>{say(step.text)}</bdi>
                </span>
                {list.length > 0 && <span className="shrink-0 font-normal text-ink-3 tnum">{t('journey.photos.count', { count: list.length })}</span>}
              </h4>
              <div className="mb-1.5">
                <StepTeethLine step={step} system={system} dentition={dentition} onEdit={() => setTeethFor({ key: step.key })} />
              </div>
              <ul className="flex flex-wrap gap-2">
                {list.map(({ photo, role }) => (
                  <li key={photo.id}>
                    <StepThumb stageId={stage.id} step={step} photo={photo} role={role} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <StepPhotoSheet stage={stage} open={adding} onOpenChange={setAdding} />
      <StepTeethDialog stage={stage} open={teethFor !== null} onOpenChange={(o) => !o && setTeethFor(null)} initialKey={teethFor?.key} />
    </div>
  );
}

/** One picture on a step: the word for its role along the bottom, and a menu (change what it shows, view, remove from the step, delete). */
export function StepThumb({ stageId, step, photo, role, small }: { stageId: string; step: StepView; photo: PhotoRecord; role: StepPhotoRole; small?: boolean }) {
  const { t } = useTranslation();
  const openLb = useLightbox((s) => s.open);
  const word = t(`journey.photos.roles.${role}`);
  const items: MenuItem[] = [
    ...ROLES.map((r) => ({
      label: t(`journey.photos.markAs.${r}`),
      icon: r === role ? <Check aria-hidden /> : <span aria-hidden />,
      onSelect: () => changeStepPhotoRole(stageId, step.text, photo.id, r),
    })),
    { label: t('journey.photos.view'), onSelect: () => openLb([{ src: objectUrl(photo.blob)!, caption: photo.name }], 0), separatorBefore: true },
    { label: t('journey.photos.removeFromStep'), onSelect: () => unlinkStepPhoto(stageId, step.text, photo.id) },
    {
      label: t('journey.photos.deletePhoto'),
      danger: true,
      onSelect: async () => {
        const ok = await confirmDialog({ title: t('journey.photos.deleteTitle'), body: t('journey.photos.deleteBody'), confirmLabel: t('journey.photos.deleteConfirm'), danger: true });
        if (ok) await removePhoto(photo, t);
      },
    },
  ];
  return (
    <Menu
      align="start"
      trigger={
        <button
          type="button"
          data-step-photo={photo.id}
          data-role={role}
          aria-label={t('journey.photos.thumb', { role: word, name: photo.name })}
          className={cx('relative block overflow-hidden rounded-lg border border-line bg-surface-2 outline-none focus-visible:ring-[3px] focus-visible:ring-accent/40', small ? 'size-12' : 'size-[72px] pointer-coarse:size-20')}
        >
          <img data-patient-photo src={thumbUrl(photo)} alt="" draggable={false} loading="lazy" className={cx('size-full', photo.composite ? 'object-contain' : 'object-cover')} />
          <span aria-hidden className="absolute inset-x-0 bottom-0 truncate bg-rail/80 px-1 py-0.5 text-center text-[11px] font-semibold leading-tight text-white">
            {word}
          </span>
        </button>
      }
      items={items}
    />
  );
}

/**
 * The pictures of one step, in a thin strip inside the step's own row (Track): each with its word (Before / During / After) and the thumbnail menu. A step without
 * pictures has no strip. The whole strip is a "chip action": a press on it never starts a drag of the row and never ticks it.
 */
export function StepPhotoStrip({ stageId, step }: { stageId: string; step: StepView }) {
  const { t } = useTranslation();
  const { say } = useEditorWords();
  const photos = useEditor((s) => s.photos);
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  const list = step.photos.flatMap((x) => (byId.has(x.id) ? [{ photo: byId.get(x.id)!, role: x.role }] : []));
  if (!list.length) return null;
  return (
    <span data-chip-action data-step-strip={step.key} role="group" aria-label={t('journey.photos.group', { step: say(step.text) })} className="flex flex-wrap gap-2 border-t border-line px-3 py-2">
      {list.map(({ photo, role }) => (
        <StepThumb key={photo.id} stageId={stageId} step={step} photo={photo} role={role} small />
      ))}
    </span>
  );
}

/**
 * "Add photo" of a step. With `stepKey` (the camera button on a step's row in Track) the sheet is already on that step: no step to choose, the title says which one,
 * and "From this case's photos" shows the photos the step has ticked (taking a tick off takes the photo off the step). Without it (the whole journey) the dentist first
 * chooses the step (the one to do now is ready). Either way what the photos show comes next (see `defaultRoleFor`), then they are taken from this case or from the camera /
 * files. A photo taken or chosen from files lands in the case's "Treatment-step photos" and is linked to the step.
 */
export function StepPhotoSheet({ stage, open, onOpenChange, stepKey }: { stage: StageView; open: boolean; onOpenChange: (o: boolean) => void; stepKey?: string }) {
  const { say } = useEditorWords();
  const { t } = useTranslation();
  const storePhotos = useEditor((s) => s.photos);
  const specialty = useEditor((s) => s.c?.specialty ?? '');
  const touch = useMediaQuery('(pointer: coarse)');
  const roleId = useId();
  const fixed = stepKey !== undefined;
  const [key, setKey] = useState('');
  const [role, setRole] = useState<StepPhotoRole>('during');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const filesRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  // Every time the sheet opens it starts from the step it is for (else the "now" step) and its ready role (During unless the step is done and has a Before).
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      const first = fixed ? stage.steps.find((s) => s.key === stepKey) : nowStep(stage.steps);
      setKey(first?.key ?? '');
      setRole(fixed ? defaultRoleFor(first) : 'during');
      setError('');
    }
  }
  const step = fixed ? stage.steps.find((s) => s.key === stepKey) : (stage.steps.find((s) => s.key === key) ?? nowStep(stage.steps));
  const cats = useMemo(() => photoCategoriesFor(getSpecialty(specialty)), [specialty]);

  const done = (ids: string[]) => {
    if (!step || !ids.length) return;
    linkStepPhotos(stage.id, step.text, ids, role);
    toast(t('journey.photos.added', { count: ids.length, step: say(step.text) }));
    onOpenChange(false);
  };
  /** The ticks of the picker of a fixed step: what is new goes onto the step, what lost its tick comes off. */
  const picked = (ids: string[]) => {
    if (!step) return;
    if (!fixed) return done(ids);
    const was = step.photos.map((x) => x.id);
    const add = ids.filter((id) => !was.includes(id));
    pickStepPhotos(stage.id, step.text, add, was.filter((id) => !ids.includes(id)), role);
    if (add.length) toast(t('journey.photos.added', { count: add.length, step: say(step.text) }));
    onOpenChange(false);
  };

  const ingest = async (files: File[]) => {
    const cur = useEditor.getState().c;
    if (!cur || !step || !files.length) return;
    setError('');
    setBusy({ done: 0, total: files.length });
    try {
      const added = await addPhotos(cur.id, cur.specialty, photoCategoriesFor(getSpecialty(cur.specialty)), files, (d, total) => setBusy({ done: d, total }), { category: 'steps' });
      await useEditor.getState().refreshPhotos();
      if (!added.length) setError(t('journey.photos.unreadable'));
      else done(added.map((p) => p.id));
    } catch (e) {
      console.error('Could not add the step photos', e);
      setError(t('journey.photos.failed'));
    } finally {
      setBusy(null);
    }
  };
  const fromInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    void ingest(files);
  };
  const caseButton = (primary: boolean) => (
    <Button key="case" size="lg" variant={primary ? 'primary' : 'secondary'} disabled={!!busy || !step} icon={<Images className="size-[18px]" aria-hidden />} onClick={() => setPicking(true)} className="min-h-11">
      {t('journey.photos.fromCase')}
    </Button>
  );
  const filesButton = (primary: boolean) => (
    <Button key="files" size="lg" variant={primary ? 'primary' : 'secondary'} disabled={!!busy || !step} icon={<FolderOpen className="size-[18px]" aria-hidden />} onClick={() => filesRef.current?.click()} className="min-h-11">
      {t('journey.photos.fromFiles')}
    </Button>
  );

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(o) => !busy && onOpenChange(o)}
        // the step's own words are isolated, so a Latin name keeps its order inside an Arabic title (and the other way round)
        title={fixed ? t('journey.photos.sheetTitleFor', { step: `\u2068${say(step?.text ?? '')}\u2069` }) : t('journey.photos.sheetTitle')}
        description={fixed ? t('journey.photos.sheetHintFor') : t('journey.photos.sheetHint')}
        size="sm"
      >
        <div data-step-photo-sheet={fixed ? stepKey : ''} className="flex flex-col gap-4 pt-1">
          {!fixed && (
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-semibold text-ink-2">{t('journey.photos.step')}</span>
              <select
                value={step?.key ?? ''}
                onChange={(e) => setKey(e.target.value)}
                disabled={!!busy}
                className="h-11 w-full rounded-[10px] border border-line bg-surface px-3 pe-8 text-[14px] text-ink"
              >
                {stage.steps.map((s) => (
                  <option key={s.key} value={s.key}>
                    {say(s.text)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div role="group" aria-labelledby={roleId} className="flex flex-col gap-1.5">
            <span id={roleId} className="text-[13px] font-semibold text-ink-2">
              {t('journey.photos.role')}
            </span>
            <Segmented size="lg" value={role} onChange={setRole} className="w-full [&>button]:flex-1" options={ROLES.map((r) => ({ value: r, label: t(`journey.photos.roles.${r}`) }))} />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {/* the filled button is the way the dentist most likely takes: a step's own sheet starts with the camera or files, the whole journey's with the case's photos */}
            {fixed ? [filesButton(true), caseButton(false)] : [caseButton(true), filesButton(false)]}
            {touch && (
              <Button size="lg" variant="secondary" disabled={!!busy || !step} icon={<Camera className="size-[18px]" aria-hidden />} onClick={() => cameraRef.current?.click()} className="min-h-11 sm:col-span-2">
                {t('journey.photos.takePhoto')}
              </Button>
            )}
          </div>
          <input ref={filesRef} data-step-photo-files type="file" accept="image/*" multiple className="hidden" onChange={fromInput} />
          <input ref={cameraRef} data-step-photo-camera type="file" accept="image/*" capture="environment" className="hidden" onChange={fromInput} />
          {busy && (
            <p role="status" className="flex items-center gap-2.5 text-[13.5px] font-semibold text-accent-text tnum">
              <span className="size-4 animate-spin rounded-full border-2 border-line border-t-accent" aria-hidden />
              {t('journey.photos.adding', busy)}
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-[13px] font-semibold text-danger">
              {error}
            </p>
          )}
        </div>
      </Dialog>
      <PhotoPickerDialog
        open={picking}
        onClose={() => setPicking(false)}
        photos={storePhotos}
        cats={cats}
        mode="multi"
        max={fixed ? STEP_PHOTOS_MAX : PICK_MAX}
        selected={fixed && step ? step.photos.map((x) => x.id) : []}
        onApply={(ids) => {
          setPicking(false);
          picked(ids);
        }}
        title={t('journey.photos.pickTitle')}
        hint={fixed ? t('journey.photos.pickHintFor') : t('journey.photos.pickHint')}
      />
    </>
  );
}

/**
 * Track: the photos of the "Treatment-step photos" category that no step has claimed ("Not on a step yet"). Nothing is shown without them. A tap on one opens its menu: put it on
 * the step that is next in one more tap, on another step (a list), view it or delete it.
 */
export function UnlinkedStepPhotos({ view }: { view: JourneyView }) {
  const { t } = useTranslation();
  const { say } = useEditorWords();
  const c = useEditor((s) => s.c);
  const photos = useEditor((s) => s.photos);
  const openLb = useLightbox((s) => s.open);
  const [choosing, setChoosing] = useState<PhotoRecord | null>(null);
  const list = useMemo(() => {
    if (!c) return [];
    const usable = usablePhotoIds(photos, c.specialty);
    return unlinkedBucketPhotos(c, photos).filter((p) => usable.has(p.id));
  }, [c, photos]);
  const steps = view.stages.flatMap((stage) => stage.steps.map((step) => ({ stage, step })));
  // the step that is next, else the last one
  const target = (view.next ? steps.find((x) => x.stage.id === view.next!.stageId && x.step.text === view.next!.text) : undefined) ?? steps[steps.length - 1];
  if (!list.length) return null;

  const putOn = (photo: PhotoRecord, stageId: string, text: string, role: StepPhotoRole) => {
    moveStepPhoto(photo.id, { stageId, text }, role);
    toast(t('journey.photos.added', { count: 1, step: say(text) }));
  };
  const itemsFor = (photo: PhotoRecord): MenuItem[] => [
    ...(target
      ? [
          { label: t('journey.photos.putOn', { step: say(target.step.text) }), onSelect: () => putOn(photo, target.stage.id, target.step.text, 'during') },
          ...(steps.length > 1 ? [{ label: t('journey.photos.putOnOther'), onSelect: () => setChoosing(photo) }] : []),
        ]
      : []),
    { label: t('journey.photos.view'), onSelect: () => openLb([{ src: objectUrl(photo.blob)!, caption: photo.name }], 0), separatorBefore: !!target },
    {
      label: t('journey.photos.deletePhoto'),
      danger: true,
      onSelect: async () => {
        const ok = await confirmDialog({ title: t('journey.photos.deleteTitle'), body: t('journey.photos.deleteBody'), confirmLabel: t('journey.photos.deleteConfirm'), danger: true });
        if (ok) await removePhoto(photo, t);
      },
    },
  ];

  return (
    <section data-unlinked-photos aria-label={t('journey.photos.unlinkedTitle')} className="rounded-[var(--radius)] border border-dashed border-line-strong bg-surface-2/50 p-3 sm:p-4">
      <h3 className="text-[14px] font-bold text-ink">{t('journey.photos.unlinkedTitle')}</h3>
      <p className="mt-0.5 text-[12.5px] text-ink-3">{t('journey.photos.unlinkedHint')}</p>
      <ul className="mt-2.5 flex flex-wrap gap-2">
        {list.map((photo) => (
          <li key={photo.id}>
            <Menu
              align="start"
              trigger={
                <button
                  type="button"
                  data-unlinked-photo={photo.id}
                  aria-label={t('journey.photos.unlinkedThumb', { name: photo.name })}
                  className="relative block size-[72px] overflow-hidden rounded-lg border border-line bg-surface-2 outline-none focus-visible:ring-[3px] focus-visible:ring-accent/40 pointer-coarse:size-20"
                >
                  <img data-patient-photo src={thumbUrl(photo)} alt="" draggable={false} loading="lazy" className={cx('size-full', photo.composite ? 'object-contain' : 'object-cover')} />
                </button>
              }
              items={itemsFor(photo)}
            />
          </li>
        ))}
      </ul>
      <PutOnStepDialog view={view} photo={choosing} onClose={() => setChoosing(null)} onPut={putOn} />
    </section>
  );
}

/** "Put on another step": every step of the journey (under its stage) and what the photo shows; one tap on a step puts the photo there. */
function PutOnStepDialog({ view, photo, onClose, onPut }: { view: JourneyView; photo: PhotoRecord | null; onClose: () => void; onPut: (photo: PhotoRecord, stageId: string, text: string, role: StepPhotoRole) => void }) {
  const { say } = useEditorWords();
  const { t } = useTranslation();
  const roleId = useId();
  const [role, setRole] = useState<StepPhotoRole>('during');
  return (
    <Dialog open={!!photo} onOpenChange={(o) => !o && onClose()} title={t('journey.photos.putTitle')} description={t('journey.photos.putHint')} size="sm">
      <div data-put-on-step className="flex flex-col gap-4 pt-1">
        <div role="group" aria-labelledby={roleId} className="flex flex-col gap-1.5">
          <span id={roleId} className="text-[13px] font-semibold text-ink-2">
            {t('journey.photos.role')}
          </span>
          <Segmented size="lg" value={role} onChange={setRole} className="w-full [&>button]:flex-1" options={ROLES.map((r) => ({ value: r, label: t(`journey.photos.roles.${r}`) }))} />
        </div>
        {view.stages
          .filter((s) => s.steps.length > 0)
          .map((stage) => (
            <section key={stage.id} aria-label={stage.title} className="flex flex-col gap-1.5">
              <h4 className="text-[12.5px] font-semibold text-ink-3">{stage.title}</h4>
              <ul className="flex flex-col gap-1.5">
                {stage.steps.map((step) => (
                  <li key={step.key}>
                    <button
                      type="button"
                      data-put-step={step.key}
                      onClick={() => {
                        if (photo) onPut(photo, stage.id, step.text, role);
                        onClose();
                      }}
                      className="flex min-h-11 w-full items-center rounded-xl border border-line bg-surface px-3 py-1.5 text-start text-[14px] font-semibold text-ink outline-none transition-colors duration-150 hover:border-accent/60 hover:bg-accent-soft/40 focus-visible:ring-[3px] focus-visible:ring-accent/40"
                    >
                      <bdi>{say(step.text)}</bdi>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </div>
    </Dialog>
  );
}
