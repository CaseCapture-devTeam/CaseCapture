import { isSample } from '@/features/sample/flag';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDebouncedLiveQuery } from '@/lib/liveQuery';
import { CalendarClock, Check, Lightbulb, RefreshCw, Wallet, WifiOff } from 'lucide-react';
import { readPlansLook } from '@/app/diagnoseProto';
import { SectionFold } from '@/ui/fold';

/** PROTOTYPE (Plans look b): the slim card of the page's folds ("How credits work", "History"). */
export const SLIM_FOLD = 'mt-4 !py-1.5 sm:!py-2';
import { pt } from '@/lib/protoText';
import { DEFAULT_CREDITS_SETTINGS, creditsBreakdown, type BillingCycle, type PlanDto, type QuotaPeriod } from '@casecapture/shared';
import { Badge, Button, Card, Segmented, cx } from '@/ui/primitives';
import { db } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useQuota } from '@/features/sync/useQuota';
import { useBilling } from '@/features/billing/store';
import { useCheckout, openRenewCheckout, openTopupCheckout } from '@/features/billing/checkoutStore';
import { useCreditPrice } from '@/features/billing/useCreditPrice';
import { useCreditsBalance } from '@/features/billing/useCreditsBalance';
import {
  anyYearly,
  casesLeft,
  formatDate,
  formatMoney,
  formatMoneyApprox,
  hasYearly,
  pick,
  planAction,
  poolOf,
  priceOf,
  standingFromLicence,
  standingFromSubscription,
  startsWhenUsedUp,
  yearlySavingPercent,
  type CurrentRef,
  type Standing,
} from '@/features/billing/logic';
import { casesInLast30Days, planPricePerCase, recommendAmong, type Recommendation } from './recommend';
import { PlanFeatures } from './PlanFeatures';

/** A plan with this many cases a month or fewer is for a few cases every week; a bigger one (or one without a limit) is for a busy clinic. */
const FEW_CASES_PER_MONTH = 12;
/** The "Best for" words of a plan's column, from its cases per month (so a price change in the console keeps it sensible). */
export const bestForPlanKey = (casesPerMonth: number | null): 'tracks.compare.monthlyFewBest' | 'tracks.compare.monthlyBest' =>
  casesPerMonth !== null && casesPerMonth <= FEW_CASES_PER_MONTH ? 'tracks.compare.monthlyFewBest' : 'tracks.compare.monthlyBest';

/* ------------------------------ "Best for you" ------------------------------ */

/** The one sentence under the heading: which track costs less for the dentist's own last 30 days (computed on this device). */
function bestText(t: (k: string, o?: Record<string, unknown>) => string, rec: Recommendation, planName: string, lang: string): string {
  let text: string;
  if (rec.kind === 'neutral') {
    text = t('tracks.best.neutral');
  } else {
    const cases = t('tracks.cases', { count: rec.casesLast30 });
    if (rec.kind === 'plan') {
      text =
        rec.extraCases > 0
          ? t('tracks.best.planPlusCredits', { cases, name: planName, extra: t('tracks.cases', { count: rec.extraCases }), saving: formatMoney(rec.saving, lang) })
          : t('tracks.best.planSaves', { cases, name: planName, saving: formatMoney(rec.saving, lang) });
    } else if (rec.saving === 0) {
      text = t('tracks.best.creditsSame', { cases, credits: formatMoney(rec.creditsCost, lang) });
    } else {
      text = t('tracks.best.creditsCheaper', { cases, credits: formatMoney(rec.creditsCost, lang), plan: formatMoney(rec.planCost, lang) });
    }
  }
  return text;
}

function BestForYou({ rec, planName, lang }: { rec: Recommendation; planName: string; lang: string }) {
  const { t } = useTranslation();
  const text = bestText(t, rec, planName, lang);
  return (
    <div role="status" className="flex items-start gap-3 rounded-xl border border-line bg-accent-soft px-4 py-3.5">
      <Lightbulb className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden />
      <p className="text-[14.5px] leading-snug text-ink">
        <span className="font-bold text-accent-text">{t('tracks.best.title')}</span>
        <span className="text-ink-3"> · </span>
        {text}
      </p>
    </div>
  );
}

/* ------------------------------ one track card ------------------------------ */

function Bullet({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2.5 text-[14.5px] leading-snug text-ink">
      <span className="mt-px grid size-5 shrink-0 place-items-center rounded-full bg-ok-soft text-ok">
        <Check className="size-3.5" strokeWidth={3} aria-hidden />
      </span>
      <span>{children}</span>
    </li>
  );
}

function Ribbon({ children }: { children: React.ReactNode }) {
  return (
    <span className="absolute -top-3 start-5 rounded-full bg-accent px-3 py-1 text-[12px] font-bold text-on-accent shadow-sm">{children}</span>
  );
}

