import { useTranslation } from 'react-i18next';
import { Clock, Image as ImageIcon } from 'lucide-react';
import { cx } from '@/ui/primitives';
import type { SharedPhoto } from '../store';
import type { StageActions } from './ctx';

/** How many pictures show beside a finding before "+n". */
export const FINDING_PHOTOS_SHOWN = 3;

const TILE = 'relative grid size-11 shrink-0 place-items-center overflow-hidden rounded-lg border border-line bg-surface-2 text-ink-3 outline-none transition-transform duration-150 hover:scale-105 focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none';

/**
 * The pictures of one finding, small, under its words: the first three and "+n". A tap opens the lightbox on THIS finding's pictures with the finding's words as the caption.
 * A picture whose preview is missing shows an icon until it is opened (as everywhere on the page); one that waits for the lead keeps its clock. Read-only: there is no control
 * to add or link a picture here. Nothing is drawn for a finding without pictures.
 */
export function FindingPhotos({ text, label: printed, photos, actions }: { text: string; label?: string; photos: readonly SharedPhoto[]; actions: Pick<StageActions, 'openPhoto' | 'waitingNote'> }) {
  const { t } = useTranslation();
  // `text` is the finding as stored (it names the finding); only what is printed or spoken follows the language in use
  const what = printed ?? text;
  if (photos.length === 0) return null;
  const list = [...photos];
  const shown = list.slice(0, FINDING_PHOTOS_SHOWN);
  const more = list.length - shown.length;
  return (
    <ul className="mt-1.5 flex flex-wrap items-center gap-1.5" data-finding-photos aria-label={t('team.page.diagnose.photosOf', { what, count: list.length })}>
      {shown.map((p, i) => {
        const note = actions.waitingNote(p);
        const label = [t('team.view.photoLabel', { what, n: i + 1, total: list.length }), note].filter(Boolean).join(', ');
        return (
          <li key={p.id} className="shrink-0">
            <button type="button" className={TILE} data-photo={p.id} aria-label={label} {...(p.waiting ? { 'data-waiting': '' } : {})} onClick={() => actions.openPhoto(list, i, what)}>
              {p.thumb ? <img data-patient-photo src={p.thumb} alt="" loading="lazy" draggable={false} className="size-full object-cover" /> : <ImageIcon className="size-5 opacity-60" aria-hidden />}
              {note && (
                <span className="absolute end-0.5 top-0.5 grid size-4 place-items-center rounded-full bg-warn-soft text-warn" aria-hidden>
                  <Clock className="size-2.5" />
                </span>
              )}
            </button>
          </li>
        );
      })}
      {more > 0 && (
        <li className="shrink-0">
          <button
            type="button"
            data-finding-more
            aria-label={t('team.page.diagnose.photosMore', { what, count: list.length })}
            onClick={() => actions.openPhoto(list, FINDING_PHOTOS_SHOWN, what)}
            className={cx(TILE, 'tnum text-[13px] font-semibold text-ink-2 hover:text-ink')}
          >
            +{more}
          </button>
        </li>
      )}
    </ul>
  );
}
