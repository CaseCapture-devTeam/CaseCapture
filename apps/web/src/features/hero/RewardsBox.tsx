import { useTranslation } from 'react-i18next';
import { Gift } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { levelNameOf } from '@/features/engagement/levels';
import { LevelBar } from './LevelBar';
import { HeroAction } from './SourceBar';
import { MedalRow, StreakLine } from './StreakBadges';
import type { HeroModel } from './heroModel';
import type { Gift as GiftItem, UnseenGifts } from './rewardSignals';

/** Why a gift came, in plain words: the campaign's own label, or by reason (a level gift names the level). */
function useReasonText() {
  const { t, i18n } = useTranslation();
  return (g: GiftItem): string => {
    if (g.label) return g.label;
    if (g.reason === 'level') {
      const name = (g.levelId && (levelNameOf(g.levelId, i18n.language) ?? t(`engage.level.${g.levelId}`, { defaultValue: '' }))) || '';
      return name ? t('hero.giftReason.level', { name }) : t('hero.giftReason.gift');
    }
    return t(`hero.giftReason.${g.reason}`);
  };
}

/**
 * The highlight row at the top of the rewards box when the system gave free cases: "+2 free cases", why, and a Got it button
 * that remembers it was seen. Several gifts stack into one total with their reasons (three lines, then "and N more").
 * Announced politely to screen readers. Amber fill with the dark `on-reward` text (8.0:1 on the amber end, 6.2:1 on the orange end).
 */
function GiftRow({ gifts, onGotIt }: { gifts: UnseenGifts; onGotIt: () => void }) {
  const { t } = useTranslation();
  const reason = useReasonText();
  return (
    <div role="status" data-testid="gift-row" className="relative mb-3 rounded-lg bg-grad-reward p-2.5 text-on-reward">
      <div className="flex items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-2 text-[14px] font-bold">
          <Gift className="size-4 shrink-0" aria-hidden />
          <span data-testid="gift-total">{t('hero.giftTotal', { count: gifts.total })}</span>
        </p>
        <HeroAction tone="solid" testId="gift-got-it" onClick={onGotIt}>
          {t('hero.gotIt')}
        </HeroAction>
      </div>
      <ul className="mt-1 space-y-0.5 text-[12.5px] font-medium leading-snug">
        {gifts.lines.map((g) => (
          <li key={g.ids[0]} data-testid="gift-line">
            {gifts.lines.length === 1 && gifts.more === 0 ? reason(g) : `+${g.cases} · ${reason(g)}`}
          </li>
        ))}
        {gifts.more > 0 && <li data-testid="gift-more">{t('hero.giftMore', { count: gifts.more })}</li>}
      </ul>
    </div>
  );
}

/**
 * The rewards box: a new-gift highlight (with a calm amber glow while it is waiting), the level and its progress, the weekly
 * streak, the medals, and the gift cases earned so far. With celebrations switched off there is no glow, streak or medals; a
 * waiting gift still shows its plain highlight row once, because free cases are information about the balance.
 */
export function RewardsBox({ model, gifts, glow, shineMedal, onGotIt }: { model: HeroModel; gifts: UnseenGifts; glow: boolean; shineMedal: number | null; onGotIt: () => void }) {
  const { t } = useTranslation();
  const hasGifts = gifts.total > 0;
  const glowing = hasGifts && glow;
  return (
    <section
      aria-label={t('hero.rewards')}
      data-testid="rewards"
      data-glow={glowing ? '' : undefined}
      className={cx('relative min-w-0 rounded-xl bg-rail/45 p-3 ring-1 ring-white/20 sm:p-3.5', glowing && 'hero-glow')}
    >
      {glowing && <span className="hero-glow-shine" aria-hidden />}
      {hasGifts && <GiftRow gifts={gifts} onGotIt={onGotIt} />}
      <div className="space-y-3">
        {model.level && <LevelBar level={model.level} />}
        {(model.streak || model.badges) && (
          <div className={cx('flex flex-wrap items-center justify-between gap-x-4 gap-y-2', model.level && 'border-t border-white/20 pt-3')}>
            {model.streak ? <StreakLine streak={model.streak} /> : <span />}
            {model.badges && <MedalRow medals={model.badges} shine={glow ? shineMedal : null} />}
          </div>
        )}
        {model.giftsEarned !== null && (
          <p data-testid="gifts-earned" className="flex items-center gap-1.5 text-[12.5px] font-medium leading-snug">
            <Gift className="size-3.5 shrink-0 text-reward" aria-hidden />
            {t('hero.gifts', { count: model.giftsEarned })}
          </p>
        )}
      </div>
    </section>
  );
}

/** Does the rewards box have anything to show? (Otherwise the bars take the whole width.) */
export const hasRewards = (model: HeroModel, gifts: UnseenGifts): boolean => gifts.total > 0 || !!model.level || !!model.streak || !!model.badges || model.giftsEarned !== null;
