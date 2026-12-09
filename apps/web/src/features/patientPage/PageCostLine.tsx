import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { CircleCheck, Gift, Ticket, Wallet } from 'lucide-react';
import { Card } from '@/ui/primitives';
import { formatMoney } from '@/features/billing/logic';
import { OutOfCasesCard } from '@/features/cases/editor/ExportCharge';
import type { PageCostPlan } from './cost';

/** The one clear sentence about what the page costs, in the reader's language ("Your first 2 patient pages are free · 1 left after this one"). */
export function pageCostText(plan: Extract<PageCostPlan, { kind: 'free' | 'charge' }>, t: TFunction, lang: string): string {
  if (plan.kind === 'free') {
    if (plan.total <= 1) return t('patientPage.cost.freeOne');
    return plan.leftAfter > 0 ? t('patientPage.cost.freeMore', { total: plan.total, count: plan.leftAfter }) : t('patientPage.cost.freeLast', { total: plan.total });
  }
  const last = plan.leftAfter === 0;
  switch (plan.source) {
    case 'wallet':
      return t('patientPage.cost.wallet', { price: formatMoney(plan.price, lang) });
    case 'trial':
      return last ? t('patientPage.cost.trialLast') : t('patientPage.cost.trial', { count: plan.leftAfter ?? 0 });
    case 'bonus':
      return last ? t('patientPage.cost.bonusLast') : t('patientPage.cost.bonus', { count: plan.leftAfter ?? 0 });
    default:
      if (plan.unlimited) return t('patientPage.cost.planUnlimited');
      return last ? t('patientPage.cost.planLast') : t('patientPage.cost.plan', { count: plan.leftAfter ?? 0 });
  }
}

/**
 * Above "Create the patient's page": what this page will cost, before the dentist taps (a free first page, or one case from the plan / the pack / the
 * trial, or one credit), or the same "nothing is left" card the export page shows, with the same Recharge button. Once the case's page is paid for (it
 * exists, or it was made and stopped) the cost is never mentioned again: only "Updates are free."
 */
export function PageCostLine({ plan, online, hasPage }: { plan: PageCostPlan; online: boolean; hasPage: boolean }) {
  const { t, i18n } = useTranslation();

  if (plan.kind === 'open') return null;

  if (plan.kind === 'paid') {
    return (
      <p className="flex items-center gap-2 text-[13.5px] leading-snug text-ink-2" data-testid="pp-cost" data-cost="paid">
        <CircleCheck className="size-4 shrink-0 text-ok" aria-hidden />
        {t(hasPage ? 'patientPage.cost.updatesFree' : 'patientPage.cost.paidAgain')}
      </p>
    );
  }

  if (plan.kind === 'blocked') {
    return <OutOfCasesCard message={t(plan.reason === 'trial_exhausted' ? 'patientPage.cost.blockedTrial' : 'patientPage.cost.blockedLimit')} />;
  }

  const Icon = plan.kind === 'free' ? Gift : plan.source === 'wallet' ? Wallet : Ticket;
  return (
    <Card className="flex items-start gap-3 border-accent/30 bg-accent-soft p-3.5" role="status" data-testid="pp-cost" data-cost={plan.kind === 'free' ? 'free' : plan.source}>
      <Icon className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden />
      <div className="min-w-0">
        <p className="text-[14px] font-semibold leading-snug text-ink">{pageCostText(plan, t, i18n.language)}</p>
        <p className="mt-0.5 text-[13px] leading-snug text-ink-2">{t(plan.kind === 'free' ? 'patientPage.cost.onceFree' : 'patientPage.cost.once')}</p>
        {!online && <p className="mt-0.5 text-[13px] leading-snug text-ink-2">{t('patientPage.cost.needsConnection')}</p>}
      </div>
    </Card>
  );
}
