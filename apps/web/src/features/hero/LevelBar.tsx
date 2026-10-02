import { useTranslation } from 'react-i18next';
import { Trophy } from 'lucide-react';
import { useGrown } from './SourceBar';
import type { LevelModel } from './heroModel';

/**
 * "Bronze level  8 of 25 cases", a slim bar, and what the next level is worth. With only a few cases to go the line turns
 * encouraging ("Only 2 more cases to Silver") and the end of the bar gets a small amber spark. At the top level it is a thank-you.
 */
export function LevelBar({ level }: { level: LevelModel }) {
  const { t } = useTranslation();
  const grown = useGrown();
  const label = t('engage.levelLabel', { name: level.name });
  const toNext = level.next
    ? level.almost
      ? t('hero.almostThere', { count: level.next.remaining, name: level.next.name })
      : t('engage.toNext', { count: level.next.remaining, name: level.next.name })
    : t('hero.levelTop');
  const pct = grown ? level.pct : 0;
  return (
    <div data-testid="level-bar" data-almost={level.almost ? '' : undefined} className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="flex items-center gap-1.5 text-[13.5px] font-semibold">
          <Trophy className="size-3.5 shrink-0" aria-hidden />
          {label}
        </span>
        {level.next && (
          <span className="shrink-0 text-[14px] font-bold tnum" dir="auto">
            {t('hero.levelCases', { cases: level.cases, max: level.next.minCases })}
          </span>
        )}
      </div>
      {level.next && (
        <div className="relative mt-1.5">
          <div
            role="progressbar"
            aria-label={`${label}: ${toNext}`}
            aria-valuemin={0}
            aria-valuemax={level.next.minCases}
            aria-valuenow={Math.min(level.cases, level.next.minCases)}
            aria-valuetext={`${t('hero.levelCases', { cases: level.cases, max: level.next.minCases })}. ${toNext}`}
            className="h-1.5 overflow-hidden rounded-full bg-rail/60 ring-1 ring-inset ring-white/35"
          >
            <div
              data-pct={level.pct}
              className="h-full rounded-full bg-white transition-[width] duration-500 ease-out motion-reduce:transition-none"
              style={{ width: `${pct}%`, transitionDelay: '120ms' }}
            />
          </div>
          {level.almost && (
            <span
              data-testid="level-spark"
              aria-hidden
              className="hero-spark absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rtl:translate-x-1/2 rounded-full bg-reward shadow-[0_0_8px_1px_var(--reward-glow)] transition-[inset-inline-start] duration-500 ease-out motion-reduce:transition-none"
              style={{ insetInlineStart: `${pct}%` }}
            />
          )}
        </div>
      )}
      <p className="mt-1 text-[12.5px] leading-snug sm:text-[13px]">
        {toNext}
        {level.next && level.next.giftCredits > 0 && <>: {t('hero.levelGift', { count: level.next.giftCredits })}</>}
      </p>
    </div>
  );
}
