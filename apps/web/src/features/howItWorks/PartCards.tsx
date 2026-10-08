import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import { Check } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { PART_IDS, partScenes, partSeconds, type PartId } from './logic';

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

/**
 * The three parts as three cards above the player (stacked on a phone): number, name, the one-line message, how many scenes and about how long,
 * a tick and "Watched" once the part was played to its end, and a clear state on the part that is selected. Each card is a button; the selected one
 * says so with `aria-pressed` and `aria-current`. On a phone only the selected card shows its message, so the three do not push the picture off the screen.
 * `selected` is null while the "What's new" playlist plays.
 */
export function PartCards({ selected, watched, count, calm, onPick }: { selected: PartId | null; watched: readonly PartId[]; count: number; calm: boolean; onPick: (part: PartId) => void }) {
  const { t } = useTranslation();
  // The ticks that were already there when the page opened do not animate; only a tick earned while the page is open does.
  const watchedAtOpen = useRef(watched);
  return (
    <div role="group" aria-label={t('howItWorks.partsLabel')} className="mt-2.5 grid gap-2 sm:grid-cols-3 sm:gap-2.5" data-testid="story-parts">
      {PART_IDS.map((id) => {
        const scenes = partScenes(id, count).length;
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
            data-state={on ? 'playing' : 'idle'}
            className={cx(
              'flex min-h-11 w-full flex-col gap-1 rounded-2xl border p-2.5 text-start sm:gap-1.5 sm:p-3.5',
              'transition-[background-color,border-color,transform] duration-150 ease-out active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0',
              on ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2',
            )}
          >
            <span className="flex items-center gap-2.5">
              <span
                className={cx('grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-bold tnum transition-colors duration-150 sm:size-8', on ? 'bg-accent text-on-accent' : 'bg-surface-2 text-ink-2')}
                data-testid="part-number"
              >
                <span aria-hidden>{id}</span>
                <span className="sr-only">{t('howItWorks.partWord', { n: id })}</span>
              </span>
              <span className="min-w-0 flex-1 text-[15px] font-bold leading-tight text-ink">{t(`howItWorks.part${id}Title`)}</span>
              {done && <WatchedTick calm={calm} earnedNow={!watchedAtOpen.current.includes(id)} />}
            </span>
            <span className={cx('text-[13px] leading-snug text-ink-2', !on && 'hidden sm:block')}>{t(`howItWorks.part${id}Message`)}</span>
            <span className={cx('items-center gap-2 text-[12.5px] text-ink-3 tnum', on ? 'flex' : 'hidden sm:flex')}>
              <span data-testid="part-meta">
                {t('howItWorks.partScenes', { n: scenes })} · {t('howItWorks.aboutSeconds', { n: partSeconds(scenes) })}
              </span>
              {on && <span className="ms-auto font-semibold text-accent-text">{t('howItWorks.nowPlaying')}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
