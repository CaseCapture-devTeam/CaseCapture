import { isRealTime } from '@casecapture/shared';
import { dateText } from '@/lib/dates';
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Ticket } from 'lucide-react';
import { Dialog } from '@/ui/overlays';
import { Button } from '@/ui/primitives';
import { useSession } from '@/features/auth/session';
import { useBilling } from '@/features/billing/store';
import { openAddCases, openFirstPackCheckout } from '@/features/billing/checkoutStore';
import { OutOfCasesInvite } from '@/features/referral/OutOfCasesInvite';
import { useQuotaDialog } from './gate';

/** The friendly "you're out of cases" stop. Cases and photos are never touched — only a new count is refused. */
export function QuotaDialog() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const reason = useQuotaDialog((s) => s.reason);
  const hide = useQuotaDialog((s) => s.hide);
  const claims = useSession((s) => s.licence);
  const online = useSession((s) => s.online);
  const pack = useBilling((s) => s.plans?.packs[0]);
  const q = claims?.quota;
  const onCreate = claims?.countRule === 'create';

  // Prices are needed for the "Buy +N cases" button: fetch them (or use the saved copy) when the pop-up opens.
  useEffect(() => {
    if (reason && !useBilling.getState().plans) void useBilling.getState().loadPlans();
  }, [reason]);

  // Extra cases are only used once a plan's monthly cases run out, so they are offered only to someone on a plan with a monthly limit.
  const canBuyPack = reason === 'limit_reached' && !!pack;
  const yearly = q?.period === 'year';
  const title = reason === 'trial_exhausted' ? t('quota.trialTitle', { count: q?.trialLimit ?? 0 }) : t(yearly ? 'quota.limitTitleYear' : 'quota.limitTitle');
  const renews = q && isRealTime(q.periodEnd) ? dateText(q.periodEnd, undefined, { day: 'numeric', month: 'long' }) : null;
  const intro =
    reason === 'trial_exhausted'
      ? t('quota.trialBody', { count: q?.trialLimit ?? 0 })
      : renews
        ? t(yearly ? 'quota.limitBodyYear' : 'quota.limitBodyRenews', { count: (q?.monthlyLimit ?? 0) + (q?.bonusRemaining ?? 0), date: renews })
        : t('quota.limitBody', { count: (q?.monthlyLimit ?? 0) + (q?.bonusRemaining ?? 0) });

  return (
    <Dialog
      open={reason !== null}
      onOpenChange={(o) => !o && hide()}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={hide}>
            {t('quota.notNow')}
          </Button>
          {canBuyPack && (
            <Button
              variant="secondary"
              disabled={!online}
              title={!online ? t('subscription.needInternet') : undefined}
              onClick={async () => {
                hide();
                if (!(await openFirstPackCheckout())) nav('/subscription#plans');
              }}
            >
              {t('quota.buyPack', { count: pack.cases })}
            </Button>
          )}
          {/* One way in for every kind of top-up: the chooser (Plan or Wallet) opens right here and leads on from there. */}
          <Button
            variant="primary"
            autoFocus
            onClick={() => {
              hide();
              openAddCases();
            }}
          >
            {t('addCases.cta')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <span className="grid size-12 place-items-center rounded-2xl bg-warn-soft text-warn">
          <Ticket className="size-6" aria-hidden />
        </span>
        <p className="text-[14.5px] leading-relaxed text-ink-2">{intro}</p>
        <p className="text-[14px] leading-relaxed text-ink-3">{onCreate ? t('quota.safeCreate') : t('quota.safeExport')}</p>
        {/* The free way, next to paying (the buttons below work as always). It stays on top of this pop-up: the invite pop-up opens over it. */}
        <OutOfCasesInvite className="rounded-xl border border-line bg-surface-2 p-3.5" />
      </div>
    </Dialog>
  );
}
