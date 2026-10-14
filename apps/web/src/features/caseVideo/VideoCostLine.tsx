import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { CircleCheck, Eraser, Gift, Ticket, Wallet, WifiOff } from 'lucide-react';
import { Card } from '@/ui/primitives';
import { formatMoney } from '@/features/billing/logic';
import { OutOfCasesCard } from '@/features/cases/editor/ExportCharge';
import type { CleanCostPlan, VideoCostPlan } from './cost';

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

/** The sentence about removing the CaseCapture line ("Without the CaseCapture line: +1 credit (EGP 5)"). */
export function cleanCostText(plan: Extract<CleanCostPlan, { kind: 'charge' }>, t: TFunction, lang: string): string {
  const last = plan.leftAfter === 0;
  switch (plan.source) {
    case 'wallet':
      return t('caseVideo.studio.cleanWallet', { price: formatMoney(plan.price, lang) });
    case 'trial':
      return last ? t('caseVideo.studio.cleanTrialLast') : t('caseVideo.studio.cleanTrial', { count: plan.leftAfter ?? 0 });
    case 'bonus':
      return last ? t('caseVideo.studio.cleanBonusLast') : t('caseVideo.studio.cleanBonus', { count: plan.leftAfter ?? 0 });
    default:
      if (plan.unlimited) return t('caseVideo.studio.cleanUnlimited');
      return last ? t('caseVideo.studio.cleanPlanLast') : t('caseVideo.studio.cleanPlan', { count: plan.leftAfter ?? 0 });
  }
}

/** The short badge under the "Made with CaseCapture" switch while it is off ("+1 credit for this video"), or null when there is nothing to pay. */
export function cleanBadge(plan: CleanCostPlan | null): 'price' | 'paid' | 'sample' | 'blocked' | null {
  if (!plan) return null;
  if (plan.kind === 'charge' || plan.kind === 'open') return 'price';
  return plan.kind;
}

/**
 * Above "Make the video": what it will cost, before the dentist taps (the free first video, or one case from the plan / the pack / the trial, or one credit), or the
 * same "nothing is left" card the export page shows. Once the case's video is paid for, or for the sample, it says that making it again is free. While the CaseCapture
 * line is switched off (`clean`) it adds the one more case that costs. `compact`: the short form for the studio's bottom bar (the sentences only, no card).
 */
export function VideoCostLine({ plan, online, clean = null, compact = false }: { plan: VideoCostPlan; online: boolean; clean?: CleanCostPlan | null; compact?: boolean }) {
  const { t, i18n } = useTranslation();
  const cleanLine =
    clean?.kind === 'charge' ? (
      <p className="flex items-start gap-1.5 text-[13px] font-semibold leading-snug text-ink" data-testid="cv-clean-cost" data-clean="charge">
        <Eraser className="mt-0.5 size-3.5 shrink-0 text-accent-text" aria-hidden />
        {cleanCostText(clean, t, i18n.language)}
      </p>
    ) : clean?.kind === 'blocked' ? (
      <p className="flex items-start gap-1.5 text-[13px] font-semibold leading-snug text-warn" role="alert" data-testid="cv-clean-cost" data-clean="blocked">
        <Eraser className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {t(clean.reason === 'trial_exhausted' ? 'caseVideo.studio.cleanBlockedTrial' : 'caseVideo.studio.cleanBlockedLimit')}
      </p>
    ) : clean?.kind === 'paid' || clean?.kind === 'sample' ? (
      <p className="flex items-start gap-1.5 text-[13px] leading-snug text-ink-2" data-testid="cv-clean-cost" data-clean={clean.kind}>
        <Eraser className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden />
        {t(clean.kind === 'paid' ? 'caseVideo.studio.cleanPaid' : 'caseVideo.studio.cleanSample')}
      </p>
    ) : null;

  if (plan.kind === 'open' && !cleanLine) return null;

  if (plan.kind === 'sample' || plan.kind === 'paid') {
    return (
      <div className="flex flex-col gap-1" data-testid="cv-cost" data-cost={plan.kind}>
        <p className="flex items-center gap-2 text-[13.5px] leading-snug text-ink-2">
          <CircleCheck className="size-4 shrink-0 text-ok" aria-hidden />
          {t(plan.kind === 'sample' ? 'caseVideo.sampleFree' : 'caseVideo.paidAgain')}
        </p>
        {cleanLine}
        {!online && clean?.kind === 'charge' && (
          <p className="flex items-start gap-1.5 text-[13px] leading-snug text-warn" data-testid="cv-offline">
            <WifiOff className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {t('caseVideo.studio.brandOffline')}
          </p>
        )}
      </div>
    );
  }

  if (plan.kind === 'blocked') return <OutOfCasesCard message={t(plan.reason === 'trial_exhausted' ? 'caseVideo.blockedTrial' : 'caseVideo.blockedLimit')} />;

  if (plan.kind === 'open') return <div data-testid="cv-cost" data-cost="open">{cleanLine}</div>;

  const Icon = plan.kind === 'free' ? Gift : plan.source === 'wallet' ? Wallet : Ticket;
  const offline = !online && (
    <p className="mt-1 flex items-start gap-1.5 text-[13px] leading-snug text-warn" data-testid="cv-offline">
      <WifiOff className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      {t('caseVideo.needsConnection')}
    </p>
  );
  if (compact) {
    return (
      <div className="flex flex-col gap-0.5" role="status" data-testid="cv-cost" data-cost={plan.kind === 'free' ? 'free' : plan.source}>
        <p className="flex items-start gap-1.5 text-[13px] font-semibold leading-snug text-ink">
          <Icon className="mt-0.5 size-3.5 shrink-0 text-accent-text" aria-hidden />
          {videoCostText(plan, t, i18n.language)}
        </p>
        {cleanLine}
        {offline}
      </div>
    );
  }
  return (
    <Card className="flex items-start gap-3 border-accent/30 bg-accent-soft p-3.5" role="status" data-testid="cv-cost" data-cost={plan.kind === 'free' ? 'free' : plan.source}>
      <Icon className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden />
      <div className="min-w-0">
        <p className="text-[14px] font-semibold leading-snug text-ink">{videoCostText(plan, t, i18n.language)}</p>
        <p className="mt-0.5 text-[13px] leading-snug text-ink-2">{t(plan.kind === 'free' ? 'caseVideo.onceFree' : 'caseVideo.once')}</p>
        {cleanLine && <div className="mt-1.5">{cleanLine}</div>}
        {offline}
      </div>
    </Card>
  );
}
