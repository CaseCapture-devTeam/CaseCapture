import { dateText } from '@/lib/dates';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { getSpecialty, useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { objectUrl } from '@/lib/hooks';
import { Dialog } from '@/ui/overlays';
import { useLightbox, type LightboxItem } from '@/ui/Lightbox';
import { Button, Card, cx } from '@/ui/primitives';
import { Unlink } from 'lucide-react';
import { deriveJourney, type StepPhotoRole, type StepView } from '../journey';
import type { DiagnosisPoint } from '../diagnosisPoints';
import { unlinkFromPoint } from './pointPhotoActions';
import { PhotoLinkButton } from './PointLinkDialog';
import { StepLinkMenu } from './StepLinkMenu';
import { usablePhotoIds } from './StepPhotos';
import { useEditorWords } from './useEditorWords';

/** One photo as the story shows it: where it sits (a point or a step) is the group it is drawn in; `role` is its word on a step. */
interface Placed {
  photo: PhotoRecord;
  role?: StepPhotoRole;
}

/** The photo the panel is about, and the point it was opened from (so "Take off this finding" is offered there). */
interface Open {
  photo: PhotoRecord;
  from?: { key: string; text: string };
  siblings: Placed[];
}

/**
 * The Photos step's second view, "By case story": the album arranges itself from where each photo was put. Three groups, in the order a case is told:
 *  1. Diagnosis: one box per finding that has photos, in the diagnosis's order, with its words (a tooth-chart finding's words already say its teeth).
 *  2. Treatment steps: one box per step that has photos (stage and state in its line), the photos with their Before / During / After word.
 *  3. Not linked yet: every other photo that may be shown (not in "Don't use"), waiting for a finding or a step.
 * A photo can sit in several boxes (one X-ray may show several findings). It is TAP ONLY (no dragging: a photo's place here is decided by where it is linked, and a drag
 * would have to mean something different in every box); a tap opens a panel to link it to findings and to a step, or to take it off the finding it was opened from.
 */
export function PhotosByStory({ points, photos }: { points: readonly DiagnosisPoint[] | null; photos: readonly PhotoRecord[] }) {
  const { t, i18n } = useTranslation();
  const { say, sayDerived } = useEditorWords();
  const c = useEditor((s) => s.c)!;
  const journeyOn = useGlobalFeatures().journey;
  const [open, setOpen] = useState<Open | null>(null);
  const usable = useMemo(() => usablePhotoIds(photos, c.specialty), [photos, c.specialty]);
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);

  const diagnosis = useMemo(
    () =>
      (points ?? [])
        .map((p) => ({ point: p, list: p.photos.flatMap((x) => (byId.has(x.id) && usable.has(x.id) ? [{ photo: byId.get(x.id)! }] : [])) }))
        .filter((g) => g.list.length > 0),
    [points, byId, usable],
  );
  const steps = useMemo(() => {
    if (!journeyOn) return [];
    const view = deriveJourney(c, getSpecialty(c.specialty), { photoIds: usable, untitled: (n) => t('journey.untitled', { n }) });
    return view.stages.flatMap((stage) =>
      stage.steps
        .map((step) => ({ stage, step, list: step.photos.flatMap((x) => (byId.has(x.id) ? [{ photo: byId.get(x.id)!, role: x.role }] : [])) }))
        .filter((g) => g.list.length > 0),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `t` only words the title of a stage that has none
  }, [c, usable, byId, journeyOn]);
  const placed = useMemo(() => new Set([...diagnosis.flatMap((g) => g.list.map((x) => x.photo.id)), ...steps.flatMap((g) => g.list.map((x) => x.photo.id))]), [diagnosis, steps]);
  const loose = useMemo(() => photos.filter((p) => usable.has(p.id) && !placed.has(p.id)).sort((a, b) => a.order - b.order), [photos, usable, placed]);

  const when = (step: StepView, state: string): string => {
    if (step.status === 'done') return step.doneAt ? t('pointPhotos.storyDone', { date: dateText(step.doneAt, i18n.language, { day: 'numeric', month: 'short' }) }) : t('journey.chip.done');
    if (step.status === 'skipped') return t('pointPhotos.storySkipped');
    return state === 'current' ? t('pointPhotos.storyNext') : t('pointPhotos.storyTodo');
  };

  return (
    <div data-story-view className="grid items-start gap-4 lg:grid-cols-2">
      {points && (
        <Card as="section" aria-label={t('pointPhotos.storyDiagnosis')} data-story-group="diagnosis" className="flex flex-col gap-3 p-4">
          <GroupTitle n={1}>{t('pointPhotos.storyDiagnosis')}</GroupTitle>
          {diagnosis.length === 0 ? (
            <p className="text-[13px] text-ink-3">{t('pointPhotos.storyNoDiagnosis')}</p>
          ) : (
            diagnosis.map(({ point, list }) => (
              <Box
                key={point.key}
                data-story-point={point.key}
                title={sayDerived(point.text)}
                list={list}
                onSelect={(photo) => setOpen({ photo, from: { key: point.key, text: point.text }, siblings: list })}
              />
            ))
          )}
        </Card>
      )}
      <div className="flex flex-col gap-4">
        {journeyOn && (
          <Card as="section" aria-label={t('pointPhotos.storySteps')} data-story-group="steps" className="flex flex-col gap-3 p-4">
            <GroupTitle n={points ? 2 : 1}>{t('pointPhotos.storySteps')}</GroupTitle>
            {steps.length === 0 ? (
              <p className="text-[13px] text-ink-3">{t('pointPhotos.storyNoSteps')}</p>
            ) : (
              steps.map(({ stage, step, list }) => (
                <Box
                  key={`${stage.id}|${step.key}`}
                  data-story-step={`${stage.id}|${step.key}`}
                  title={say(step.text)}
                  sub={t('pointPhotos.storyStep', { stage: stage.title, when: when(step, stage.state) })}
                  list={list}
                  roleWord={(r) => t(`journey.photos.roles.${r}`)}
                  onSelect={(photo) => setOpen({ photo, siblings: list })}
                />
              ))
            )}
          </Card>
        )}
        <Card as="section" aria-label={t('pointPhotos.storyNotLinked')} data-story-group="loose" className="flex flex-col gap-2 p-4">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h3 className="text-[14.5px] font-bold text-ink">{t('pointPhotos.storyNotLinked')}</h3>
            <span className="text-[12.5px] text-ink-3">{t('pointPhotos.storyNotLinkedHint')}</span>
          </div>
          {loose.length === 0 ? (
            <p className="text-[13px] text-ink-3">{t('pointPhotos.storyAllLinked')}</p>
          ) : (
            <Thumbs list={loose.map((photo) => ({ photo }))} onSelect={(photo) => setOpen({ photo, siblings: loose.map((x) => ({ photo: x })) })} />
          )}
        </Card>
      </div>
      <StoryPhotoPanel open={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function GroupTitle({ n, children }: { n: number; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span aria-hidden className="grid size-7 place-items-center rounded-full bg-accent text-[13px] font-bold text-on-accent tnum">
        {n}
      </span>
      <h3 className="text-[15px] font-bold text-ink">{children}</h3>
    </div>
  );
}

/** One finding or one step with its photos. */
function Box({ title, sub, list, roleWord, onSelect, ...rest }: { title: string; sub?: string; list: Placed[]; roleWord?: (r: StepPhotoRole) => string; onSelect: (p: PhotoRecord) => void } & Record<`data-${string}`, string>) {
  return (
    <div className="rounded-xl border border-line bg-surface p-3" {...rest}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="break-words text-[14px] font-bold text-ink">{title}</span>
        {sub && <span className="text-[12.5px] text-ink-3">{sub}</span>}
      </div>
      <Thumbs list={list} roleWord={roleWord} onSelect={onSelect} className="mt-2" />
    </div>
  );
}

function Thumbs({ list, roleWord, onSelect, className }: { list: Placed[]; roleWord?: (r: StepPhotoRole) => string; onSelect: (p: PhotoRecord) => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <ul className={cx('flex flex-wrap gap-2', className)}>
      {list.map(({ photo, role }) => (
        <li key={photo.id}>
          <button
            type="button"
            data-story-photo={photo.id}
            aria-haspopup="dialog"
            aria-label={t('pointPhotos.photoMenu', { name: photo.name })}
            title={photo.name}
            onClick={() => onSelect(photo)}
            className="relative block size-[4.5rem] overflow-hidden rounded-lg border border-line bg-surface-2 outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50 pointer-coarse:size-20"
          >
            <img data-patient-photo src={thumbUrl(photo)} alt="" draggable={false} loading="lazy" className={cx('size-full', photo.composite ? 'object-contain' : 'object-cover')} />
            {role && roleWord && (
              <span aria-hidden className="absolute inset-x-0 bottom-0 truncate bg-rail/80 px-1 py-0.5 text-center text-[11px] font-semibold leading-tight text-white">
                {roleWord(role)}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** What a tap on a photo opens: the picture (tap to see it big), "Link to a finding…", "Which step?" and, from a finding's box, "Take off this finding". */
function StoryPhotoPanel({ open, onClose }: { open: Open | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { sayDerived } = useEditorWords();
  const openLb = useLightbox((s) => s.open);
  // The panel keeps showing the last photo while it slides away.
  const [last, setLast] = useState<Open | null>(open);
  if (open && open !== last) setLast(open);
  const shown = open ?? last;
  const view = () => {
    if (!shown) return;
    const items: LightboxItem[] = shown.siblings.map((x) => ({ src: objectUrl(x.photo.blob)!, caption: x.photo.name }));
    const at = Math.max(0, shown.siblings.findIndex((x) => x.photo.id === shown.photo.id));
    onClose();
    window.setTimeout(() => openLb(items, at), 0);
  };
  return (
    <Dialog open={!!open} onOpenChange={(o) => !o && onClose()} title={shown?.photo.name ?? ''} description={t('pointPhotos.photoPanelTitle')} size="sm" sheet>
      {shown && (
        <div data-story-panel={shown.photo.id} className="flex flex-col gap-3 pb-1">
          <button type="button" onClick={view} aria-label={t('pointPhotos.photoOpenNamed', { name: shown.photo.name })} className="block w-full overflow-hidden rounded-xl bg-surface-2">
            <img data-patient-photo src={objectUrl(shown.photo.blob)} alt="" draggable={false} className="mx-auto max-h-[34dvh] w-full object-contain" />
          </button>
          <PhotoLinkButton photoId={shown.photo.id} />
          <StepLinkMenu photoId={shown.photo.id} />
          {shown.from && (
            <Button
              variant="secondary"
              className="!h-11"
              icon={<Unlink className="size-[18px]" aria-hidden />}
              data-story-take-off
              onClick={() => {
                unlinkFromPoint(shown.from!.key, shown.photo.id);
                onClose();
              }}
            >
              {t('pointPhotos.removeFromPoint', { point: sayDerived(shown.from.text) })}
            </Button>
          )}
        </div>
      )}
    </Dialog>
  );
}
