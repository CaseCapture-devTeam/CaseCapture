import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import { Check } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { useMediaQuery } from '@/lib/hooks';
import { PART_IDS, partScenes, partSeconds, type PartId } from './logic';

/** Below Tailwind's `sm`: the three parts are one compact row of segments instead of three cards. */
export const COMPACT_PARTS_QUERY = '(max-width: 39.999rem)';

/** The tick on a card whose part was played to its end. It pops in when it is earned just now, and is simply there when the dentist comes back. */
function WatchedTick({ calm, earnedNow }: { calm: boolean; earnedNow: boolean }) {
  const { t } = useTranslation();
  return (
    <motion.span
      className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-ok-soft ps-1.5 pe-2 text-[12.5px] font-semibold text-ok"
      data-testid="part-watched"
      initial={earnedNow ? (calm ? { opacity: 0 } : { opacity: 0, scale: 0.7 }) : false}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: calm ? 0.3 : 0.28, ease: 'easeOut' }}
    >
      <Check className="size-3.5" strokeWidth={3} aria-hidden />
      {t('howItWorks.watched')}
    </motion.span>
  );
}

interface Props {
  /** The part that is selected; null while the "What's new" playlist plays. */
  selected: PartId | null;
  watched: readonly PartId[];
  /** The scenes this dentist has (without Team cases the team-only ones are not in it). */
  scenes: readonly number[];
  calm: boolean;
  /** The end card of the selected part is showing. */
  finished: boolean;
  onPick: (part: PartId) => void;
}

/**
 * The three parts above the player. Wide screens (`sm` and up) get three cards: number, name, the one-line message, how many scenes and about how long, a tick and
 * "Watched" once the part was played to its end, and a clear state on the part that is selected. A phone gets ONE compact row instead (see `PartSegments`), so the
 * picture, the headline and the controls of the story still fit the first screen. Either way each part is a button; the selected one says so with `aria-pressed` and `aria-current`.
 */
export function PartCards(props: Props) {
  const compact = useMediaQuery(COMPACT_PARTS_QUERY);
  return compact ? <PartSegments {...props} /> : <PartCardRow {...props} />;
}

function PartCardRow({ selected, watched, scenes: have, calm, finished, onPick }: Props) {
  const { t } = useTranslation();
  // The ticks that were already there when the page opened do not animate; only a tick earned while the page is open does.
  const watchedAtOpen = useRef(watched);
  return (
    <div role="group" aria-label={t('howItWorks.partsLabel')} className="mt-2.5 grid gap-2 sm:grid-cols-3 sm:gap-2.5" data-testid="story-parts" data-variant="cards">
      {PART_IDS.map((id) => {
        const scenes = partScenes(id, have).length;
        const on = selected === id;
        const done = watched.includes(id);
        return (
          <button
            key={id}
            type="button"
            aria-pressed={on}
            aria-current={on ? 'true' : undefined}
            onClick={() => onPick(id)}
            data-part={id}
            data-state={on ? (finished ? 'finished' : 'playing') : 'idle'}
            className={cx(
              'flex min-h-11 w-full flex-col gap-1.5 rounded-2xl border p-3.5 text-start',
              'transition-[background-color,border-color,transform] duration-150 ease-out active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0',
              on ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2',
            )}
          >
            <span className="flex items-center gap-2.5">
              <span
                className={cx('grid size-8 shrink-0 place-items-center rounded-full text-[13px] font-bold tnum transition-colors duration-150', on ? 'bg-accent text-on-accent' : 'bg-surface-2 text-ink-2')}
                data-testid="part-number"
              >
                <span aria-hidden>{id}</span>
                <span className="sr-only">{t('howItWorks.partWord', { n: id })}</span>
              </span>
              <span className="min-w-0 flex-1 text-[15px] font-bold leading-tight text-ink">{t(`howItWorks.part${id}Title`)}</span>
              {done && <WatchedTick calm={calm} earnedNow={!watchedAtOpen.current.includes(id)} />}
            </span>
            <span className="text-[13px] leading-snug text-ink-2">{t(`howItWorks.part${id}Message`)}</span>
            <span className="flex items-center gap-2 text-[12.5px] text-ink-3 tnum">
              <span data-testid="part-meta">
                {t('howItWorks.partScenes', { count: scenes })} · {t('howItWorks.aboutSeconds', { n: partSeconds(scenes) })}
              </span>
              {on && <span className="ms-auto font-semibold text-accent-text">{t(finished ? 'howItWorks.finished' : 'howItWorks.nowPlaying')}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * The phone's version: one row of three equal 44 px segments (the number in its circle, a small tick on it once the part was watched, the selected one filled), and
 * under it ONE line for the selected part: "Part 1 · Make a case" in bold and "9 scenes · about 30 s" (or "Finished" on its end card) muted. About 85 px in all.
 * Each segment's name says the part, its title and whether it was watched, so the tick is never colour alone.
 */
function PartSegments({ selected, watched, scenes: have, calm, finished, onPick }: Props) {
  const { t } = useTranslation();
  const watchedAtOpen = useRef(watched);
  const scenes = selected ? partScenes(selected, have).length : 0;
  return (
    <div role="group" aria-label={t('howItWorks.partsLabel')} className="mt-2" data-testid="story-parts" data-variant="segments">
      <div className="grid grid-cols-3 gap-1.5">
        {PART_IDS.map((id) => {
          const on = selected === id;
          const done = watched.includes(id);
          const name = t(done ? 'howItWorks.partSegmentWatched' : 'howItWorks.partSegment', { n: id, title: t(`howItWorks.part${id}Title`) });
          return (
            <button
              key={id}
              type="button"
              aria-pressed={on}
              aria-current={on ? 'true' : undefined}
              aria-label={name}
              title={name}
              onClick={() => onPick(id)}
              data-part={id}
              data-state={on ? (finished ? 'finished' : 'playing') : 'idle'}
              className={cx(
                'flex h-11 w-full items-center justify-center rounded-xl border',
                'transition-[background-color,border-color,transform] duration-150 ease-out active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0',
                on ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2',
              )}
            >
              <span
                className={cx('relative grid size-8 place-items-center rounded-full text-[14px] font-bold tnum transition-colors duration-150', on ? 'bg-accent text-on-accent' : 'bg-surface-2 text-ink-2')}
                data-testid="part-number"
              >
                <span aria-hidden>{id}</span>
                {done && (
                  <motion.span
                    data-testid="part-watched"
                    aria-hidden
                    className="absolute -end-1.5 -top-1 grid size-4 place-items-center rounded-full bg-ok text-white ring-2 ring-surface"
                    initial={watchedAtOpen.current.includes(id) ? false : calm ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: calm ? 0.3 : 0.28, ease: 'easeOut' }}
                  >
                    <Check className="size-3" strokeWidth={3.5} aria-hidden />
                  </motion.span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {selected && (
        <p className="mt-1.5 flex min-w-0 items-baseline gap-2 px-0.5 text-[13px]" data-testid="part-line">
          <span className="min-w-0 truncate font-bold text-ink">
            {t('howItWorks.partWord', { n: selected })} · {t(`howItWorks.part${selected}Title`)}
          </span>
          <span className="ms-auto shrink-0 whitespace-nowrap text-[12.5px] text-ink-3 tnum" data-testid="part-meta">
            {finished ? t('howItWorks.finished') : `${t('howItWorks.partScenes', { count: scenes })} · ${t('howItWorks.aboutSeconds', { n: partSeconds(scenes) })}`}
          </span>
        </p>
      )}
    </div>
  );
}
