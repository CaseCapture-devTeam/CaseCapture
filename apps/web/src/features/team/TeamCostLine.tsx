import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { CircleCheck, Gift, Ticket, Wallet } from 'lucide-react';
import { Card } from '@/ui/primitives';
import { formatMoney } from '@/features/billing/logic';
import { OutOfCasesCard } from '@/features/cases/editor/ExportCharge';
import type { TeamCostPlan } from './lead/cost';

/**
 * The one clear sentence about what sharing the case costs, in the reader's language ("Your first 2 shared cases are free · 1 left after this one"), for a
 * one-line footer too. A plan that costs nothing to say (`paid`) or says nothing (`open`) gives its own short sentence, or '' for `open`.
 */
export function teamCostText(plan: TeamCostPlan, t: TFunction, lang: string): string {
  switch (plan.kind) {
    case 'open':
      return '';
    case 'paid':
      return t('team.cost.paid');
    case 'blocked':
      return t(plan.reason === 'trial_exhausted' ? 'team.cost.blockedTrial' : 'team.cost.blockedLimit');
    case 'free':
      if (plan.total <= 1) return t('team.cost.freeOne');
      return plan.leftAfter > 0
        ? t('team.cost.freeMore', { total: plan.total, count: plan.leftAfter })
        : t('team.cost.freeLast', { total: plan.total });
    default: {
      const last = plan.leftAfter === 0;
      switch (plan.source) {
        case 'wallet':
          return t('team.cost.wallet', { price: formatMoney(plan.price, lang) });
        case 'trial':
          return last ? t('team.cost.trialLast') : t('team.cost.trial', { count: plan.leftAfter ?? 0 });
        case 'bonus':
          return last ? t('team.cost.bonusLast') : t('team.cost.bonus', { count: plan.leftAfter ?? 0 });
        default:
          if (plan.unlimited) return t('team.cost.planUnlimited');
          return last ? t('team.cost.planLast') : t('team.cost.plan', { count: plan.leftAfter ?? 0 });
      }
    }
  }
}

/**
 * Above "Share with colleagues": what sharing this case will cost, before the dentist taps (a free first shared case, or one case from the plan / the pack /
 * the trial, or one credit), or the same "nothing is left" card the export page shows, with the same Recharge button. Once the case is paid for the cost is
 * never mentioned again: only "Already paid for this case" (and, while it is shared, that adding colleagues and updates are free).
 */
export function TeamCostLine({ plan, online, shared = false }: { plan: TeamCostPlan; online: boolean; shared?: boolean }) {
  const { t, i18n } = useTranslation();

  if (plan.kind === 'open') return null;

  if (plan.kind === 'paid') {
    return (
      <p className="flex items-center gap-2 text-[13.5px] leading-snug text-ink-2" data-testid="team-cost" data-cost="paid">
        <CircleCheck className="size-4 shrink-0 text-ok" aria-hidden />
        <span>
          {t('team.cost.paid')}
          {shared ? ` ${t('team.cost.updatesFree')}` : ''}
        </span>
      </p>
    );
  }

  if (plan.kind === 'blocked') return <OutOfCasesCard message={teamCostText(plan, t, i18n.language)} />;

  const Icon = plan.kind === 'free' ? Gift : plan.source === 'wallet' ? Wallet : Ticket;
  return (
    <Card
      className="flex items-start gap-3 border-accent/30 bg-accent-soft p-3.5"
      role="status"
      data-testid="team-cost"
      data-cost={plan.kind === 'free' ? 'free' : plan.source}
    >
      <Icon className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden />
      <div className="min-w-0">
        <p className="text-[14px] font-semibold leading-snug text-ink">{teamCostText(plan, t, i18n.language)}</p>
        <p className="mt-0.5 text-[13px] leading-snug text-ink-2">{t(plan.kind === 'free' ? 'team.cost.onceFree' : 'team.cost.once')}</p>
        {!online && <p className="mt-0.5 text-[13px] leading-snug text-ink-2">{t('team.cost.needsConnection')}</p>}
      </div>
    </Card>
  );
}