/**
 * Inside the Credits card: what is in the wallet right now, so "what I recharge stays with me until I use it" is visible.
 * Text is --text (ink) for the number and --text-2 for the line: both are AA on the amber-soft box in light and dark.
 */
function WalletBalance() {
  const { t } = useTranslation();
  const { credits } = useCreditsBalance();
  const labelId = useId();
  return (
    <div role="group" aria-labelledby={labelId} data-testid="wallet-balance" className="rounded-xl border border-line bg-reward-soft px-4 py-3.5">
      <p id={labelId} className="text-[13px] font-semibold text-ink-2">
        {t('tracks.credits.walletNow')}
      </p>
      <p className="mt-0.5 text-[24px] font-bold leading-tight tracking-[-0.01em] text-ink tnum" dir="auto" data-testid="wallet-balance-value">
        {t('wallet.credits', { count: credits })}
      </p>
      <p className="mt-1 text-[13.5px] leading-snug text-ink-2">{credits > 0 ? t('tracks.credits.walletStays') : t('tracks.credits.walletEmpty')}</p>
    </div>
  );
}

/**
 * Inside a plan card, the twin of the wallet box: what the plan gives every month and what it saves next to credits.
 * A dentist already on the plan sees what is left this month instead. With a yearly price, the yearly saving is spelled out.
 */
