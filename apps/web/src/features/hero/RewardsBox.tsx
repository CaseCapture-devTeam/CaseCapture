import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Flame, Gift, Trophy } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { levelNameOf } from '@/features/engagement/levels';
import { LevelBar, MiniLevel, useLevelLine } from './LevelBar';
import { useRewardsOpen } from './useRewards';
import { HeroAction } from './HeroAction';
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
interface RewardsProps {
  model: HeroModel;
  gifts: UnseenGifts;
  glow: boolean;
  shineMedal: number | null;
  onGotIt: () => void;
}

/** The rewards box. `compact` (phones) is one slim accordion row that opens by itself when there is a gift to see. */
export function RewardsBox({ compact = false, ...props }: RewardsProps & { compact?: boolean }) {
  return compact ? <CompactRewards {...props} /> : <FullRewards {...props} />;
}

function FullRewards({ model, gifts, glow, shineMedal, onGotIt }: RewardsProps) {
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

/**
 * The phone form: one slim row (trophy, level name, a small flexible bar, "8/25", a tiny flame and the streak, a chevron) that
 * opens like an accordion to the next-reward line, the streak, the medals and the gifts earned. Collapsed by default and
 * remembered on the device. While there is a new gift, a new medal or an almost-there level it opens and glows by itself, so
 * a gift is never hidden behind a tap.
 */
function CompactRewards({ model, gifts, glow, shineMedal, onGotIt }: RewardsProps) {
  const { t } = useTranslation();
  const bodyId = useId();
  const hasGifts = gifts.total > 0;
  const glowing = hasGifts && glow;
  const almostKey = model.level?.almost && model.level.next ? model.level.next.name : null;
  const { open, toggle } = useRewardsOpen(gifts.total, glow ? shineMedal : null, almostKey);
  const levelLine = useLevelLine(model.level);
  const summary = model.level && levelLine ? `${levelLine.label}: ${model.level.next ? t('hero.levelCases', { cases: model.level.cases, max: model.level.next.minCases }) : t('hero.levelTop')}` : t('hero.rewards');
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
        {model.level ? (
          <>
            <Trophy className="size-3.5 shrink-0" aria-hidden />
            <MiniLevel level={model.level} />
          </>
        ) : (
          <>
            <Gift className="size-3.5 shrink-0" aria-hidden />
            <span className="flex-1 text-[13px] font-semibold">{t('hero.rewards')}</span>
          </>
        )}
        {model.streak && (
          <span data-testid="streak-mini" className="flex shrink-0 items-center gap-0.5 text-[13px] font-bold tnum">
            <Flame className="size-3.5 text-reward" aria-hidden />
            {model.streak.weeks}
          </span>
        )}
        <ChevronDown className={cx('size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div id={bodyId} data-testid="rewards-body" className="space-y-2.5 px-3 pb-3 pt-1">
          {hasGifts && <GiftRow gifts={gifts} onGotIt={onGotIt} />}
          {levelLine && <p className="text-[12.5px] leading-snug">{levelLine.line}</p>}
          {(model.streak || model.badges) && (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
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
      )}
    </section>
  );
}

/** Does the rewards box have anything to show? (Otherwise the bars take the whole width.) */
export const hasRewards = (model: HeroModel, gifts: UnseenGifts): boolean => gifts.total > 0 || !!model.level || !!model.streak || !!model.badges || model.giftsEarned !== null;
