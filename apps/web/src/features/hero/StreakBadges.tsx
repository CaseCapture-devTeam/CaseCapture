import { useTranslation } from 'react-i18next';
import { Check, Flame } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { medalName, visibleMedals } from './rewardText';
import type { Medal, StreakModel } from './heroModel';

/**
 * The weekly streak: a flame and "3 weeks in a row", with what to do this week ("Add a case this week to keep it going") or a tick when this week is done.
 * With a streak gift on offer the line says how far it is ("Streak gift in 2 weeks: +1 free"). Nothing here depends on colour: the tick, the words and the
 * flame icon all say it.
 */
export function StreakLine({ streak }: { streak: StreakModel }) {
  const { t } = useTranslation();
  const gift = streak.gift && !streak.gift.earnsNow ? streak.gift : null;
  return (
    <div data-testid="streak" data-done={streak.doneThisWeek ? '' : undefined} className="flex min-w-0 items-start gap-2">
      <Flame className="mt-0.5 size-4 shrink-0 text-reward" aria-hidden />
      <div className="min-w-0">
        <p className="text-[13.5px] font-semibold leading-snug">{streak.weeks > 0 ? t('rewards.streak.weeks', { count: streak.weeks }) : t('rewards.streak.none')}</p>
        <p className="flex items-center gap-1 text-[12.5px] leading-snug">
          {streak.doneThisWeek && <Check className="size-3.5 shrink-0" aria-hidden />}
          {streak.doneThisWeek ? t('rewards.streak.done') : streak.weeks > 0 ? t('rewards.streak.keep') : t('rewards.streak.start')}
        </p>
        {gift && (
          <p data-testid="streak-gift" className="text-[12.5px] leading-snug">
            {t('rewards.streak.giftIn', { count: gift.toGift, gift: gift.giftCredits })}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Small round medals: the last one reached and the next two (all of them are in the "See all" pop-up). A medal not reached yet has a dashed outline and no
 * fill (so it reads without colour); a reached one is solid amber with dark text; the newest reached one has a white ring, and a medal reached since the
 * last visit (`shine`) also gets a single sheen. Every medal is named for screen readers ("Steady hand, 10 cases: reached").
 */
export function MedalRow({ medals, shine }: { medals: Medal[]; shine: number | null }) {
  const { t } = useTranslation();
  return (
    <ul aria-label={t('hero.badges')} data-testid="medals" className="flex items-center gap-1.5">
      {visibleMedals(medals).map((m) => {
        const label = t('rewards.medals.label', { name: medalName(t, m.n), cases: t('rewards.medals.cases', { count: m.n }) });
        const text = m.reached ? t('hero.medalReached', { label }) : t('hero.medalToGo', { label, remaining: m.remaining });
        return (
          <li
            key={m.n}
            role="img"
            aria-label={text}
            title={text}
            data-medal={m.n}
            data-reached={m.reached ? '' : undefined}
            data-latest={m.latest ? '' : undefined}
            data-new={shine === m.n ? '' : undefined}
            className={cx(
              'grid size-9 shrink-0 place-items-center rounded-full text-[12.5px] font-bold tnum',
              m.reached ? 'bg-reward text-on-reward shadow-sm' : 'border border-dashed border-white/70 text-white',
              m.latest && 'ring-2 ring-white',
              shine === m.n && 'hero-medal-new',
            )}
          >
            {m.n}
          </li>
        );
      })}
    </ul>
  );
}
