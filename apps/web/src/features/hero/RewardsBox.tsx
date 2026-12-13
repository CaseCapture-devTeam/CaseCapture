import { useId, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Flame, Gift, Trophy } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { FoldChevron } from '@/ui/fold';
import { trackFeature } from '@/features/sync/caseEvents';
import { GiftRow } from './GiftRow';
import { LevelUpMoment, type LevelUp } from './LevelUpMoment';
import { NextRewardCard } from './NextRewardCard';
import { ProgressBar } from './ProgressBar';
import { useRewardTexts } from './rewardText';
import { PortfolioRewardRow } from '@/features/portfolio/HomeRow';
import { useRewardsOpen } from './useRewards';
import { RewardsShort } from './RewardsShort';
import { readDiagnoseProto, readRewardsLook } from '@/app/diagnoseProto';
import type { HeroModel } from './heroModel';
import type { UnseenGifts } from './rewardSignals';

/**
 * The rewards box: a new-gift highlight (with a calm amber glow while it is waiting) or the level-up moment, then the "Next reward" card (the ring with the
 * nearest reward, the prize, streak, weekly goal, medals and the gifts earned so far). With celebrations switched off there is no glow, streak, weekly
 * goal or medals; a waiting gift still shows its plain highlight row once, because free cases are information about the balance.
 */
interface RewardsProps {
  model: HeroModel;
  gifts: UnseenGifts;
  glow: boolean;
  shineMedal: number | null;
  /** "Got it" on a gift or on the level-up moment (it acknowledges both). */
  onGotIt: () => void;
  /** The level-up moment, while there is one. */
  levelUp?: LevelUp | null;
  /** The sharer medal moment (wide form only: the phone form shows it above the folded card). */
  moment?: ReactNode;
  /** Where the wide form sits in the box's grid (the box places it on a row so the action column can line up with it). */
  className?: string;
  style?: CSSProperties;
}

/** The body of the open card: the short card in the new design, today's "Next reward" card + portfolio row otherwise. */
function RewardsBody({ model, glow, shineMedal }: Pick<RewardsProps, 'model' | 'glow' | 'shineMedal'>) {
  if (readDiagnoseProto()) return <RewardsShort model={model} look={readRewardsLook()} shineMedal={shineMedal} glow={glow} />;
  return (
    <>
      <NextRewardCard model={model} shineMedal={shineMedal} glow={glow} />
      <PortfolioRewardRow />
    </>
  );
}

/** The highlight at the top of the box: the level-up moment, or the gifts waiting. */
function Highlight({ gifts, levelUp, onGotIt }: Pick<RewardsProps, 'gifts' | 'onGotIt'> & { levelUp: LevelUp | null }) {
  if (levelUp) return <LevelUpMoment levelUp={levelUp} gifts={gifts} onGotIt={onGotIt} />;
  return gifts.total > 0 ? <GiftRow gifts={gifts} onGotIt={onGotIt} /> : null;
}

/** The rewards box. `compact` (phones) is one slim accordion row that opens by itself when there is a gift to see. */
export function RewardsBox({ compact = false, ...props }: RewardsProps & { compact?: boolean }) {
  return compact ? <CompactRewards {...props} /> : <FullRewards {...props} />;
}

/** The wide form: the loyalty card fills the left column (and, when the column is taller than its content, keeps the content centred). */
function FullRewards({ model, gifts, glow, shineMedal, onGotIt, levelUp = null, moment, className, style }: RewardsProps) {
  const { t } = useTranslation();
  const glowing = (gifts.total > 0 || !!levelUp) && glow;
  return (
    <section
      aria-label={t('hero.rewards')}
      data-testid="rewards"
      data-glow={glowing ? '' : undefined}
      className={cx('relative flex min-w-0 flex-1 flex-col rounded-xl bg-rail/45 p-3 ring-1 ring-white/20 sm:p-3.5', glowing && 'hero-glow', className)}
      {...(style ? { style } : {})}
    >
      {glowing && <span className="hero-glow-shine" aria-hidden />}
      {moment}
      <Highlight gifts={gifts} levelUp={levelUp} onGotIt={onGotIt} />
      <div className="my-auto">
        <RewardsBody model={model} glow={glow} shineMedal={shineMedal} />
      </div>
    </section>
  );
}

