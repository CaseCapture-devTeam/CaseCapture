import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowLeft, Hourglass, Ticket } from 'lucide-react';
import { Badge, Button, Card, PageHeader, cx } from '@/ui/primitives';
import { useQuota } from '@/features/sync/useQuota';

/**
 * Temporary /subscription page. It shows where the dentist stands on their current plan (free trial or monthly cases)
 * and says paid plans are on the way; the real plan and checkout screens replace it in the subscriptions branch.
 */
export default function SubscriptionPlaceholder() {
  const { t } = useTranslation();
  const { claims, pending, summary } = useQuota();
  const q = claims?.quota;

  // "Used" = what the licence card says plus cases counted on this device that the card doesn't include yet.
  let used = 0;
  let total: number | null = null;
  if (q) {
    if (q.isTrial) {
      used = q.trialUsed + pending;
      total = q.trialLimit;
    } else if (q.monthlyLimit !== null) {
      used = (Date.now() > q.periodEnd ? 0 : q.usedThisPeriod) + pending;
      total = q.monthlyLimit + q.bonusRemaining;
    }
  }
  const shown = total === null ? used : Math.min(used, total);
  const pct = total ? Math.min(100, Math.round((shown / total) * 100)) : 0;
  const full = total !== null && shown >= total;
  const renews = q && !q.isTrial && q.periodEnd > 0 ? new Date(q.periodEnd).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : null;

  return (
    <div className="mx-auto w-full max-w-[760px] px-4 py-6 sm:px-6 lg:py-10">
      <Link to="/" className="mb-4 inline-flex min-h-11 items-center gap-2 text-[14px] font-semibold text-ink-3 hover:text-ink">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
        {t('nav.home')}
      </Link>
      <PageHeader title={t('subscription.title')} subtitle={t('subscription.subtitle')} />

      <Card className="mt-6 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent-text">
              <Ticket className="size-5" aria-hidden />
            </span>
            <div>
              <div className="text-[12.5px] font-semibold text-ink-3">{t('subscription.currentPlan')}</div>
              <div className="text-[18px] font-bold leading-tight text-ink">{q?.isTrial ? t('subscription.trial') : (claims?.plan.name ?? t('subscription.trial'))}</div>
            </div>
          </div>
          {q?.isTrial && <Badge tone="accent">{t('subscription.oneTime')}</Badge>}
        </div>

        {q && total !== null && (
          <div className="mt-5">
            <div className="mb-2 flex items-baseline justify-between gap-3 text-[14px]">
              <span className="font-semibold text-ink">{t(q.isTrial ? 'subscription.usedTrial' : 'subscription.usedMonth', { used: shown, total })}</span>
              {summary && summary.kind !== 'unlimited' && (
                <span className={cx('text-[13px] font-medium tnum', summary.left <= 1 ? 'text-warn' : 'text-ink-3')}>{t('subscription.left', { count: summary.left })}</span>
              )}
            </div>
            <div
              role="progressbar"
              aria-label={t('subscription.usage')}
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={shown}
              className="h-2.5 overflow-hidden rounded-full bg-surface-3"
            >
              <div className={cx('h-full rounded-full transition-[width] duration-200 ease-out', full ? 'bg-warn' : 'bg-accent')} style={{ width: `${pct}%` }} />
            </div>
            {renews && <p className="mt-3 text-[13px] text-ink-3">{t('subscription.renews', { date: renews })}</p>}
          </div>
        )}
        {q && total === null && <p className="mt-4 text-[14.5px] font-medium text-ink-2">{t('subscription.unlimited')}</p>}
        {!q && <p className="mt-4 text-[14px] text-ink-3">{t('subscription.noDetails')}</p>}
      </Card>

      <Card className="mt-4 flex items-start gap-4 p-5 sm:p-6">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">
          <Hourglass className="size-5" aria-hidden />
        </span>
        <div>
          <h2 className="text-[16px] font-bold text-ink">{t('subscription.soonTitle')}</h2>
          <p className="mt-1 text-[14px] leading-relaxed text-ink-3">{t('subscription.soonBody')}</p>
        </div>
      </Card>

      <div className="mt-6">
        <Link to="/cases">
          <Button variant="secondary">{t('subscription.backToCases')}</Button>
        </Link>
      </div>
    </div>
  );
}
