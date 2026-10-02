import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Minus } from 'lucide-react';
import type { BillingCycle, PackDto, PlanDto } from '@casecapture/shared';
import { Badge, Button, Card, Segmented, SectionTitle, cx } from '@/ui/primitives';
import { useSession } from '@/features/auth/session';
import { useQuota } from '@/features/sync/useQuota';
import { useBilling } from '@/features/billing/store';
import { useCheckout } from '@/features/billing/checkoutStore';
import { anyYearly, bestSavingPercent, formatMoney, hasYearly, packLabel, pick, planAction, poolOf, priceOf, standingFromLicence, standingFromSubscription, yearlyPerMonth, yearlySavingPercent, type CurrentRef, type PlanAction } from '@/features/billing/logic';

const FORMAT_KEY = { pptx: 'plans.fmtPptx', pdf: 'plans.fmtPdf', html: 'plans.fmtHtml' } as const;

function FeatureRow({ on, children }: { on: boolean; children: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <li className={cx('flex items-start gap-2.5 text-[14px] leading-snug', on ? 'text-ink' : 'text-ink-3')}>
      <span className={cx('mt-px grid size-5 shrink-0 place-items-center rounded-full', on ? 'bg-ok-soft text-ok' : 'bg-surface-2 text-ink-3')}>
        {on ? <Check className="size-3.5" strokeWidth={3} aria-hidden /> : <Minus className="size-3.5" aria-hidden />}
      </span>
      <span>
        {children}
        {!on && <span className="sr-only"> — {t('plans.notIncluded')}</span>}
      </span>
    </li>
  );
}

