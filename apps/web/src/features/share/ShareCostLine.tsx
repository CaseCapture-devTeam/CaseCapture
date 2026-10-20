import { DEFAULT_TIME_ZONE, addCalendarDays } from '@casecapture/shared';
import { useTranslation } from 'react-i18next';
import { Ticket, Wallet } from 'lucide-react';
import { Card } from '@/ui/primitives';
import { useSession } from '@/features/auth/session';
import { formatDate } from '@/features/billing/logic';
import { OutOfCasesCard, useCostText } from '@/features/cases/editor/ExportCharge';
import { DEFAULT_CREDITS } from '@/features/sync/charge';
import type { ShareCostPlan } from './charge';

/**
 * Above "Create link", only for a case that was never charged: what the first link uses (the same words the Export step uses), and that it counts as the case's
 * export. A charged case shows nothing here. When nothing covers it, the same "out of cases" card with the Recharge button the Export step shows.
 */
export function ShareCostLine({ plan }: { plan: ShareCostPlan }) {
  const { t, i18n } = useTranslation();
  const cost = useCostText();
  const online = useSession((s) => s.online);
  const days = useSession((s) => s.licence?.credits?.freeWindowDays) ?? DEFAULT_CREDITS.freeWindowDays;

  if (plan.kind === 'none') return null;
  if (plan.kind === 'blocked') return <OutOfCasesCard message={t(plan.reason === 'trial_exhausted' ? 'share.cost.blockedTrial' : 'share.cost.blockedLimit')} />;

  const Icon = plan.source === 'wallet' ? Wallet : Ticket;
  return (
    <Card className="flex items-start gap-3 border-accent/30 bg-accent-soft p-3.5" role="status" data-testid="share-cost" data-cost={plan.source}>
      <Icon className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden />
      <div className="min-w-0">
        <p className="text-[14px] font-semibold leading-snug text-ink">{cost(plan)}</p>
        <p className="mt-0.5 text-[13px] leading-snug text-ink-2">{t('share.cost.once', { date: formatDate(addCalendarDays(Date.now(), days, DEFAULT_TIME_ZONE), i18n.language) })}</p>
        {!online && <p className="mt-0.5 text-[13px] leading-snug text-ink-2">{t('exportCharge.needsConnection')}</p>}
      </div>
    </Card>
  );
}
