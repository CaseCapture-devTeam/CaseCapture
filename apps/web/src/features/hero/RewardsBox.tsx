import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Flame, Gift } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { GiftRow } from './GiftRow';
import { LevelUpMoment, type LevelUp } from './LevelUpMoment';
import { NextRewardCard } from './NextRewardCard';
import { ProgressRing } from './ProgressRing';
import { useRewardTexts } from './rewardText';
import { useRewardsOpen } from './useRewards';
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
  /** The card's own New case button (wide screens only: the phone has two already). */
  onNewCase?: () => void;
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

function FullRewards({ model, gifts, glow, shineMedal, onGotIt, levelUp = null, onNewCase }: RewardsProps) {
  const { t } = useTranslation();
  const glowing = (gifts.total > 0 || !!levelUp) && glow;
  return (
    <section
      aria-label={t('hero.rewards')}
      data-testid="rewards"
      data-glow={glowing ? '' : undefined}
      className={cx('relative min-w-0 rounded-xl bg-rail/45 p-3 ring-1 ring-white/20 sm:p-3.5', glowing && 'hero-glow')}
    >
      {glowing && <span className="hero-glow-shine" aria-hidden />}
      <Highlight gifts={gifts} levelUp={levelUp} onGotIt={onGotIt} />
      <NextRewardCard model={model} shineMedal={shineMedal} glow={glow} showNewCase={!!onNewCase} onNewCase={onNewCase ?? (() => undefined)} />
    </section>
  );
}

/**
 * The phone form: one slim row (a small ring, ONE line with the goal and the prize such as "3 to Silver · +2 free", a tiny flame and the streak, a chevron)
 * that opens like an accordion to the full card. Open by default and remembered on the device. While there is a new gift, the level-up moment, a new medal
 * or an almost-there level it opens and glows by itself, so a gift is never hidden behind a tap. The row keeps its 32px height and its 44px touch area.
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
        onClick={toggle}
        className="relative flex min-h-8 w-full items-center gap-2 rounded-xl px-2.5 text-start after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']"
      >
        {texts ? (
          <>
            {texts.ring ? (
              <ProgressRing value={texts.ring.value} max={texts.ring.max} size={22} stroke={3} decorative tone={texts.almost ? 'amber' : 'white'} testId="reward-ring-mini" />
            ) : (
              <Gift className="size-3.5 shrink-0" aria-hidden />
            )}
            <span data-testid="reward-row" className="min-w-0 flex-1 truncate text-[13px] font-semibold" dir="auto">
              {texts.row}
            </span>
          </>
        ) : (
          <>
            <Gift className="size-3.5 shrink-0" aria-hidden />
            <span className="flex-1 text-[13px] font-semibold">{t('hero.rewards')}</span>
          </>
        )}
        {model.streak && model.streak.weeks > 0 && (
          <span data-testid="streak-mini" className="flex shrink-0 items-center gap-0.5 text-[13px] font-bold tnum">
            <Flame className="size-3.5 text-reward" aria-hidden />
            {model.streak.weeks}
          </span>
        )}
        <ChevronDown className={cx('size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div id={bodyId} data-testid="rewards-body" className="space-y-2.5 px-3 pb-3 pt-1">
          <Highlight gifts={gifts} levelUp={levelUp} onGotIt={onGotIt} />
          <NextRewardCard model={model} shineMedal={shineMedal} glow={glow} showNewCase={false} onNewCase={() => undefined} />
        </div>
      )}
    </section>
  );
}

/** Does the rewards box have anything to show? (Otherwise the bars take the whole width.) */
export const hasRewards = (model: HeroModel, gifts: UnseenGifts): boolean =>
  gifts.total > 0 || !!model.level || !!model.streak || !!model.weekly || !!model.badges || !!model.nextReward || model.giftsEarned !== null;
