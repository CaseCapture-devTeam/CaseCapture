import { type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Check, Move, Plus } from 'lucide-react';
import { useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { albumBoxes, placeOf, type Place } from '@/features/photos/phase/phases';
import type { MenuItem } from '@/ui/overlays';
import { cx } from '@/ui/primitives';
import { phaseDot } from './PhaseChip';
import { usePlacement } from './usePlacement';
import { usePhaseWords } from './words';

/** One place a photo can be moved to, as the list shows it. */
export interface PlaceChoice {
  key: string;
  place: Place;
  title: string;
  /** Its date ("12 Mar"), or '' when none is known. */
  date: string;
  dot: string;
  /** The photo is there now. */
  current: boolean;
}

/**
 * The places photos can be moved to, in the order of the treatment: the start records, every visit, the final records; `choicesFor(photo)` marks where that photo is now (`current`).
 * Worked out once for a whole screen (the tiles of the album share it). Used by the phone's photo panel and by the menu of the computer, so both list the same places.
 */
export function usePlaceData() {
  const c = useEditor((s) => s.c)!;
  const photos = useEditor((s) => s.photos);
  const p = usePlacement();
  const words = usePhaseWords();
  const boxes = albumBoxes(c, photos, p.days.names);
  const dateOf = (kind: 's' | 'f') => {
    const box = boxes.find((b) => b.kind === kind);
    return box?.date != null ? words.day(box.date) : '';
  };
  const startDate = dateOf('s');
  const finalDate = dateOf('f');
  const choicesFor = (photo: PhotoRecord): PlaceChoice[] => {
    const here = placeOf(photo);
    const is = (place: Place) => !!here && here.phase === place.phase && (place.phase !== 'd' || (here.phase === 'd' && here.visit === place.visit));
    return [
      { key: 's', place: { phase: 's' }, title: p.nameOf({ phase: 's' }, p.visits), date: startDate, dot: phaseDot('s'), current: is({ phase: 's' }) },
      ...p.visits.map((v) => ({ key: v.id, place: { phase: 'd', visit: v.id } as Place, title: words.visitTitle(v), date: words.day(v.date), dot: phaseDot('d'), current: is({ phase: 'd', visit: v.id }) })),
      { key: 'f', place: { phase: 'f' }, title: p.nameOf({ phase: 'f' }, p.visits), date: finalDate, dot: phaseDot('f'), current: is({ phase: 'f' }) },
    ];
  };
  return { choicesFor, visits: p.visits, move: p.move, moveToNewVisit: p.moveToNewVisit, nameOf: p.nameOf, days: p.days };
}

/** The places of ONE photo, with the moves ready. */
export function usePlaceChoices(photo: PhotoRecord) {
  const d = usePlaceData();
  return forPhoto(d, photo);
}

/** `usePlaceData` narrowed to one photo. */
export function forPhoto(d: ReturnType<typeof usePlaceData>, photo: PhotoRecord) {
  return { choices: d.choicesFor(photo), move: (place: Place) => d.move([photo], place), newVisit: () => d.moveToNewVisit([photo]) };
}

const rowCls = 'flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 py-1.5 text-start transition-colors duration-150 hover:bg-surface-2';

/** The inside of a place row: a dot, the title with its date under it, and "Now" on the photo's own place. */
function RowBody({ c }: { c: PlaceChoice }) {
  const { t } = useTranslation();
  return (
    <>
      <span aria-hidden className={cx('size-2 shrink-0 rounded-full', c.dot)} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cx('truncate text-[14px] font-semibold', c.current ? 'text-ink-3' : 'text-ink')}>{c.title}</span>
        {c.date && <span className="text-[12px] text-ink-3">{c.date}</span>}
      </span>
      {c.current && (
        <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-semibold text-ink-3">
          <Check className="size-3.5" aria-hidden />
          {t('photoPhase.now')}
        </span>
      )}
    </>
  );
}

/** The list "Move to another visit" inside the phone's photo panel: the places, a tick on the current one, and "New visit…". `onDone` closes the panel after a move. */
export function MoveToVisit({ photo, onDone }: { photo: PhotoRecord; onDone?: () => void }) {
  const { t } = useTranslation();
  const m = usePlaceChoices(photo);
  return (
    <section data-move-visit className="rounded-xl border border-line bg-surface" aria-label={t('photoPhase.moveTitle')}>
      <h4 className="flex items-center gap-2 border-b border-line px-3.5 py-2.5 text-[12.5px] font-bold text-ink-2">
        <Move className="size-4" aria-hidden />
        {t('photoPhase.moveTitle')}
      </h4>
      <ul className="flex flex-col gap-0.5 p-1.5">
        {m.choices.map((c) => (
          <li key={c.key}>
            <button
              type="button"
              data-move-to={c.key}
              aria-current={c.current || undefined}
              disabled={c.current}
              onClick={() => {
                void m.move(c.place);
                onDone?.();
              }}
              className={cx(rowCls, c.current && 'cursor-default hover:bg-transparent', !c.current && 'active:bg-surface-2')}
            >
              <RowBody c={c} />
            </button>
          </li>
        ))}
      </ul>
      <div className="border-t border-line p-1.5">
        <button
          type="button"
          data-move-new
          onClick={() => {
            void m.newVisit();
            onDone?.();
          }}
          className={cx(rowCls, 'text-[14px] font-semibold text-ink')}
        >
          <Plus className="size-4 shrink-0 text-ink-2" aria-hidden />
          {t('photoPhase.newVisit')}
        </button>
      </div>
    </section>
  );
}

/** The same places as the items of the computer's small menu under the photo: the title as the header, the places, then "New visit…" after a divider. `extra` lines go last. */
export function placeMenuItems(m: ReturnType<typeof usePlaceChoices>, t: TFunction, extra: MenuItem[] = []): { items: MenuItem[]; header: ReactNode } {
  const items: MenuItem[] = [
    ...m.choices.map((c) => ({
      label: (
        <span data-move-to={c.key} className="flex min-w-52 items-center gap-3">
          <RowBody c={c} />
        </span>
      ),
      onSelect: () => void m.move(c.place),
      disabled: c.current,
    })),
    { label: <span data-move-new>{t('photoPhase.newVisit')}</span>, icon: <Plus />, onSelect: () => void m.newVisit(), separatorBefore: true },
    ...extra,
  ];
  const header = (
    <span className="flex items-center gap-2 text-[12.5px] font-bold text-ink-2">
      <Move className="size-4" aria-hidden />
      {t('photoPhase.moveTitle')}
    </span>
  );
  return { items, header };
}
