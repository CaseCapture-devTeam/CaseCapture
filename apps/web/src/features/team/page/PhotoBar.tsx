import { useId, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, ChevronRight, Clock, Image as ImageIcon, Images } from 'lucide-react';
import { Menu } from '@/ui/overlays';
import { cx } from '@/ui/primitives';
import type { StageView } from '@/features/cases/journey';
import type { SharedPhoto } from '../store';
import { layoutPhotos } from '../view/photos';
import type { PageData } from './ctx';

const ROLE_ORDER = { before: 0, during: 1, after: 2 } as const;

interface Entry {
  photo: SharedPhoto;
  /** What the picture is, in words: "Before", a category, a stage. */
  what: string;
}

/**
 * The case's pictures in the order the bar shows them: the before / after pair, then the lead's categories, then the pictures on the stages (stage by stage, before
 * during and after). The same pictures as the full grid ("All"); nothing is loaded here, the small preview is part of the shared copy.
 */
export function photoBarEntries(c: Pick<PageData['c'], 'photos' | 'body' | 'specialty'>, stages: readonly StageView[], labels: { before: string; after: string; diagnosis?: string }): Entry[] {
  const layout = layoutPhotos(c.photos, c.body, c.specialty);
  const out: Entry[] = [];
  if (layout.pair?.before) out.push({ photo: layout.pair.before, what: labels.before });
  if (layout.pair?.after) out.push({ photo: layout.pair.after, what: labels.after });
  for (const g of layout.groups) for (const p of g.items) out.push({ photo: p, what: g.id === 'diagnosis' && labels.diagnosis ? labels.diagnosis : g.label });
  for (const s of stages) {
    const mine = c.photos.filter((p) => p.stageId === s.id).sort((a, b) => ROLE_ORDER[a.role ?? 'during'] - ROLE_ORDER[b.role ?? 'during']);
    for (const p of mine) out.push({ photo: p, what: s.title });
  }
  return out;
}

const TILE = 'relative block size-12 shrink-0 overflow-hidden rounded-lg border border-line bg-surface-2 outline-none transition-transform duration-150 hover:scale-105 focus-visible:ring-[3px] focus-visible:ring-accent/50';

/**
 * The photo bar under the case box: the case's pictures in one row that stays in view while the page scrolls, as the case editor's reference strip does (translucent,
 * 48px pictures, scrolls sideways with no visible scrollbar: the page itself never does). Each picture is a button that opens the lightbox among all the others. Pictures a
 * colleague added that wait for the lead keep their mark. At the end: a colleague who owns stages gets a camera tile (one stage: straight to it; several: pick the stage
 * first), and "All" opens the full grouped grid (`onAll`). It keeps its height whatever loads, and is not drawn while the case has no pictures.
 *
 * It sticks below the phone's safe area (the app shell covers that strip while a page scrolls under it) and at the top edge on a bigger screen.
 */
export function PhotoBar({ data, onAll }: { data: PageData; onAll: () => void }) {
  const { t } = useTranslation();
  const titleId = useId();
  const { actions, myStages } = data;
  const { photos: casePhotos, body, specialty } = data.c;
  const stages = data.view.journey.stages;
  const entries = useMemo(
    () => photoBarEntries({ photos: casePhotos, body, specialty }, stages, { before: t('team.view.before'), after: t('team.view.after'), diagnosis: t('team.page.photos.diagnosis') }),
    [casePhotos, body, specialty, stages, t],
  );
  if (entries.length === 0) return null;
  const list = entries.map((e) => e.photo);

  let add: ReactNode = null;
  if (myStages.length > 0) {
    const cls = 'grid size-12 shrink-0 place-items-center rounded-lg border-2 border-dashed border-line-strong text-ink-3 outline-none transition-colors duration-150 hover:border-accent hover:bg-accent-soft/40 hover:text-accent-text focus-visible:ring-[3px] focus-visible:ring-accent/50';
    add =
      myStages.length === 1 ? (
        <button type="button" className={cls} aria-label={t('team.view.addPhotoLabel', { stage: myStages[0]!.title })} title={t('team.view.addPhoto')} data-testid="photo-bar-add" onClick={() => actions.addPhoto(myStages[0]!)}>
          <Camera className="size-5" aria-hidden />
        </button>
      ) : (
        <Menu
          align="start"
          trigger={
            <button type="button" className={cls} aria-label={t('team.view.addPhoto')} title={t('team.view.addPhoto')} data-testid="photo-bar-add">
              <Camera className="size-5" aria-hidden />
            </button>
          }
          items={myStages.map((s) => ({ label: t('team.view.addPhotoLabel', { stage: s.title }), icon: <Camera className="size-4" />, onSelect: () => actions.addPhoto(s) }))}
        />
      );
  }

  return (
    <section
      aria-labelledby={titleId}
      data-testid="photo-bar"
      data-tour="photo-bar"
      className="sticky top-[env(safe-area-inset-top)] z-[var(--z-sticky)] -mx-4 border-b border-line bg-bg/90 backdrop-blur sm:-mx-6 md:top-0 lg:-mx-10"
    >
      <div className="flex min-h-14 items-center gap-2.5 px-4 py-1.5 sm:px-6 lg:px-10">
        <h2 id={titleId} className="flex shrink-0 flex-col text-[12px] font-semibold leading-tight text-ink-3">
          <span className="flex items-center gap-1 text-ink-2">
            <Images className="size-3.5" aria-hidden />
            {t('team.view.photosTitle')}
          </span>
          <span className="tnum" data-testid="photo-bar-count">
            {t('team.page.bar.count', { count: entries.length })}
          </span>
        </h2>
        <ul className="no-scrollbar -my-1 flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-1 pe-6 [mask-image:linear-gradient(to_right,#000_calc(100%-1.5rem),transparent)] rtl:[mask-image:linear-gradient(to_left,#000_calc(100%-1.5rem),transparent)]" data-testid="photo-bar-strip">
          {entries.map(({ photo, what }, i) => {
            const note = actions.waitingNote(photo);
            const label = [t('team.view.photoLabel', { what: what || t('team.view.photosTitle'), n: i + 1, total: entries.length }), note].filter(Boolean).join(', ');
            return (
              <li key={photo.id} className="shrink-0" data-photo-bar-item={photo.id}>
                <button type="button" onClick={() => actions.openPhoto(list, i)} aria-label={label} data-photo={photo.id} {...(photo.waiting ? { 'data-waiting': '' } : {})} className={TILE}>
                  {photo.thumb ? (
                    <img data-patient-photo src={photo.thumb} alt="" className="size-full object-cover" loading="lazy" draggable={false} />
                  ) : (
                    <span className="grid size-full place-items-center text-ink-3">
                      <ImageIcon className="size-5 opacity-60" aria-hidden />
                    </span>
                  )}
                  {note && (
                    <span className="absolute end-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-warn-soft text-warn" aria-hidden>
                      <Clock className="size-3" />
                    </span>
                  )}
                </button>
              </li>
            );
          })}
          {add && <li className="shrink-0">{add}</li>}
        </ul>
        <button
          type="button"
          onClick={onAll}
          data-testid="photo-bar-all"
          className={cx('inline-flex min-h-11 shrink-0 items-center gap-0.5 rounded-lg px-2 text-[13px] font-semibold text-accent-text outline-none hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50')}
        >
          {t('team.page.bar.all')}
          <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
        </button>
      </div>
    </section>
  );
}
