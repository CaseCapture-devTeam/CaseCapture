import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Gift, Trophy } from 'lucide-react';
import { levelNameOf } from '@/features/engagement/levels';
import { HeroAction } from './HeroAction';
import type { Gift as GiftItem, UnseenGifts } from './rewardSignals';

/** Why a gift came, in plain words: the campaign's own label, or by reason (a level gift names the level). */
export function useReasonText() {
  const { t, i18n } = useTranslation();
  return (g: GiftItem): string => {
    if (g.label) return g.label;
    if (g.reason === 'level') {
      const name = (g.levelId && (levelNameOf(g.levelId, i18n.language) ?? t(`engage.level.${g.levelId}`, { defaultValue: '' }))) || '';
      return name ? t('hero.giftReason.level', { name }) : t('hero.giftReason.gift');
    }
    if (g.reason === 'streak' || g.reason === 'weekly') return t(`rewards.reason.${g.reason}`);
    return t(`hero.giftReason.${g.reason}`);
  };
}

/**
 * The highlight row at the top of the rewards box when the system gave free cases: "+2 free cases", why, and a Got it button
 * that remembers it was seen. Several gifts stack into one total with their reasons (three lines, then "and N more").
 * Announced politely to screen readers. Amber fill with the dark `on-reward` text (8.0:1 on the amber end, 6.2:1 on the orange end).
 *
 * With `levelUp` it is the level-up moment: the same panel with a title ("You reached Silver") above the gifts; the level's own gift line is not repeated
 * (the title says it), the total still counts it. A level reached without a gift is just the title and Got it.
 * `secondary` is a second button beside Got it (the level-up's Invite); Got it stays the primary action, last in the row.
 */
export function GiftRow({ gifts, onGotIt, levelUp, secondary }: { gifts: UnseenGifts; onGotIt: () => void; levelUp?: { id: string; name: string }; secondary?: ReactNode }) {
  const { t } = useTranslation();
  const reason = useReasonText();
  const lines = levelUp ? gifts.lines.filter((g) => !(g.reason === 'level' && g.levelId === levelUp.id)) : gifts.lines;
  const hasGifts = gifts.total > 0;
  return (
    <div role="status" data-testid={levelUp ? 'level-up' : 'gift-row'} className="relative mb-3 rounded-lg bg-grad-reward p-2.5 text-on-reward">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
        <p className="flex min-w-0 flex-1 basis-32 items-center gap-2 text-[14px] font-bold">
          {levelUp ? <Trophy className="size-4 shrink-0" aria-hidden /> : <Gift className="size-4 shrink-0" aria-hidden />}
          {levelUp ? <span data-testid="level-up-title">{t('rewards.levelUp.title', { name: levelUp.name })}</span> : <span data-testid="gift-total">{t('hero.giftTotal', { count: gifts.total })}</span>}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          {secondary}
          <HeroAction tone="solid" testId="gift-got-it" onClick={onGotIt}>
            {t('hero.gotIt')}
          </HeroAction>
        </div>
      </div>
      {levelUp && hasGifts && (
        <p className="mt-1 flex items-center gap-2 text-[13.5px] font-bold">
          <Gift className="size-4 shrink-0" aria-hidden />
          <span data-testid="gift-total">{t('hero.giftTotal', { count: gifts.total })}</span>
        </p>
      )}
      {(lines.length > 0 || gifts.more > 0) && (
        <ul className="mt-1 space-y-0.5 text-[12.5px] font-medium leading-snug">
          {lines.map((g) => (
            <li key={g.ids[0]} data-testid="gift-line">
              {lines.length === 1 && gifts.more === 0 && !levelUp ? reason(g) : `+${g.cases} · ${reason(g)}`}
            </li>
          ))}
          {gifts.more > 0 && <li data-testid="gift-more">{t('hero.giftMore', { count: gifts.more })}</li>}
        </ul>
      )}
    </div>
  );
}