/**
 * The phone form: one slim row that opens like an accordion to the full card. CLOSED it is two lines: a trophy (a gift when there is nothing to count),
 * ONE line with the goal and the prize such as "3 to Silver · +2 free", a tiny flame and the streak and a chevron; under it a slim progress bar with its
 * count ("12/25") at the end. OPEN the bar is gone (the big ring in the card says it) and the row is the one line. With nothing to count there is no bar.
 * Open by default and remembered on the device. While there is a new gift, the level-up moment, a new medal or an almost-there level it opens and glows by
 * itself, so a gift is never hidden behind a tap. The whole row is ONE touch target of 44px or more.
 */
function CompactRewards({ model, gifts, glow, shineMedal, onGotIt, levelUp = null }: RewardsProps) {
  const { t } = useTranslation();
  const bodyId = useId();
  const glowing = (gifts.total > 0 || !!levelUp) && glow;
  const almostKey = model.level?.almost && model.level.next ? model.level.next.name : null;
  // The level-up moment counts as one more reason to open (a level without a gift has no gift to open the box by itself).
  const { open, toggle } = useRewardsOpen(gifts.total + (levelUp ? 1 : 0), glow ? shineMedal : null, almostKey);
  const texts = useRewardTexts(model.nextReward);
  const summary = texts ? `${texts.headline}${texts.prize ? `. ${texts.prize}` : ''}` : t('hero.rewards');
  // The slim bar shows only while the row is closed, and only when there is something to count.
  const ring = texts?.ring ?? null;
  const bar = !open && ring ? <ProgressBar value={ring.value} max={ring.max} tone={texts?.almost ? 'amber' : 'white'} testId="reward-bar" /> : null;
  return (
    <section
      aria-label={t('hero.rewards')}
      data-testid="rewards"
      data-compact=""
      data-open={open ? '' : undefined}
      data-glow={glowing ? '' : undefined}
      className={cx('relative min-w-0 rounded-xl bg-rail/45 ring-1 ring-white/20', glowing && 'hero-glow')}
    >
      {glowing && <span className="hero-glow-shine" aria-hidden />}
      <button
        type="button"
        data-testid="rewards-toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        aria-label={t('hero.rewardsToggle', { summary })}
        onClick={() => {
          if (!open) void trackFeature('rewards_open'); // a tap that opens the accordion (an automatic opening is not a tap)
          toggle();
        }}
        className={cx(
          'relative flex w-full flex-col justify-center rounded-xl px-2.5 text-start',
          // Closed with a bar: two lines, 44px or more in all. Otherwise the slim 32px row with an invisible frame that makes it 44px to touch.
          bar ? 'min-h-11 gap-1.5 py-1.5' : "min-h-8 after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']",
        )}
      >
        <span className="flex w-full items-center gap-2">
          {texts ? (
            <>
              {ring ? <Trophy className="size-3.5 shrink-0" aria-hidden data-testid="reward-icon" /> : <Gift className="size-3.5 shrink-0" aria-hidden data-testid="reward-icon" />}
              <span data-testid="reward-row" className="min-w-0 flex-1 truncate text-[13px] font-semibold" dir="auto">
                {texts.row}
              </span>
            </>
          ) : (
            <>
              <Gift className="size-3.5 shrink-0" aria-hidden data-testid="reward-icon" />
              <span className="flex-1 text-[13px] font-semibold">{t('hero.rewards')}</span>
            </>
          )}
          {model.streak && model.streak.weeks > 0 && (
            <span data-testid="streak-mini" className="flex shrink-0 items-center gap-0.5 text-[13px] font-bold tnum">
              <Flame className="size-3.5 text-reward" aria-hidden />
              {model.streak.weeks}
            </span>
          )}
          <FoldChevron open={open} small className="text-current" />
        </span>
        {bar}
      </button>
      {open && (
        <div id={bodyId} data-testid="rewards-body" className="space-y-2.5 px-3 pb-3 pt-1">
          <Highlight gifts={gifts} levelUp={levelUp} onGotIt={onGotIt} />
          <RewardsBody model={model} glow={glow} shineMedal={shineMedal} />
        </div>
      )}
    </section>
  );
}

/** Does the rewards box have anything to show? (Otherwise the bars take the whole width.) */
export const hasRewards = (model: HeroModel, gifts: UnseenGifts): boolean =>
  gifts.total > 0 || !!model.level || !!model.streak || !!model.weekly || !!model.badges || !!model.nextReward || model.giftsEarned !== null;
