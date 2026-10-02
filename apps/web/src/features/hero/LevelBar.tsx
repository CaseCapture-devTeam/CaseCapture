import { useTranslation } from 'react-i18next';
import { Trophy } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { useGrown } from './SourceBar';
import type { LevelModel } from './heroModel';

/** "Bronze level  8 of 25 cases", a bar, and what the next level is worth. At the top level it is a thank-you line instead. */
export function LevelBar({ level }: { level: LevelModel }) {
  const { t } = useTranslation();
  const grown = useGrown();
  const label = t('engage.levelLabel', { name: level.name });
  const toNext = level.next ? t('engage.toNext', { count: level.next.remaining, name: level.next.name }) : t('hero.levelTop');
  return (
    <div data-testid="level-bar" className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="flex items-center gap-2 text-[14.5px] font-semibold">
          <Trophy className="size-4 shrink-0" aria-hidden />
          {label}
        </span>
        {level.next && (
          <span className="shrink-0 text-[15px] font-bold tnum" dir="auto">
            {t('hero.levelCases', { cases: level.cases, max: level.next.minCases })}
          </span>
        )}
      </div>
      {level.next && (
        <div
          role="progressbar"
          aria-label={`${label}: ${toNext}`}
          aria-valuemin={0}
          aria-valuemax={level.next.minCases}
          aria-valuenow={Math.min(level.cases, level.next.minCases)}
          aria-valuetext={`${t('hero.levelCases', { cases: level.cases, max: level.next.minCases })}. ${toNext}`}
          className="mt-2 h-2.5 overflow-hidden rounded-full bg-rail/60 ring-1 ring-inset ring-white/35"
        >
          <div
            data-pct={level.pct}
            className={cx('h-full rounded-full bg-white transition-[width] duration-500 ease-out motion-reduce:transition-none')}
            style={{ width: grown ? `${level.pct}%` : '0%', transitionDelay: '120ms' }}
          />
        </div>
      )}
      <p className="mt-1.5 text-[13px] leading-snug">
        {toNext}
        {level.next && level.next.giftCredits > 0 && <>: {t('hero.levelGift', { count: level.next.giftCredits })}</>}
      </p>
    </div>
  );
}
