import { useTranslation } from 'react-i18next';
import { Coins, CalendarClock, RefreshCw, Ticket, Trophy, TriangleAlert } from 'lucide-react';
import { creditsOf, type LevelInfo } from '@casecapture/shared';
import { Button, Card, cx } from '@/ui/primitives';
import { useQuota } from '@/features/sync/useQuota';
import { effectiveWalletBalance } from '@/features/sync/wallet';
import { useBilling } from '@/features/billing/store';
import { useCreditPrice } from '@/features/billing/useCreditPrice';
import { casesLeft, formatDate, formatMoneyExact, pick, standingFromLicence, standingFromSubscription, type Standing } from '@/features/billing/logic';
import { levelProgress } from '@/features/engagement/levels';

/** A thin progress bar that sits on the hero gradient (solid white on a translucent track, so it reads on both ends). */
function HeroMeter({ label, value, max }: { label: string; value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(value, max)} className="h-2 overflow-hidden rounded-full bg-white/25">
      <div className="h-full rounded-full bg-white transition-[width] duration-200 ease-out motion-reduce:transition-none" style={{ width: `${pct}%` }} />
    </div>
  );
}

function LevelStrip({ level, lang }: { level: LevelInfo; lang: string }) {
  const { t } = useTranslation();
  const p = levelProgress(level, lang);
  return (
    <div className="mt-5 rounded-xl bg-white/12 p-3.5 ring-1 ring-white/20">
      <div className="flex items-center gap-2 text-[14px] font-semibold">
        <Trophy className="size-4" aria-hidden />
        {t('engage.levelLabel', { name: p.name })}
      </div>
      {p.next ? (
        <>
          <div className="mt-2.5">
            <HeroMeter label={t('engage.toNext', { count: p.next.remaining, name: p.next.name })} value={p.cases} max={level.next!.minCases} />
          </div>
          <p className="mt-2 text-[13px] leading-snug">
            {t('engage.toNext', { count: p.next.remaining, name: p.next.name })}
            {p.next.giftCredits > 0 && <span className="text-white/90"> · {t('engage.giftHint', { name: p.next.name, credits: t('wallet.credits', { count: p.next.giftCredits }) })}</span>}
          </p>
        </>
      ) : (
        <p className="mt-1.5 text-[13px]">{t('engage.top')}</p>
      )}
    </div>
  );
}

/**
 * The first thing on the plans page: what the dentist has right now, on the navy hero card.
 * A free trial ("2 of 3 free cases left"), a plan ("9 of 15 cases left"), or credits ("12 credits"); the other kind is a
 * small extra line. With loyalty levels on, the level badge and the progress to the next level are shown too.
 */
export function StatusHero() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { claims, pending } = useQuota();
  const sub = useBilling((s) => s.subscription);
  const subState = useBilling((s) => s.subState);
  const wallet = useBilling((s) => s.wallet);
  const price = useCreditPrice();

  const now = Date.now();
  const standing: Standing | null = sub ? standingFromSubscription(sub, pending, now) : claims ? standingFromLicence(claims, pending, now) : null;

  if (!standing) {
    if (subState.status === 'error') {
      return (
        <Card className="p-5 sm:p-6" role="alert">
          <p className="text-[14.5px] font-medium text-ink-2">{t('subscription.loadFailed')}</p>
          <Button className="mt-3" variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void useBilling.getState().loadSubscription()}>
            {t('common.retry')}
          </Button>
        </Card>
      );
    }
    return (
      <div className="h-[168px] animate-pulse rounded-[var(--radius)] bg-surface-2 motion-reduce:animate-none" aria-busy aria-label={t('tracks.loading')} />
    );
  }

  // The wallet: the server's balance minus what this device spent since its licence card was made.
  const cardBalance = effectiveWalletBalance(claims, pending, now);
  const spentHere = claims?.wallet && cardBalance !== null ? Math.max(0, claims.wallet.balance - cardBalance) : 0;
  const balance = wallet ? wallet.balance - spentHere : cardBalance;
  const credits = balance === null ? 0 : creditsOf(balance, price);
  const negative = balance !== null && balance < 0;
  const level = wallet?.level ?? claims?.level ?? null;

  const trial = standing.kind === 'trial';
  const left = casesLeft(standing);
  const unlimited = standing.limit === null && !trial;
  const total = standing.limit === null ? 0 : standing.limit + (trial ? 0 : standing.bonusRemaining);
  const shownUsed = Math.min(standing.used, total || standing.used);
  const trialActive = trial && (left ?? 0) > 0;
  const mode: 'plan' | 'trial' | 'credits' = !trial ? 'plan' : trialActive ? 'trial' : 'credits';
  const planName = typeof standing.planName === 'string' ? standing.planName : pick(standing.planName, lang);
  const next = sub?.scheduled?.[0];

  const Icon = mode === 'plan' ? CalendarClock : mode === 'trial' ? Ticket : Coins;
  const label = mode === 'plan' ? t('tracks.hero.plan', { name: planName }) : mode === 'trial' ? t('tracks.hero.trial') : t('tracks.hero.credits');
  const big =
    mode === 'plan'
      ? unlimited
        ? t('tracks.hero.unlimited')
        : t('tracks.hero.planLeft', { left: left ?? 0, total })
      : mode === 'trial'
        ? t('tracks.hero.trialLeft', { left: left ?? 0, total })
        : t('wallet.credits', { count: negative ? 0 : credits });

  return (
    <section aria-label={t('tracks.heroLabel')} className="overflow-hidden rounded-[var(--radius)] bg-grad-hero p-5 text-white shadow-sm sm:p-7">
      <div className="flex items-center gap-2 text-[14px] font-semibold">
        <Icon className="size-4" aria-hidden />
        {label}
      </div>
      <div className="mt-2 text-[32px] font-bold leading-tight tracking-[-0.02em] tnum sm:text-[38px]" dir="auto" aria-live="polite">
        {big}
      </div>

      {mode === 'plan' && !unlimited && (
        <div className="mt-3.5 max-w-[460px]">
          <HeroMeter label={t('subscription.usage')} value={shownUsed} max={total} />
        </div>
      )}
      {mode === 'plan' && standing.endsAt && <p className="mt-3 text-[14px]">{t('subscription.activeUntil', { date: formatDate(standing.endsAt, lang) })}</p>}
      {mode === 'credits' && !negative && <p className="mt-1 text-[14px]">{t('tracks.hero.creditsWorth', { amount: formatMoneyExact(balance ?? 0, lang) })}</p>}
      {mode !== 'credits' && credits > 0 && <p className="mt-1.5 text-[14px] font-medium">{t('tracks.hero.plusCredits', { credits: t('wallet.credits', { count: credits }) })}</p>}
      {next && <p className="mt-1.5 text-[14px]">{t('tracks.hero.next', { name: pick(next.planName, lang), date: formatDate(next.startsAt, lang) })}</p>}

      {negative && (
        <p role="alert" className={cx('mt-3 flex items-start gap-2 rounded-lg bg-white/15 px-3 py-2 text-[13.5px] font-medium')}>
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t('wallet.negativeNote')}
        </p>
      )}

      {level && <LevelStrip level={level} lang={lang} />}
    </section>
  );
}