function PlanCard({ plan, billing, action, hasCurrent, online, onChoose }: { plan: PlanDto; billing: BillingCycle; action: PlanAction; hasCurrent: boolean; online: boolean; onChoose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const popular = plan.badge === 'popular';
  const f = plan.features;
  const yearly = billing === 'yearly';
  const saving = yearlySavingPercent(plan);

  const label =
    action === 'current'
      ? t('plans.currentPlan')
      : action === 'upgrade'
        ? t('plans.upgrade')
        : action === 'switch'
          ? t(yearly ? 'subscription.switchYearly' : 'subscription.switchMonthly')
          : t('plans.choose');
  const hint =
    action === 'upgrade' ? t('plans.startsNow') : action === 'switch' ? t('plans.startsAfter') : action === 'choose' ? t(hasCurrent ? 'plans.startsAfter' : 'plans.startsApproved') : null;

  return (
    <Card
      as="article"
      aria-labelledby={`plan-${plan.code}`}
      className={cx('relative flex flex-col p-5 sm:p-6', popular && 'border-accent shadow-md ring-1 ring-accent', action === 'current' && !popular && 'border-line-strong')}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 id={`plan-${plan.code}`} className="text-[19px] font-bold tracking-[-0.01em] text-ink">
          {pick(plan.name, lang)}
        </h3>
        {popular && <Badge tone="accent" className="!py-1">{t('plans.popular')}</Badge>}
        {action === 'current' && !popular && <Badge tone="neutral" className="!py-1">{t('plans.yourPlan')}</Badge>}
      </div>
      <p className="mt-1 min-h-[2.75rem] text-[13.5px] leading-snug text-ink-3">{pick(plan.description, lang)}</p>

      <div className="mt-4">
        <div className="flex items-baseline gap-1.5">
          <span className="text-[34px] font-bold leading-none tracking-[-0.02em] text-ink tnum">{formatMoney(priceOf(plan, billing), lang)}</span>
          <span className="text-[14px] font-medium text-ink-3">{t(yearly ? 'plans.perYear' : 'plans.perMonth')}</span>
        </div>
        <p className="mt-1.5 min-h-[1.25rem] text-[13px] text-ink-3 tnum">
          {yearly ? (
            <>
              {t('plans.perMonthEquivalent', { price: formatMoney(yearlyPerMonth(plan), lang) })}
              {saving > 0 && <span className="ms-1.5 font-semibold text-ok">{t('plans.save', { percent: saving })}</span>}
            </>
          ) : null}
        </p>
      </div>

      <p className="mt-4 rounded-lg bg-accent-soft px-3 py-2 text-[14px] font-semibold text-accent-text">
        {plan.casesPerMonth === null ? t('plans.unlimited') : yearly ? t('plans.casesPerYear', { count: poolOf(plan) ?? 0 }) : t('plans.casesPerMonth', { count: plan.casesPerMonth })}
      </p>

      <ul className="mt-4 flex flex-1 flex-col gap-2.5">
        {(['pptx', 'pdf', 'html'] as const).map((fmt) => (
          <FeatureRow key={fmt} on={f.formats.includes(fmt)}>
            {t(FORMAT_KEY[fmt])}
          </FeatureRow>
        ))}
        <FeatureRow on={!f.watermark}>{t('plans.noWatermark')}</FeatureRow>
        <FeatureRow on={f.branding}>{t('plans.branding')}</FeatureRow>
        <FeatureRow on={f.driveBackup}>{t('plans.driveBackup')}</FeatureRow>
        <FeatureRow on={f.templates}>{t('plans.templates')}</FeatureRow>
        <FeatureRow on>{t('plans.devices', { count: f.maxDevices })}</FeatureRow>
        <FeatureRow on={f.prioritySupport}>{t('plans.prioritySupport')}</FeatureRow>
      </ul>

      <div className="mt-6">
        <Button
          variant={popular || action === 'upgrade' ? 'primary' : 'secondary'}
          size="lg"
          className="w-full"
          disabled={action === 'current' || !online}
          title={!online && action !== 'current' ? t('subscription.needInternet') : undefined}
          aria-label={`${label}: ${pick(plan.name, lang)}`}
          onClick={onChoose}
        >
          {label}
        </Button>
        {hint && action !== 'current' && <p className="mt-2 text-center text-[12.5px] leading-snug text-ink-3">{hint}</p>}
      </div>
    </Card>
  );
}

function PackCard({ pack, online }: { pack: PackDto; online: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  return (
    <Card className="flex items-center justify-between gap-3 p-4 sm:p-5">
      <div className="min-w-0">
        <div className="text-[18px] font-bold text-ink">{packLabel(pack, lang)}</div>
        <div className="text-[14px] font-semibold text-ink-2 tnum">{formatMoney(pack.price, lang)}</div>
      </div>
      <Button
        variant="secondary"
        disabled={!online}
        title={!online ? t('subscription.needInternet') : undefined}
        aria-label={`${t('plans.buy')}: ${packLabel(pack, lang)}`}
        onClick={() => useCheckout.getState().open({ kind: 'pack', packCode: pack.code })}
      >
        {t('plans.buy')}
      </Button>
    </Card>
  );
}

/**
 * "More plans": any plan the owner offers beyond the first one (which has its own Monthly card above), and the extra-case
 * packs. The monthly / yearly switch is shown only when one of these plans has a yearly price; the whole section is hidden
 * when there is nothing to show (the usual case: one plan and no packs).
 */
export function PlansSection({ id }: { id: string }) {
  const { t } = useTranslation();
  const online = useSession((s) => s.online);
  const plans = useBilling((s) => s.plans);
  const sub = useBilling((s) => s.subscription);
  const { claims, pending } = useQuota();
  const [billing, setBilling] = useState<BillingCycle>('monthly');

  const now = Date.now();
  const standing = sub ? standingFromSubscription(sub, pending, now) : claims ? standingFromLicence(claims, pending, now) : null;
  const current: CurrentRef | null = standing && standing.kind === 'plan' && standing.planCode && standing.billing ? { planCode: standing.planCode, billing: standing.billing } : null;
  const all = plans?.plans ?? [];
  const list = all.slice(1);
  const best = bestSavingPercent(list);
  const showYearly = anyYearly(list);
  const cycle: BillingCycle = showYearly ? billing : 'monthly';
  const showPacks = !!standing && standing.kind === 'plan' && standing.limit !== null && (plans?.packs.length ?? 0) > 0;

  if (!plans || (list.length === 0 && !showPacks)) return null;

  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="text-[22px] font-bold leading-tight tracking-[-0.015em] text-ink">
            {t('tracks.morePlans')}
          </h2>
          <p className="mt-1 max-w-[68ch] text-[14px] leading-relaxed text-ink-3">{t('tracks.moreSubtitle')}</p>
        </div>
        {showYearly && (
          <Segmented
            size="lg"
            value={billing}
            onChange={setBilling}
            options={[
              { value: 'monthly', label: t('subscription.monthly') },
              {
                value: 'yearly',
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    {t('subscription.yearly')}
                    {best > 0 && <span className="rounded-full bg-ok-soft px-1.5 py-0.5 text-[11px] font-bold text-ok">{t('plans.save', { percent: best })}</span>}
                  </span>
                ),
              },
            ]}
          />
        )}
      </div>

      {list.length > 0 && (
        <div className={cx('grid gap-4 md:grid-cols-2', list.length >= 3 && 'xl:grid-cols-3')}>
          {list.map((plan) => {
            // A plan with no yearly price is always offered monthly, even while the switch says yearly.
            const planCycle: BillingCycle = cycle === 'yearly' && hasYearly(plan) ? 'yearly' : 'monthly';
            return (
              <PlanCard
                key={plan.code}
                plan={plan}
                billing={planCycle}
                action={planAction(plan, planCycle, current, all)}
                hasCurrent={!!current}
                online={online}
                onChoose={() => useCheckout.getState().open({ kind: 'plan', planCode: plan.code, billing: planCycle })}
              />
            );
          })}
        </div>
      )}

      {showPacks && (
        <div className={list.length > 0 ? 'mt-10' : ''}>
          <SectionTitle title={t('plans.packsTitle')} subtitle={t('plans.packsSubtitle')} />
          <div className="grid gap-3 sm:grid-cols-2">
            {plans.packs.map((p) => (
              <PackCard key={p.code} pack={p} online={online} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
