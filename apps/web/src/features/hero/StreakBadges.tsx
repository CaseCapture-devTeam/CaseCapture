import { useTranslation } from 'react-i18next';
import { Flame } from 'lucide-react';
import { cx } from '@/ui/primitives';
import type { HeroModel, Medal } from './heroModel';

/** The weekly streak: a flame and "3 weeks in a row", with a gentle nudge when this week has no export yet. */
export function StreakLine({ streak }: { streak: NonNullable<HeroModel['streak']> }) {
  const { t } = useTranslation();
  return (
    <div data-testid="streak" className="flex min-w-0 items-start gap-2.5">
      <Flame className="mt-0.5 size-5 shrink-0 text-reward" aria-hidden />
      <div className="min-w-0">
        <p className="text-[14.5px] font-semibold leading-snug">{t('hero.streak', { count: streak.weeks })}</p>
        <p className="text-[13px] leading-snug">{streak.doneThisWeek ? t('hero.streakDone') : t('hero.streakKeep')}</p>
      </div>
    </div>
  );
}

/**
 * Small round medals for 1, 10, 25, 50 and 100 cases. A medal not reached yet has a dashed outline and no fill (so it reads
 * without colour); a reached one is solid amber with dark text; the newest reached one also gets a single sheen.
 */
export function MedalRow({ medals }: { medals: Medal[] }) {
  const { t } = useTranslation();
  return (
    <ul aria-label={t('hero.badges')} data-testid="medals" className="flex items-center gap-2">
      {medals.map((m) => {
        const label = t('tracks.cases', { count: m.n });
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
            className={cx(
              'grid size-10 shrink-0 place-items-center rounded-full text-[13px] font-bold tnum',
              m.reached ? 'bg-reward text-on-reward shadow-sm' : 'border border-dashed border-white/70 text-white',
              m.latest && 'hero-medal-latest ring-2 ring-white',
            )}
          >
            {m.n}
          </li>
        );
      })}
    </ul>
  );
}