function PlanBox({
  cases,
  left,
  saving,
  yearlySaving,
  yearly,
  period,
  lang,
  renewNote,
}: {
  cases: number | null;
  left: number | null;
  saving: number;
  yearlySaving: number;
  yearly: boolean;
  /** What `cases` covers: 'year' = the whole year as one pool ("For the whole year you get", "Left this year"). */
  period: QuotaPeriod;
  lang: string;
  renewNote?: string | null;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  const onPlan = left !== null && cases !== null;
  const line = yearly && yearlySaving > 0
    ? t('tracks.monthly.boxYearly', { saving: formatMoney(yearlySaving, lang) })
    : saving > 0
      ? t(period === 'year' ? 'tracks.monthly.boxSaveYear' : 'tracks.monthly.boxSave', { saving: formatMoney(saving, lang) })
      : t('tracks.monthly.boxFixed');
  return (
    <div role="group" aria-labelledby={labelId} data-testid="plan-box" className="rounded-xl border border-line bg-accent-soft px-4 py-3.5 min-h-[9.5rem]">
      <p id={labelId} className="text-[13px] font-semibold text-ink-2">
        {onPlan ? t(period === 'year' ? 'tracks.monthly.boxLeftYear' : 'tracks.monthly.boxLeft') : t(period === 'year' ? 'tracks.monthly.boxLabelYear' : 'tracks.monthly.boxLabel')}
      </p>
      <p className="mt-0.5 text-[24px] font-bold leading-tight tracking-[-0.01em] text-ink tnum" dir="auto" data-testid="plan-box-value">
        {cases === null ? t('tracks.hero.unlimited') : onPlan ? t('tracks.hero.planLeft', { left, total: cases }) : t('tracks.cases', { count: cases })}
      </p>
      <p className="mt-1 text-[13.5px] leading-snug text-ink-2">{line}</p>
      {!yearly && yearlySaving > 0 && <p className="mt-1.5 text-[13.5px] font-semibold leading-snug text-accent-text">{t('tracks.monthly.yearlyNudge', { saving: formatMoney(yearlySaving, lang) })}</p>}
      {renewNote && (
        <p className="mt-1.5 border-t border-line pt-2 text-[13.5px] leading-snug text-ink-2" data-testid="renew-note">
          {renewNote}
        </p>
      )}
    </div>
  );
}

/** PROTOTYPE (Plans look b): the plan's box in two short lines: what you get (or what is left), then what it saves. */
function SlimPlanBox({ cases, left, saving, yearlySaving, yearly, period, lang, quiet = false }: { cases: number | null; left: number | null; saving: number; yearlySaving: number; yearly: boolean; period: QuotaPeriod; lang: string; quiet?: boolean }) {
  const { t } = useTranslation();
  const onPlan = left !== null && cases !== null;
  const value = cases === null ? t('tracks.hero.unlimited') : onPlan ? t('tracks.hero.planLeft', { left, total: cases }) : t(period === 'year' ? 'tracks.monthly.casesYear' : 'tracks.monthly.cases', { count: cases });
  // `quiet`: the card already says what it saves for THIS dentist (the recommendation line), so the box does not say it again
  const line = quiet
    ? null
    : yearly && yearlySaving > 0
      ? t('tracks.monthly.boxYearly', { saving: formatMoney(yearlySaving, lang) })
      : saving > 0
        ? t(period === 'year' ? 'tracks.monthly.boxSaveYear' : 'tracks.monthly.boxSave', { saving: formatMoney(saving, lang) })
        : null;
  return (
    <div data-testid="plan-box" className="rounded-xl bg-accent-soft px-3.5 py-2.5">
      <p className="text-[16px] font-bold leading-tight text-ink tnum" dir="auto" data-testid="plan-box-value">
        {value}
      </p>
      {line && <p className="mt-0.5 text-[13px] leading-snug text-ink-2">{line}</p>}
      {!yearly && yearlySaving > 0 && <p className="mt-0.5 text-[13px] font-semibold leading-snug text-accent-text">{t('tracks.monthly.yearlyNudge', { saving: formatMoney(yearlySaving, lang) })}</p>}
    </div>
  );
}

/** PROTOTYPE (Plans look b): the wallet's box in one line: what is in it now, and that it never expires. */
function SlimWalletBox() {
  const { t } = useTranslation();
  const { credits } = useCreditsBalance();
  return (
    <div data-testid="wallet-balance" className="rounded-xl bg-reward-soft px-3.5 py-2.5">
      <p className="text-[13px] font-semibold text-ink-2">{t('tracks.credits.walletNow')}</p>
      <p className="text-[16px] font-bold leading-tight text-ink tnum" dir="auto" data-testid="wallet-balance-value">
        {t('wallet.credits', { count: credits })}
        <span className="ms-1.5 text-[13px] font-medium text-ink-2">· {pt('never expire', 'لا ينتهي')}</span>
      </p>
    </div>
  );
}

/** PROTOTYPE (Plans look b): the rules every way of paying shares, said ONCE under the cards instead of in every card. */
function HowCreditsWork({ creditsOn }: { creditsOn: boolean }) {
  const { t } = useTranslation();
  // once each: what a credit pays for (with the free first ones), how plans renew, and what a plan's unused credits do (the wallet's "never expire" is on its card)
  const rows = [...(creditsOn ? [t('tracks.credits.b2')] : []), t('tracks.monthly.noAuto'), t('tracks.monthly.noCarry')];
  return (
    // the same fold as "History" below (one look for both)
    <SectionFold level={3} title={creditsOn ? pt('How credits work', 'كيف يعمل الرصيد') : pt('How plans work', 'كيف تعمل الباقات')} className={SLIM_FOLD} data={{ root: { 'data-testid': 'how-credits-work' } }}>
      <ul className="flex flex-col gap-2.5 pb-1">
        {rows.map((r) => (
          <Bullet key={r}>{r}</Bullet>
        ))}
      </ul>
    </SectionFold>
  );
}

interface TrackCardProps {
  /** `credits` for the wallet, else the plan's code. */
  id: string;
  /** Position on a phone: the popular plan comes first, right after the switch. */
  first?: boolean;
  icon: React.ReactNode;
  name: string;
  badges?: React.ReactNode;
  price: string;
  note?: string;
  bullets: React.ReactNode[];
  recommended: boolean;
  popular?: boolean;
  /** Extra block above the bullets (the wallet box or the plan box). */
  extra?: React.ReactNode;
  /** After the bullets (the "What's included" fold of a plan). */
  footer?: React.ReactNode;
  cta: string;
  ctaLabel?: string;
  ctaVariant: 'primary' | 'secondary';
  hint?: string | null;
  disabled: boolean;
  disabledHint?: string;
  onCta: () => void;
  /** PROTOTYPE (Plans look b): the compact card. */
  slim?: boolean;
  /** PROTOTYPE (Plans look b): why this card is recommended for this dentist, one line under the price. */
  why?: string | null;
  /** PROTOTYPE (Plans look b): place in the grid (0 = your plan, 1 = recommended, 2 = the rest). */
  order?: number;
}

function TrackCard(p: TrackCardProps) {
  const { t } = useTranslation();
  return (
    <Card
      as="article"
      aria-labelledby={`track-${p.id}-name`}
      data-track={p.id}
      data-recommended={p.recommended ? 'true' : undefined}
      data-popular={p.popular ? 'true' : undefined}
      className={cx('relative flex h-full flex-col', p.slim ? 'p-4 pt-5 sm:p-5 sm:pt-6' : 'p-5 pt-6 sm:p-6 sm:pt-7', p.first && !p.slim && 'order-first @2xl:order-none', p.order === 0 ? 'order-1' : p.order === 1 ? 'order-2' : p.order === 2 ? 'order-3' : null, p.recommended && 'border-accent ring-1 ring-accent', p.popular && !p.recommended && 'border-accent/60 shadow-md')}
    >
      {p.recommended && <Ribbon>{t('tracks.recommended')}</Ribbon>}
      <div className="flex items-start justify-between gap-3">
        <div className={cx('flex min-w-0 items-center gap-3', p.slim && '[&>span:first-child]:size-9 [&>span:first-child]:rounded-lg')}>
          {p.icon}
          <h3 id={`track-${p.id}-name`} className="min-w-0 break-words text-[20px] font-bold tracking-[-0.01em] text-ink">
            {p.name}
          </h3>
        </div>
        {p.badges && <div className="flex shrink-0 flex-col items-end gap-1.5">{p.badges}</div>}
      </div>
      <div className={p.slim ? 'mt-2.5' : 'mt-4'}>
        <div className={cx('font-bold leading-tight tracking-[-0.02em] text-ink tnum', p.slim ? 'text-[24px]' : 'text-[30px]')} dir="auto">
          {p.price}
        </div>
        <p className={cx('mt-1 text-[14px] font-semibold text-ink-2', !p.slim && 'min-h-[1.3rem]')} data-testid="per-case">
          {p.note}
        </p>
        {p.slim && p.why && (
          <p className="mt-1.5 flex items-start gap-1.5 text-[13px] leading-snug text-accent-text" data-testid="track-why">
            <Lightbulb className="mt-px size-4 shrink-0" aria-hidden />
            <span>{p.why}</span>
          </p>
        )}
      </div>
      {p.extra && <div className={p.slim ? 'mt-3' : 'mt-4'}>{p.extra}</div>}
      {p.bullets.length > 0 && (
        <ul className={cx('flex flex-1 flex-col', p.slim ? 'mt-3 gap-2' : 'mt-5 gap-3')}>
          {p.bullets.map((b, i) => (
            <Bullet key={i}>{b}</Bullet>
          ))}
        </ul>
      )}
      {p.slim && p.bullets.length === 0 && <div className="flex-1" />}
      {p.footer}
      <Button variant={p.ctaVariant} size={p.slim ? 'md' : 'lg'} className={cx('w-full', p.slim ? 'mt-4' : 'mt-6')} disabled={p.disabled} title={p.disabled ? p.disabledHint : undefined} aria-label={p.ctaLabel} onClick={p.onCta}>
        {p.cta}
      </Button>
      {p.hint && <p className={cx('mt-2 text-center leading-snug text-ink-3', p.slim ? 'text-[12px]' : 'text-[12.5px]')}>{p.hint}</p>}
    </Card>
  );
}

/* ------------------------------ the shared Monthly / Yearly switch ------------------------------ */

/**
 * What yearly saves, in the words a dentist uses. When every plan with a yearly price is exactly "N months free" (12 months for the price of 12 - N),
 * say that ("2 months free"); otherwise the biggest saving in percent. null when nothing is saved.
 */
export function yearlyBenefit(plans: readonly PlanDto[]): { kind: 'months'; count: number } | { kind: 'percent'; pct: number } | null {
  const yearly = plans.filter((p) => hasYearly(p) && p.priceMonthly > 0);
  if (yearly.length === 0) return null;
  const free = yearly.map((p) => {
    const months = 12 - p.priceYearly! / p.priceMonthly;
    return Number.isInteger(months) && months >= 1 ? months : 0;
  });
  if (free.every((m) => m > 0 && m === free[0])) return { kind: 'months', count: free[0]! };
  const pct = Math.max(...yearly.map((p) => yearlySavingPercent(p)));
  return pct > 0 ? { kind: 'percent', pct } : null;
}

function PeriodSwitch({ value, onChange, plans, inline = false }: { value: BillingCycle; onChange: (v: BillingCycle) => void; plans: readonly PlanDto[]; inline?: boolean }) {
  const { t } = useTranslation();
  const benefit = yearlyBenefit(plans);
  return (
    <div className={inline ? 'flex' : 'mt-6 flex'} data-testid="period-switch">
      <Segmented
        size={inline ? 'md' : 'lg'}
        value={value}
        onChange={onChange}
        options={[
          { value: 'monthly', label: t('tracks.monthly.billingMonthly') },
          {
            value: 'yearly',
            label: (
              <span className="inline-flex flex-wrap items-center justify-center gap-1.5">
                {t('tracks.monthly.billingYearly')}
                {benefit && (
                  <span className="rounded-full bg-ok-soft px-1.5 py-0.5 text-[11.5px] font-bold text-ok">
                    {benefit.kind === 'months' ? t('tracks.switch.monthsFree', { count: benefit.count }) : t('plans.save', { percent: benefit.pct })}
                  </span>
                )}
              </span>
            ),
          },
        ]}
      />
    </div>
  );
}

/* ------------------------------ cost per case ------------------------------ */

/** "EGP 15 a case" when the price divides evenly (to the nearest 10 piasters), else "About EGP 6.7 per case". */
function perCaseText(t: (key: string, o?: Record<string, unknown>) => string, perCase: number, lang: string): string {
  const exact = perCase % 10 === 0;
  return t(exact ? 'tracks.plan.perCase' : 'tracks.monthly.perCase', { price: formatMoneyApprox(perCase, lang) });
}

/* ------------------------------ one plan card ------------------------------ */

interface PlanCardArgs {
  plan: PlanDto;
  list: PlanDto[];
  /** The period on the shared switch. */
  billing: BillingCycle;
  current: CurrentRef | null;
  standing: Standing | null;
  creditsOn: boolean;
  /** Credits price per case (piasters). */
  price: number;
  online: boolean;
  recommended: boolean;
  primary: boolean;
  lang: string;
  slim?: boolean;
  why?: string | null;
  order?: number | undefined;
}

function PlanTrack({ plan, list, billing, current, standing, creditsOn, price, online, recommended, primary, lang, slim = false, why = null, order }: PlanCardArgs) {
  const { t } = useTranslation();
  // A plan with no yearly price is always offered monthly, even while the switch says yearly.
  const cycle: BillingCycle = billing === 'yearly' && hasYearly(plan) ? 'yearly' : 'monthly';
  const yearly = cycle === 'yearly';
  const name = pick(plan.name, lang);
  const action = planAction(plan, cycle, current, list);
  const popular = plan.badge === 'popular';
  // What paying once a year saves next to twelve monthly payments (0 when there is no yearly price or it is not cheaper).
  const yearlySaving = hasYearly(plan) ? Math.max(0, plan.priceMonthly * 12 - priceOf(plan, 'yearly')) : 0;
  const pool = yearly ? poolOf(plan) : null;
  // A yearly payment gives the year's cases as ONE pool (cases x 12 + the bonus): the count and the price per case come from it.
  const perCase = planPricePerCase({ price: priceOf(plan, cycle), cases: yearly ? pool : plan.casesPerMonth });

  const label =
    action === 'current'
      ? t('tracks.monthly.renew', { name })
      : action === 'switch'
        ? t(yearly ? 'subscription.switchYearly' : 'subscription.switchMonthly')
        : action === 'upgrade'
          ? t('tracks.plan.upgrade', { name })
          : t('tracks.monthly.get', { name });
  const hint = action === 'upgrade' ? t('plans.startsNow') : action === 'switch' ? t('plans.startsAfter') : action === 'choose' ? t(current ? 'plans.startsAfter' : 'plans.startsApproved') : null;

  // What the plan you are on covers: a month's cases, or (a yearly pool) the whole year's. Old yearly plans without a pool reset monthly.
  const onThis = action === 'current' && standing?.kind === 'plan';
  const pooled = onThis && standing!.period === 'year' && standing!.limit !== null;
  // Renewing the plan you are on: say plainly when the new month (or year) starts. Only the plan's own cases count (not extra packs or credits).
  const planLeft = onThis && (standing!.billing === 'monthly' || pooled) && standing!.limit !== null ? Math.max(0, standing!.limit - standing!.used) : null;
  // Only a plan whose cases can start a waiting renewal early may say so; one with a long tail of extra days just says when the new month starts.
  const renewNote =
    onThis && plan.casesPerMonth !== null && planLeft !== null
      ? !startsWhenUsedUp(standing!)
        ? t('tracks.monthly.renewAtEnd')
        : planLeft === 0
          ? t(pooled ? 'tracks.monthly.renewNowYear' : 'tracks.monthly.renewNow')
          : t(pooled ? 'tracks.monthly.renewLaterYear' : 'tracks.monthly.renewLater', { count: planLeft })
      : null;
  // The number the box shows: on your own plan, what it covers now; otherwise what the chosen cycle would give.
  const onOwnPlan = onThis && plan.casesPerMonth !== null;
  const boxPeriod: QuotaPeriod = onOwnPlan ? (pooled ? 'year' : 'month') : yearly ? 'year' : 'month';
  const boxCases = onOwnPlan && standing!.limit !== null ? standing!.limit : yearly ? poolOf(plan) : plan.casesPerMonth;
  const boxSaving = creditsOn && boxCases !== null ? boxCases * price - priceOf(plan, boxPeriod === 'year' ? 'yearly' : 'monthly') : 0;
  const boxLeft = onThis && boxCases !== null ? Math.min(casesLeft(standing!) ?? 0, boxCases) : null;

  return (
    <TrackCard
      id={plan.code}
      first={popular}
      icon={
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
          <CalendarClock className="size-5" aria-hidden />
        </span>
      }
      name={name}
      badges={
        slim ? (
          action === 'current' || action === 'switch' ? (
            <Badge tone="neutral">{t('tracks.currentPlan')}</Badge>
          ) : popular ? (
            <Badge tone="accent" className="!py-1">{t('plans.popular')}</Badge>
          ) : undefined
        ) : action === 'current' || action === 'switch' || popular ? (
          <>
            {popular && <Badge tone="accent" className="!py-1">{t('plans.popular')}</Badge>}
            {(action === 'current' || action === 'switch') && <Badge tone="neutral">{t('tracks.currentPlan')}</Badge>}
          </>
        ) : undefined
      }
      price={yearly ? `${formatMoney(priceOf(plan, 'yearly'), lang)} ${t('plans.perYear')}` : t('tracks.monthly.price', { price: formatMoney(plan.priceMonthly, lang) })}
      note={perCase !== null ? perCaseText(t, perCase, lang) : undefined}
      slim={slim}
      why={why}
      order={order}
      bullets={slim ? [] : [
        plan.casesPerMonth === null ? t(yearly ? 'tracks.monthly.unlimitedYear' : 'tracks.monthly.unlimited') : yearly ? t('tracks.monthly.casesYear', { count: pool ?? 0 }) : t('tracks.monthly.cases', { count: plan.casesPerMonth }),
        t('tracks.monthly.noAuto'),
        t('tracks.monthly.pagesRule'),
        plan.casesPerMonth === null ? null : t(yearly ? 'tracks.monthly.noCarryYear' : 'tracks.monthly.noCarry'),
      ].filter((b): b is string => b !== null)}
      recommended={recommended}
      popular={popular}
      extra={
        slim ? (
          <SlimPlanBox cases={boxCases} left={boxLeft} saving={boxSaving} yearlySaving={yearlySaving} yearly={yearly} period={boxPeriod} lang={lang} quiet={!!why} />
        ) : (
        <PlanBox
          cases={boxCases}
          left={boxLeft}
          saving={boxSaving}
          yearlySaving={yearlySaving}
          yearly={yearly}
          period={boxPeriod}
          lang={lang}
          renewNote={renewNote}
        />
        )
      }
      footer={<PlanFeatures plan={plan} />}
      cta={label}
      ctaLabel={`${label}: ${name}`}
      ctaVariant={primary ? 'primary' : 'secondary'}
      hint={slim && renewNote ? renewNote : hint}
      disabled={!online}
      disabledHint={!online ? t('subscription.needInternet') : undefined}
      // Renewing the plan you are on opens the "how long?" pop-up right here (never a page change); other choices go straight to their summary.
      onCta={() => (action === 'current' ? openRenewCheckout() : useCheckout.getState().open({ kind: 'plan', planCode: plan.code, billing: cycle }))}
    />
  );
}

/* ------------------------------ the wallet card ------------------------------ */

function WalletTrack({ price, minTopup, tiers, lang, online, recommended, primary, slim = false, why = null, order }: { price: number; minTopup: number; tiers: { pay: number; bonus: number }[]; lang: string; online: boolean; recommended: boolean; primary: boolean; slim?: boolean; why?: string | null; order?: number | undefined }) {
  const { t } = useTranslation();
  // The best bonus offer: the highest recharge that earns one, shown as whole free cases ("Recharge EGP 500 and get 2 free cases").
  const top = [...tiers].sort((a, b) => b.pay - a.pay).find((tier) => creditsBreakdown(tier.pay, tier.bonus, price).free > 0);
  const free = top ? creditsBreakdown(top.pay, top.bonus, price).free : 0;
  return (
    <TrackCard
      id="credits"
      icon={
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-reward-soft text-reward-text">
          <Wallet className="size-5" aria-hidden />
        </span>
      }
      name={t('tracks.credits.name')}
      price={t('tracks.credits.price', { price: formatMoney(price, lang) })}
      note={t('tracks.credits.note')}
      slim={slim}
      why={why}
      order={order}
      extra={slim ? <SlimWalletBox /> : <WalletBalance />}
      bullets={slim ? [t('tracks.credits.b4', { min: formatMoney(minTopup, lang) }), top && free > 0 ? t('tracks.credits.bonus', { pay: formatMoney(top.pay, lang), count: free }) : null].filter((b): b is string => b !== null) : [
        t('tracks.credits.b1'),
        t('tracks.credits.b2'),
        t('tracks.credits.b3'),
        t('tracks.credits.b4', { min: formatMoney(minTopup, lang) }),
        top && free > 0 ? t('tracks.credits.bonus', { pay: formatMoney(top.pay, lang), count: free }) : null,
      ].filter((b): b is string => b !== null)}
      recommended={recommended}
      cta={t('wallet.topUp')}
      ctaVariant={primary ? 'primary' : 'secondary'}
      disabled={!online}
      disabledHint={!online ? t('subscription.needInternet') : undefined}
      onCta={() => openTopupCheckout()}
    />
  );
}

/* ------------------------------ comparison table ------------------------------ */

function CompareTable({ plans, price, lang, billing }: { plans: PlanDto[]; price: number; lang: string; billing: BillingCycle }) {
  const { t } = useTranslation();
  const creditsName = t('tracks.credits.name');
  // One column per track: the wallet, then every plan (a plan without a yearly price stays monthly while the switch says yearly).
  const cols = plans.map((plan) => {
    const yearly = billing === 'yearly' && hasYearly(plan);
    const cases = yearly ? poolOf(plan) : plan.casesPerMonth;
    const perCase = planPricePerCase({ price: priceOf(plan, yearly ? 'yearly' : 'monthly'), cases });
    return {
      key: plan.code,
      name: pick(plan.name, lang),
      perCase: perCase === null ? '—' : perCaseText(t, perCase, lang),
      cases: cases === null ? t('tracks.compare.monthlyUnlimited') : t('tracks.cases', { count: cases }),
      expiry: t(yearly ? 'tracks.compare.yearlyExpiry' : 'tracks.compare.monthlyExpiry'),
      best: t(bestForPlanKey(plan.casesPerMonth)),
    };
  });
  const all = [
    { key: 'credits', name: creditsName, perCase: formatMoneyApprox(price, lang), cases: t('tracks.compare.creditsCases'), expiry: t('tracks.compare.creditsExpiry'), best: t('tracks.compare.creditsBest') },
    ...cols,
  ];
  const rows: { key: 'perCase' | 'cases' | 'expiry' | 'best'; label: string }[] = [
    { key: 'perCase', label: t('tracks.compare.pricePerCase') },
    { key: 'cases', label: t('tracks.compare.casesIncluded') },
    { key: 'expiry', label: t('tracks.compare.expiry') },
    { key: 'best', label: t('tracks.compare.bestFor') },
  ];
  return (
    <Card className="p-5 sm:p-6">
      <h3 className="text-[16px] font-bold text-ink">{t('tracks.compare.title')}</h3>
      {/* Wide tables scroll inside this box on a phone; the page itself never scrolls sideways. */}
      <div className="mt-2 overflow-x-auto" role="region" aria-label={t('tracks.compare.scrollLabel')} tabIndex={0} data-testid="compare-scroll">
        <table className="w-full min-w-[34rem] text-start">
          <caption className="sr-only">{t('tracks.compare.title')}</caption>
          <thead>
            <tr className="text-[13px] font-semibold text-ink-3">
              <th scope="col" className="py-2 pe-4 text-start font-semibold">
                <span className="sr-only">{t('tracks.compare.title')}</span>
              </th>
              {all.map((c) => (
                <th key={c.key} scope="col" className="py-2 pe-4 text-start font-semibold last:pe-0">
                  {c.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-line">
                <th scope="row" className="py-3 pe-4 text-start align-top text-[13px] font-semibold text-ink-3">
                  {r.label}
                </th>
                {all.map((c) => (
                  <td key={c.key} className="py-3 pe-4 align-top text-[14.5px] text-ink last:pe-0">
                    {c[r.key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ------------------------------ the section ------------------------------ */

/**
 * "Choose what suits you": the Best-for-you line, one Monthly / Yearly switch, then the Credits wallet and EVERY plan the owner offers as equal
 * cards (three across on a wide screen, two or one on narrower ones; the popular plan comes first on a phone), and a short comparison table.
 */
export function TrackCards({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const online = useSession((s) => s.online);
  const plans = useBilling((s) => s.plans);
  const plansState = useBilling((s) => s.plansState);
  const stale = useBilling((s) => s.plansStale);
  const sub = useBilling((s) => s.subscription);
  const wallet = useBilling((s) => s.wallet);
  const { claims, pending } = useQuota();
  const price = useCreditPrice();
  // The period every plan card shows: the one the dentist picked, else the one they are on now (a yearly dentist sees their year, so "Renew" is right there).
  const [pickedCycle, setPickedCycle] = useState<BillingCycle | null>(null);

  // Cases made in the last 30 days: counted from this device only, never sent anywhere.
  const casesLast30 = useDebouncedLiveQuery(['cases'], async () => casesInLast30Days((await db.cases.toArray()).filter((c) => !isSample(c)), Date.now()), 0);

  const list = plans?.plans ?? [];
  const creditsOn = wallet?.enabled ?? claims?.wallet?.enabled ?? true;
  const now = Date.now();
  const standing = sub ? standingFromSubscription(sub, pending, now) : claims ? standingFromLicence(claims, pending, now) : null;
  const current: CurrentRef | null = standing && standing.kind === 'plan' && standing.planCode && standing.billing ? { planCode: standing.planCode, billing: standing.billing } : null;

  const billing: BillingCycle = pickedCycle ?? (current?.billing === 'yearly' ? 'yearly' : 'monthly');
  const planEnded = standing?.kind === 'plan' && !!standing.periodEnd && now > new Date(standing.periodEnd).getTime();
  const showSwitch = anyYearly(list);
  // With no yearly price anywhere the cards are monthly whatever was picked before.
  const cycle: BillingCycle = showSwitch ? billing : 'monthly';

  const { rec, planCode: recPlanCode } = recommendAmong({
    casesLast30: casesLast30 ?? 0,
    pricePerCase: price,
    plans: creditsOn ? list.map((p) => ({ code: p.code, price: p.priceMonthly, cases: p.casesPerMonth })) : [],
  });
  const recommendedId: string | null = rec.recommended === 'credits' ? 'credits' : rec.recommended === 'plan' ? recPlanCode : null;
  const recPlan = list.find((p) => p.code === recPlanCode) ?? null;
  const popularCode = list.find((p) => p.badge === 'popular')?.code ?? null;
  // One filled button at a time: the track recommended for this dentist, else the popular plan, else the wallet.
  const primaryId = recommendedId ?? popularCode ?? 'credits';

  const slot = plansState.status === 'error' && !plans ? 'error' : !plans ? 'loading' : list.length > 0 ? 'plans' : 'none';
  // PROTOTYPE (Plans look b): shorter page; the recommendation is one line inside its card; your plan first, then the recommended one
  const slim = readPlansLook() === 'b';
  const why = creditsOn && list.length > 0 ? bestText(t, rec, pick((recPlan ?? list[0]!).name, lang), lang) : null;
  const rank = (cardId: string) => (current && cardId === current.planCode ? 0 : cardId === recommendedId ? 1 : 2);
  const cards = (creditsOn ? 1 : 0) + (slot === 'plans' ? list.length : slot === 'none' ? 0 : 1);

  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6">
      {slim ? (
        <div className="mb-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <h2 id={`${id}-title`} className="text-[22px] font-bold leading-tight tracking-[-0.015em] text-ink">
            {t('tracks.title')}
          </h2>
          {slot === 'plans' && showSwitch && <PeriodSwitch value={cycle} onChange={setPickedCycle} plans={list} inline />}
        </div>
      ) : (
      <div className="mb-4">
        <h2 id={`${id}-title`} className="text-[22px] font-bold leading-tight tracking-[-0.015em] text-ink">
          {t('tracks.title')}
        </h2>
        <p className="mt-1 text-[14px] text-ink-3">{t('tracks.subtitle')}</p>
      </div>
      )}

      {planEnded && standing?.kind === 'plan' && (
        <p className="mb-4 rounded-xl border border-warn bg-warn-soft px-4 py-3 text-[14px] font-medium text-warn" role="status">
          {t('subscription.planEnded', { name: pick(standing.planName, lang), date: formatDate(standing.periodEnd!, lang) })}
        </p>
      )}

      {!slim && creditsOn && list.length > 0 && <BestForYou rec={rec} planName={pick((recPlan ?? list[0]!).name, lang)} lang={lang} />}

      {stale && plans && (
        <p className="mt-4 flex items-center gap-2 text-[13px] font-medium text-ink-3" role="status">
          <WifiOff className="size-4 shrink-0" aria-hidden />
          {t('plans.savedPrices')}
        </p>
      )}
      {!online && (
        <p className="mt-4 flex items-center gap-2 text-[13px] font-medium text-warn" role="status">
          <WifiOff className="size-4 shrink-0" aria-hidden />
          {t('subscription.needInternet')}
        </p>
      )}

      {!slim && slot === 'plans' && showSwitch && <PeriodSwitch value={cycle} onChange={setPickedCycle} plans={list} />}

      <div className="@container">
        <div className={cx('grid items-stretch', slim ? 'mt-4 gap-4' : 'mt-6 gap-5', cards >= 2 && '@2xl:grid-cols-2', cards >= 3 && '@4xl:grid-cols-3')} data-testid="track-grid" data-cards={cards}>
          {creditsOn && (
            <WalletTrack
              price={price}
              minTopup={wallet?.minTopup ?? DEFAULT_CREDITS_SETTINGS.minTopup}
              tiers={wallet?.tiers ?? DEFAULT_CREDITS_SETTINGS.tiers}
              lang={lang}
              online={online}
              recommended={recommendedId === 'credits'}
              primary={primaryId === 'credits'}
              slim={slim}
              why={slim && recommendedId === 'credits' ? why : null}
              order={slim ? rank('credits') : undefined}
            />
          )}
          {slot === 'plans' &&
            list.map((plan) => (
              <PlanTrack
                key={plan.code}
                plan={plan}
                list={list}
                billing={cycle}
                current={current}
                standing={standing}
                creditsOn={creditsOn}
                price={price}
                online={online}
                recommended={recommendedId === plan.code}
                primary={primaryId === plan.code}
                lang={lang}
                slim={slim}
                why={slim && recommendedId === plan.code ? why : null}
                order={slim ? rank(plan.code) : undefined}
              />
            ))}
          {slot === 'loading' && <div className="h-[420px] animate-pulse rounded-[var(--radius)] border border-line bg-surface-2 motion-reduce:animate-none" aria-busy aria-label={t('tracks.loading')} />}
          {slot === 'error' && (
            <Card className="flex flex-col items-start justify-center gap-3 p-6" role="alert">
              <p className="text-[14.5px] font-medium text-ink-2">{t('tracks.loadFailed')}</p>
              <Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void useBilling.getState().loadPlans()}>
                {t('common.retry')}
              </Button>
            </Card>
          )}
        </div>
      </div>

      {slim && slot === 'plans' && <HowCreditsWork creditsOn={creditsOn} />}
      {creditsOn && slot === 'plans' && (
        // PROTOTYPE (Plans look b): the side-by-side table only where it fits (a phone scrolled it sideways)
        <div className={cx(slim ? 'mt-4 max-md:hidden' : 'mt-5')}>
          <CompareTable plans={list} price={price} lang={lang} billing={cycle} />
        </div>
      )}
    </section>
  );
}
