import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { CircleCheck, Gift, Ticket, Wallet, WifiOff } from 'lucide-react';
import { Card } from '@/ui/primitives';
import { formatMoney } from '@/features/billing/logic';
import { OutOfCasesCard } from '@/features/cases/editor/ExportCharge';
import type { VideoCostPlan } from './cost';

/** The one clear sentence about what the video costs ("Your first video is free", "Uses 1 case from your plan (4 left)", "1 credit (EGP 5)"). */
export function videoCostText(plan: Extract<VideoCostPlan, { kind: 'free' | 'charge' }>, t: TFunction, lang: string): string {
  if (plan.kind === 'free') {
    if (plan.total <= 1) return t('caseVideo.freeOne');
    return plan.leftAfter > 0 ? t('caseVideo.freeMore', { total: plan.total, count: plan.leftAfter }) : t('caseVideo.freeLast', { total: plan.total });
  }
  const last = plan.leftAfter === 0;
  switch (plan.source) {
    case 'wallet':
      return t('caseVideo.wallet', { price: formatMoney(plan.price, lang) });
    case 'trial':
      return last ? t('caseVideo.trialLast') : t('caseVideo.trial', { count: plan.leftAfter ?? 0 });
    case 'bonus':
      return last ? t('caseVideo.bonusLast') : t('caseVideo.bonus', { count: plan.leftAfter ?? 0 });
    default:
      if (plan.unlimited) return t('caseVideo.planUnlimited');
      return last ? t('caseVideo.planLast') : t('caseVideo.plan', { count: plan.leftAfter ?? 0 });
  }
}

/**
 * Above "Make the video": what it will cost, before the dentist taps (the free first video, or one case from the plan / the pack / the trial, or one credit), or the
 * same "nothing is left" card the export page shows. Once the case's video is paid for, or for the sample, it says that making it again is free.
 */
export function VideoCostLine({ plan, online }: { plan: VideoCostPlan; online: boolean }) {
  const { t, i18n } = useTranslation();
  if (plan.kind === 'open') return null;

  if (plan.kind === 'sample' || plan.kind === 'paid') {
    return (
      <p className="flex items-center gap-2 text-[13.5px] leading-snug text-ink-2" data-testid="cv-cost" data-cost={plan.kind}>
        <CircleCheck className="size-4 shrink-0 text-ok" aria-hidden />
        {t(plan.kind === 'sample' ? 'caseVideo.sampleFree' : 'caseVideo.paidAgain')}
      </p>
    );
  }

  if (plan.kind === 'blocked') return <OutOfCasesCard message={t(plan.reason === 'trial_exhausted' ? 'caseVideo.blockedTrial' : 'caseVideo.blockedLimit')} />;

  const Icon = plan.kind === 'free' ? Gift : plan.source === 'wallet' ? Wallet : Ticket;
  return (
    <Card className="flex items-start gap-3 border-accent/30 bg-accent-soft p-3.5" role="status" data-testid="cv-cost" data-cost={plan.kind === 'free' ? 'free' : plan.source}>
      <Icon className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden />
      <div className="min-w-0">
        <p className="text-[14px] font-semibold leading-snug text-ink">{videoCostText(plan, t, i18n.language)}</p>
        <p className="mt-0.5 text-[13px] leading-snug text-ink-2">{t(plan.kind === 'free' ? 'caseVideo.onceFree' : 'caseVideo.once')}</p>
        {!online && (
          <p className="mt-1 flex items-start gap-1.5 text-[13px] leading-snug text-warn" data-testid="cv-offline">
            <WifiOff className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {t('caseVideo.needsConnection')}
          </p>
        )}
      </div>
    </Card>
  );
}
