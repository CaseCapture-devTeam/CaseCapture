import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Gift, Plus, Trophy, UserPlus } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { GiftHistoryDialog } from './GiftHistoryDialog';
import { HeroAction } from './HeroAction';
import { MedalsDialog } from './MedalsDialog';
import { ProgressRing } from './ProgressRing';
import { MedalRow, StreakLine } from './StreakBadges';
import { WeeklyGoal } from './WeeklyGoal';
import { useRewardTexts, type RewardTexts } from './rewardText';
import type { HeroModel } from './heroModel';

/** The ring and its middle: "22" over "/25" (a week count for a streak), or an icon when there is nothing to count. */
function RewardRing({ model, texts }: { model: HeroModel; texts: RewardTexts }) {
  const { t } = useTranslation();
  const { ring } = texts;
  const valueText = `${texts.headline}${texts.prize ? `. ${texts.prize}` : ''}`;
  if (!ring) {
    const Icon = model.nextReward?.kind === 'invite' ? UserPlus : Trophy;
    return (
      <ProgressRing value={0} max={0} label={texts.headline} decorative testId="reward-ring">
        <Icon className="size-6" aria-hidden />
      </ProgressRing>
    );
  }
  return (
    <ProgressRing value={ring.value} max={ring.max} label={t('rewards.next.label')} valueText={valueText} tone={texts.almost ? 'amber' : 'white'} testId="reward-ring">
      <span dir="ltr" className="flex flex-col items-center">
        <span className="text-[19px] font-bold leading-none tnum">{ring.value}</span>
        <span className="mt-0.5 text-[11px] font-semibold leading-none opacity-85 tnum">/{ring.max}</span>
      </span>
    </ProgressRing>
  );
}

/** The white New case button of the card (wide screens only: a phone already has two). */
function NewCaseButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      data-testid="reward-new-case"
      onClick={onClick}
      className={cx(
        'mt-2 inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-white px-4 text-[14px] font-semibold text-rail shadow-sm',
        'transition-[background-color,transform] duration-150 hover:bg-white/90 active:translate-y-px',
      )}
    >
      <Plus className="size-[18px]" aria-hidden />
      {t('nav.newCase')}
    </button>
  );
}

/**
 * The "Next reward" card, the heart of the rewards box: a progress ring with the nearest reward ("3 more cases to Silver"), the prize ("Prize: +2 free cases"),
 * a New case button (wide screens only), then the streak and the weekly goal, the medals (the last one reached and the next two, with "See all"), and the
 * gifts earned so far (opens the gift history). What it points at is decided by `pickNextReward`; every part is hidden when it has nothing to say (no
 * streak, no medals with celebrations off, no gifts yet). `showNewCase` is false on phones.
 */
export function NextRewardCard({
  model,
  shineMedal,
  glow,
  showNewCase,
  onNewCase,
}: {
  model: HeroModel;
  shineMedal: number | null;
  glow: boolean;
  showNewCase: boolean;
  onNewCase: () => void;
}) {
  const { t } = useTranslation();
  const texts = useRewardTexts(model.nextReward);
  const [medalsOpen, setMedalsOpen] = useState(false);
  const [giftsOpen, setGiftsOpen] = useState(false);
  const kicker: ReactNode = model.level ? t('engage.levelLabel', { name: model.level.name }) : t('rewards.next.label');
  // How many cases away the nearest prize is (for the gift history's empty state).
  const nr = model.nextReward;
  const casesToPrize = nr && (nr.kind === 'level' || nr.kind === 'weekly') && nr.prize ? nr.remaining : nr?.kind === 'streak' ? 1 : null;

  return (
    <div data-testid="next-reward" data-kind={model.nextReward?.kind ?? 'none'} className="space-y-3">
      {texts && (
        <div className="flex items-center gap-3.5">
          <RewardRing model={model} texts={texts} />
          <div className="min-w-0 flex-1">
            <p data-testid="reward-kicker" className="flex items-center gap-1.5 text-[12.5px] font-semibold leading-tight opacity-90">
              <Trophy className="size-3.5 shrink-0" aria-hidden />
              {kicker}
            </p>
            <p data-testid="reward-headline" data-almost={texts.almost ? '' : undefined} className="mt-0.5 text-[16px] font-bold leading-snug sm:text-[17px]">
              {texts.headline}
            </p>
            {texts.prize && (
              <p data-testid="reward-prize" data-prize={texts.hasPrize ? '' : undefined} className={cx('mt-0.5 flex items-center gap-1.5 text-[13.5px] leading-snug', texts.hasPrize && 'font-semibold')}>
                {texts.hasPrize && <Gift className="size-3.5 shrink-0 text-reward" aria-hidden />}
                {texts.prize}
              </p>
            )}
            {texts.note && (
              <p data-testid="reward-note" className="mt-0.5 text-[12.5px] leading-snug opacity-90">
                {texts.note}
              </p>
            )}
            {showNewCase && <NewCaseButton onClick={onNewCase} />}
          </div>
        </div>
      )}
      {!texts && showNewCase && <NewCaseButton onClick={onNewCase} />}

      {(model.streak || model.weekly) && (
        <div data-testid="streak-row" className={cx('flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5', texts && 'border-t border-white/20 pt-3')}>
          {model.streak ? <StreakLine streak={model.streak} /> : <span />}
          {model.weekly && <WeeklyGoal weekly={model.weekly} />}
        </div>
      )}

      {model.badges && (
        <div className={cx('flex items-center justify-between gap-3', (texts || model.streak || model.weekly) && 'border-t border-white/20 pt-3')}>
          <MedalRow medals={model.badges} shine={glow ? shineMedal : null} />
          <HeroAction testId="medals-see-all" onClick={() => setMedalsOpen(true)} ariaLabel={`${t('rewards.medals.seeAll')}: ${t('rewards.medals.title')}`}>
            {t('rewards.medals.seeAll')}
          </HeroAction>
        </div>
      )}

      {model.giftsEarned !== null && (
        <button
          type="button"
          data-testid="gifts-earned"
          aria-haspopup="dialog"
          onClick={() => setGiftsOpen(true)}
          className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-1 text-start text-[13px] font-medium leading-snug hover:bg-white/10"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Gift className="size-3.5 shrink-0 text-reward" aria-hidden />
            {t('rewards.gifts.earned', { count: model.giftsEarned })}
          </span>
          <ChevronRight className="size-4 shrink-0 opacity-80 rtl:-scale-x-100" aria-hidden />
        </button>
      )}

      {model.badges && <MedalsDialog open={medalsOpen} onOpenChange={setMedalsOpen} medals={model.badges} />}
      <GiftHistoryDialog open={giftsOpen} onOpenChange={setGiftsOpen} casesToFirst={casesToPrize} />
    </div>
  );
}
