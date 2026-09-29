import { useTranslation } from 'react-i18next';
import { CalendarClock, Crown, Infinity as InfinityIcon, Layers, RefreshCw, Ticket, TriangleAlert, WifiOff } from 'lucide-react';
import type { SubscriptionResponse } from '@casecapture/shared';
import { Badge, Button, Card, cx } from '@/ui/primitives';
import { useSession } from '@/features/auth/session';
import { useQuota } from '@/features/sync/useQuota';
import { useBilling } from '@/features/billing/store';
import { useCheckout, openFirstPackCheckout } from '@/features/billing/checkoutStore';
import { toast } from '@/ui/overlays';
import { casesLeft, formatDate, pick, standingFromLicence, standingFromSubscription, type Standing } from '@/features/billing/logic';

export function Meter({ label, value, max, warn }: { label: string; value: number; max: number; warn?: boolean }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
      className="h-2.5 overflow-hidden rounded-full bg-surface-3"
    >
      <div className={cx('h-full rounded-full transition-[width] duration-200 ease-out', warn ? 'bg-warn' : 'bg-accent')} style={{ width: `${pct}%` }} />
    </div>
  );
}

function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none', className)} />;
}

/** "Where you stand": trial or plan, days left, cases used, scheduled renewals, and the next actions. */
export function CurrentPlanCard({ onSeePlans }: { onSeePlans: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const online = useSession((s) => s.online);
  const { claims, pending } = useQuota();
  const sub = useBilling((s) => s.subscription);
  const subState = useBilling((s) => s.subState);
  const plans = useBilling((s) => s.plans);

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
      <Card className="p-5 sm:p-6" aria-busy>
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mt-4 h-3 w-full" />
        <Skeleton className="mt-6 h-10 w-52" />
      </Card>
    );
  }

  const trial = standing.kind === 'trial';
  const left = casesLeft(standing);
  const unlimited = standing.limit === null;
  const total = standing.limit === null ? 0 : standing.limit + (trial ? 0 : standing.bonusRemaining);
  const shownUsed = Math.min(standing.used, total || standing.used);
  const low = left !== null && left <= 1;
  const planName = trial ? t('subscription.trial') : typeof standing.planName === 'string' ? standing.planName : pick(standing.planName, lang);
  const ending = !trial && standing.daysLeft !== null && standing.daysLeft <= 7;
  const canPack = !trial && !unlimited && (plans?.packs.length ?? 0) > 0;
  const scheduled = sub?.scheduled ?? [];
  const current = standing.planCode && standing.billing ? { planCode: standing.planCode, billing: standing.billing } : null;
  const otherBilling = current ? (current.billing === 'yearly' ? 'monthly' : 'yearly') : null;
  const offlineHint = !online ? t('subscription.needInternet') : undefined;

  return (
    <Card className="overflow-hidden">
      <div className="p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <span className={cx('grid size-12 place-items-center rounded-2xl', trial ? 'bg-surface-2 text-ink-2' : 'bg-accent-soft text-accent-text')}>
              {trial ? <Ticket className="size-6" aria-hidden /> : <Crown className="size-6" aria-hidden />}
            </span>
            <div>
              <div className="text-[12.5px] font-semibold text-ink-3">{t('subscription.currentPlan')}</div>
              <h2 className="text-[22px] font-bold leading-tight tracking-[-0.015em] text-ink">{planName}</h2>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {trial ? (
              <Badge tone="accent">{t('subscription.oneTime')}</Badge>
            ) : (
              <>
                {standing.billing && <Badge tone="accent">{t(standing.billing === 'yearly' ? 'subscription.yearly' : 'subscription.monthly')}</Badge>}
                {ending && (
                  <Badge tone="warn">
                    <TriangleAlert className="size-3.5" aria-hidden />
                    {t('subscription.endsSoon')}
                  </Badge>
                )}
              </>
            )}
          </div>
        </div>

        {!trial && standing.endsAt && (
          <p className="mt-4 text-[14.5px] text-ink-2">
            <span className="font-semibold text-ink">{t('subscription.activeUntil', { date: formatDate(standing.endsAt, lang) })}</span>
            {standing.daysLeft !== null && <span className="text-ink-3"> · {t('subscription.daysLeft', { count: standing.daysLeft })}</span>}
          </p>
        )}

        <div className="mt-5">
          {unlimited && !trial ? (
            <p className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              <InfinityIcon className="size-5 text-accent-text" aria-hidden />
              {t('subscription.unlimited')}
            </p>
          ) : (
            <>
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="text-[14.5px] font-semibold text-ink tnum">
                  {trial ? t('subscription.trialLeft', { left: left ?? 0, total }) : t('subscription.usedMonth', { used: shownUsed, total })}
                </span>
                {!trial && left !== null && <span className={cx('text-[13px] font-medium tnum', low ? 'text-warn' : 'text-ink-3')}>{t('subscription.left', { count: left })}</span>}
              </div>
              <Meter label={t('subscription.usage')} value={shownUsed} max={total} warn={low} />
              {!trial && standing.periodEnd && <p className="mt-2.5 text-[13px] text-ink-3">{t('subscription.renews', { date: formatDate(standing.periodEnd, lang, false) })}</p>}
            </>
          )}
          {standing.bonusRemaining > 0 && !trial && (
            <p className="mt-3 inline-flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-1.5 text-[13px] font-semibold text-ink-2">
              <Layers className="size-4 text-accent-text" aria-hidden />
              {t('subscription.bonus', { count: standing.bonusRemaining })}
            </p>
          )}
        </div>

        {scheduled.length > 0 && <ScheduledList items={scheduled} lang={lang} />}
      </div>

      <div className="flex flex-col gap-3 border-t border-line bg-surface-2/50 px-5 py-4 sm:px-6">
        <div className="flex flex-wrap gap-2">
          {trial ? (
            <Button variant="primary" size="lg" className="w-full sm:w-auto" onClick={onSeePlans}>
              {t('subscription.choosePlan')}
            </Button>
          ) : (
            <>
              {current && (
                <Button
                  variant="primary"
                  disabled={!online}
                  title={offlineHint}
                  onClick={() => useCheckout.getState().open({ kind: 'plan', planCode: current.planCode, billing: current.billing })}
                  icon={<RefreshCw className="size-4" aria-hidden />}
                >
                  {t('subscription.renew')}
                </Button>
              )}
              <Button variant="secondary" onClick={onSeePlans}>
                {t('subscription.upgrade')}
              </Button>
              {current && otherBilling && (
                <Button
                  variant="secondary"
                  disabled={!online}
                  title={offlineHint}
                  onClick={() => useCheckout.getState().open({ kind: 'plan', planCode: current.planCode, billing: otherBilling })}
                >
                  {t(otherBilling === 'yearly' ? 'subscription.switchYearly' : 'subscription.switchMonthly')}
                </Button>
              )}
              {canPack && (
                <Button
                  variant="secondary"
                  disabled={!online}
                  title={offlineHint}
                  onClick={async () => {
                    if (!(await openFirstPackCheckout())) toast(t('subscription.loadFailed'), { tone: 'error' });
                  }}
                >
                  {t('subscription.buyCases')}
                </Button>
              )}
            </>
          )}
        </div>
        {!online && (
          <p className="flex items-center gap-2 text-[13px] font-medium text-warn" role="status">
            <WifiOff className="size-4 shrink-0" aria-hidden />
            {t('subscription.needInternet')}
          </p>
        )}
      </div>
    </Card>
  );
}

function ScheduledList({ items, lang }: { items: SubscriptionResponse['scheduled']; lang: string }) {
  const { t } = useTranslation();
  return (
    <div className="mt-5 rounded-xl border border-line bg-surface-2 p-3.5">
      <h3 className="text-[12.5px] font-bold uppercase tracking-[0.06em] text-ink-3">{t('subscription.scheduledTitle')}</h3>
      <ul className="mt-2 flex flex-col gap-2">
        {items.map((s) => (
          <li key={s.id} className="flex items-start gap-2.5 text-[14px] text-ink-2">
            <CalendarClock className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
            <span>
              <span className="font-semibold text-ink">
                {pick(s.planName, lang)} · {t(s.billing === 'yearly' ? 'subscription.yearly' : 'subscription.monthly')}
              </span>{' '}
              — {t('subscription.startsOn', { date: formatDate(s.startsAt, lang) })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
