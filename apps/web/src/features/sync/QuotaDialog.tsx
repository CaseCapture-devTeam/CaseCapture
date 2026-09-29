import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Ticket } from 'lucide-react';
import { Dialog } from '@/ui/overlays';
import { Button } from '@/ui/primitives';
import { useSession } from '@/features/auth/session';
import { useQuotaDialog } from './gate';

/** The friendly "you're out of cases" stop. Cases and photos are never touched — only a new count is refused. */
export function QuotaDialog() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const reason = useQuotaDialog((s) => s.reason);
  const hide = useQuotaDialog((s) => s.hide);
  const claims = useSession((s) => s.licence);
  const q = claims?.quota;
  const onCreate = claims?.countRule === 'create';

  const title = reason === 'trial_exhausted' ? t('quota.trialTitle', { count: q?.trialLimit ?? 0 }) : t('quota.limitTitle');
  const renews = q && q.periodEnd > 0 ? new Date(q.periodEnd).toLocaleDateString(undefined, { day: 'numeric', month: 'long' }) : null;
  const intro =
    reason === 'trial_exhausted'
      ? t('quota.trialBody', { count: q?.trialLimit ?? 0 })
      : renews
        ? t('quota.limitBodyRenews', { count: (q?.monthlyLimit ?? 0) + (q?.bonusRemaining ?? 0), date: renews })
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
          <Button
            variant="primary"
            autoFocus
            onClick={() => {
              hide();
              nav('/subscription');
            }}
          >
            {t('quota.seePlans')}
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
      </div>
    </Dialog>
  );
}
