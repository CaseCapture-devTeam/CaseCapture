import { useTranslation } from 'react-i18next';
import { Trophy } from 'lucide-react';
import { useGrown } from './HeroAction';
import type { LevelModel } from './heroModel';

/** The line under the level bar: what is left to the next level and what it is worth ("Only 2 more cases to Silver: +2 free cases"). */
export function useLevelLine(level: LevelModel | null): { label: string; toNext: string; line: string } | null {
  const { t } = useTranslation();
  if (!level) return null;
  const label = t('engage.levelLabel', { name: level.name });
  const toNext = level.next
    ? level.almost
      ? t('hero.almostThere', { count: level.next.remaining, name: level.next.name })
      : t('engage.toNext', { count: level.next.remaining, name: level.next.name })
    : t('hero.levelTop');
  const gift = level.next && level.next.giftCredits > 0 ? `: ${t('hero.levelGift', { count: level.next.giftCredits })}` : '';
  return { label, toNext, line: `${toNext}${gift}` };
}

/** The slim track and fill (with the amber spark when almost there), shared by the full and the phone form. */
function LevelTrack({ level, label, toNext, className, decorative = false }: { level: LevelModel; label: string; toNext: string; className: string; decorative?: boolean }) {
  const { t } = useTranslation();
  const grown = useGrown();
  if (!level.next) return null;
  const pct = grown ? level.pct : 0;
  return (
    <div className={`relative ${className}`}>
      <div
        {...(decorative
          ? { 'aria-hidden': true }
          : {
              role: 'progressbar',
              'aria-label': `${label}: ${toNext}`,
              'aria-valuemin': 0,
              'aria-valuemax': level.next.minCases,
              'aria-valuenow': Math.min(level.cases, level.next.minCases),
              'aria-valuetext': `${t('hero.levelCases', { cases: level.cases, max: level.next.minCases })}. ${toNext}`,
            })}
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
          className="hero-spark absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-reward shadow-[0_0_8px_1px_var(--reward-glow)] transition-[inset-inline-start] duration-500 ease-out motion-reduce:transition-none rtl:translate-x-1/2"
          style={{ insetInlineStart: `${pct}%` }}
        />
      )}
    </div>
  );
}

/**
 * "Bronze level  8 of 25 cases", a slim bar, and what the next level is worth. With only a few cases to go the line turns
 * encouraging ("Only 2 more cases to Silver") and the end of the bar gets a small amber spark. At the top level it is a thank-you.
 */
export function LevelBar({ level }: { level: LevelModel }) {
  const { t } = useTranslation();
  const { label, toNext, line } = useLevelLine(level)!;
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
      <LevelTrack level={level} label={label} toNext={toNext} className="mt-1.5" />
      <p className="mt-1 text-[12.5px] leading-snug sm:text-[13px]">{line}</p>
    </div>
  );
}

/** The level in the phone's collapsed rewards row: just the name, a small flexible bar and "8/25". */
export function MiniLevel({ level }: { level: LevelModel }) {
  const { label, toNext } = useLevelLine(level)!;
  return (
    <>
      <span data-testid="level-bar" data-almost={level.almost ? '' : undefined} className="shrink-0 text-[13px] font-semibold">
        {level.name}
      </span>
      {level.next ? (
        <>
          <LevelTrack level={level} label={label} toNext={toNext} className="min-w-8 flex-1" decorative />
          <span className="shrink-0 text-[13px] font-bold tnum" dir="auto">
            {level.cases}/{level.next.minCases}
          </span>
        </>
      ) : (
        <span className="flex-1" />
      )}
    </>
  );
}
