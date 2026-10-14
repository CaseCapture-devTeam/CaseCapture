import { isSample } from '@/features/sample/flag';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarClock, Check, Lightbulb, RefreshCw, Wallet, WifiOff } from 'lucide-react';
import type { BillingCycle, PlanDto, QuotaPeriod } from '@casecapture/shared';
import { Badge, Button, Card, Segmented, cx } from '@/ui/primitives';
import { db } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useQuota } from '@/features/sync/useQuota';
import { useBilling } from '@/features/billing/store';
import { useCheckout, openRenewCheckout, openTopupCheckout } from '@/features/billing/checkoutStore';
import { useCreditPrice } from '@/features/billing/useCreditPrice';
import { useCreditsBalance } from '@/features/billing/useCreditsBalance';
import { casesLeft, formatMoney, formatMoneyApprox, hasYearly, pick, planAction, poolOf, priceOf, standingFromLicence, standingFromSubscription, startsWhenUsedUp, type CurrentRef } from '@/features/billing/logic';
import { casesInLast30Days, planPricePerCase, recommendTrack, type Recommendation } from './recommend';

/* ------------------------------ "Best for you" ------------------------------ */

/** The one sentence under the heading: which track costs less for the dentist's own last 30 days (computed on this device). */
export function BestForYou({ rec, planName, lang }: { rec: Recommendation; planName: string; lang: string }) {
  const { t } = useTranslation();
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
 * Inside the Monthly card, the twin of the wallet box: what the plan gives every month and what it saves next to credits.
 * A dentist already on the plan sees what is left this month instead. With a yearly price, the yearly saving is spelled out.
 */
function MonthlyBox({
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
    <div role="group" aria-labelledby={labelId} data-testid="monthly-box" className="rounded-xl border border-line bg-accent-soft px-4 py-3.5">
      <p id={labelId} className="text-[13px] font-semibold text-ink-2">
        {onPlan ? t(period === 'year' ? 'tracks.monthly.boxLeftYear' : 'tracks.monthly.boxLeft') : t(period === 'year' ? 'tracks.monthly.boxLabelYear' : 'tracks.monthly.boxLabel')}
      </p>
      <p className="mt-0.5 text-[24px] font-bold leading-tight tracking-[-0.01em] text-ink tnum" dir="auto" data-testid="monthly-box-value">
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

interface TrackCardProps {
  id: string;
  icon: React.ReactNode;
  name: string;
  badge?: React.ReactNode;
  price: string;
  note?: string;
  bullets: React.ReactNode[];
  recommended: boolean;
  /** Extra control above the bullets (the monthly / yearly switch). */
  extra?: React.ReactNode;
  cta: string;
  ctaVariant: 'primary' | 'secondary';
  disabled: boolean;
  disabledHint?: string;
  onCta: () => void;
}

function TrackCard(p: TrackCardProps) {
  const { t } = useTranslation();
  return (
    <Card
      as="article"
      aria-labelledby={`${p.id}-name`}
      data-track={p.id}
      data-recommended={p.recommended ? 'true' : undefined}
      className={cx('relative flex h-full flex-col p-5 pt-6 sm:p-6 sm:pt-7', p.recommended && 'border-accent ring-1 ring-accent')}
    >
      {p.recommended && <Ribbon>{t('tracks.recommended')}</Ribbon>}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {p.icon}
          <h3 id={`${p.id}-name`} className="text-[20px] font-bold tracking-[-0.01em] text-ink">
            {p.name}
          </h3>
        </div>
        {p.badge}
      </div>
      <div className="mt-4">
        <div className="text-[30px] font-bold leading-tight tracking-[-0.02em] text-ink tnum" dir="auto">
          {p.price}
        </div>
        {p.note && <p className="mt-1 text-[13.5px] text-ink-3">{p.note}</p>}
      </div>
      {p.extra && <div className="mt-4">{p.extra}</div>}
      <ul className="mt-5 flex flex-1 flex-col gap-3">
        {p.bullets.map((b, i) => (
          <Bullet key={i}>{b}</Bullet>
        ))}
      </ul>
      <Button variant={p.ctaVariant} size="lg" className="mt-6 w-full" disabled={p.disabled} title={p.disabled ? p.disabledHint : undefined} onClick={p.onCta}>
        {p.cta}
      </Button>
    </Card>
  );
}

/* ------------------------------ comparison table ------------------------------ */

function CompareTable({ plan, price, lang, cycle }: { plan: PlanDto; price: number; lang: string; cycle: BillingCycle }) {
  const { t } = useTranslation();
  // A yearly payment gives its cases as one pool for the year: price and cases both come from the pool.
  const yearly = cycle === 'yearly' && hasYearly(plan);
  const cases = yearly ? poolOf(plan) : plan.casesPerMonth;
  const perCase = planPricePerCase({ price: yearly ? priceOf(plan, 'yearly') : plan.priceMonthly, cases });
  const creditsName = t('tracks.credits.name');
  const monthlyName = pick(plan.name, lang);
  const rows: { key: string; label: string; credits: string; monthly: string }[] = [
    {
      key: 'price',
      label: t('tracks.compare.pricePerCase'),
      credits: formatMoneyApprox(price, lang),
      monthly: perCase === null ? '—' : t('tracks.compare.about', { price: formatMoneyApprox(perCase, lang) }),
    },
    {
      key: 'cases',
      label: t('tracks.compare.casesIncluded'),
      credits: t('tracks.compare.creditsCases'),
      monthly: cases === null ? t('tracks.compare.monthlyUnlimited') : t('tracks.cases', { count: cases }),
    },
    { key: 'expiry', label: t('tracks.compare.expiry'), credits: t('tracks.compare.creditsExpiry'), monthly: t(yearly ? 'tracks.compare.yearlyExpiry' : 'tracks.compare.monthlyExpiry') },
    { key: 'best', label: t('tracks.compare.bestFor'), credits: t('tracks.compare.creditsBest'), monthly: t('tracks.compare.monthlyBest') },
  ];
  return (
    <Card className="p-5 sm:p-6">
      <h3 className="text-[16px] font-bold text-ink">{t('tracks.compare.title')}</h3>
      <table className="mt-2 w-full text-start">
        <caption className="sr-only">{t('tracks.compare.title')}</caption>
        <thead className="hidden sm:table-header-group">
          <tr className="text-[13px] font-semibold text-ink-3">
            <th scope="col" className="py-2 pe-4 text-start font-semibold">
              <span className="sr-only">{t('tracks.compare.title')}</span>
            </th>
            <th scope="col" className="py-2 pe-4 text-start font-semibold">
              {creditsName}
            </th>
            <th scope="col" className="py-2 text-start font-semibold">
              {monthlyName}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="block border-t border-line py-3 sm:table-row sm:py-0">
              <th scope="row" className="block pb-1 text-start text-[13px] font-semibold text-ink-3 sm:table-cell sm:py-3 sm:pe-4 sm:align-top">
                {r.label}
              </th>
              <td
                data-label={creditsName}
                className="flex items-baseline justify-between gap-4 py-1 text-[14.5px] text-ink before:text-[13px] before:font-medium before:text-ink-3 before:content-[attr(data-label)] sm:table-cell sm:py-3 sm:pe-4 sm:align-top sm:before:content-none"
              >
                <span className="text-end sm:text-start">{r.credits}</span>
              </td>
              <td
                data-label={monthlyName}
                className="flex items-baseline justify-between gap-4 py-1 text-[14.5px] text-ink before:text-[13px] before:font-medium before:text-ink-3 before:content-[attr(data-label)] sm:table-cell sm:py-3 sm:align-top sm:before:content-none"
              >
                <span className="text-end sm:text-start">{r.monthly}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/* ------------------------------ the section ------------------------------ */

/**
 * "Choose what suits you": the Best-for-you line, the two cards side by side (stacked on phones) and a short comparison.
 * The Monthly card is the first plan the owner offers; more plans, if any, appear below in "More plans".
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
  // The cycle the card shows: the one the dentist picked, else the one they are on now (a yearly dentist sees their year, so "Renew" is right there).
  const [pickedCycle, setPickedCycle] = useState<BillingCycle | null>(null);

  // Cases made in the last 30 days: counted from this device only, never sent anywhere.
  const casesLast30 = useLiveQuery(async () => casesInLast30Days((await db.cases.toArray()).filter((c) => !isSample(c)), Date.now()), [], 0);

  const list = plans?.plans ?? [];
  const plan = list[0] ?? null;
  const creditsOn = wallet?.enabled ?? claims?.wallet?.enabled ?? true;
  const now = Date.now();
  const standing = sub ? standingFromSubscription(sub, pending, now) : claims ? standingFromLicence(claims, pending, now) : null;
  const current: CurrentRef | null = standing && standing.kind === 'plan' && standing.planCode && standing.billing ? { planCode: standing.planCode, billing: standing.billing } : null;

  const billing: BillingCycle = pickedCycle ?? (current?.billing === 'yearly' ? 'yearly' : 'monthly');

  const rec = recommendTrack({ casesLast30: casesLast30 ?? 0, pricePerCase: price, plan: plan && creditsOn ? { price: plan.priceMonthly, cases: plan.casesPerMonth } : null });
  const recommended = rec.recommended;
  const offlineHint = !online ? t('subscription.needInternet') : undefined;

  const yearlyChoice = !!plan && hasYearly(plan);
  const cycle: BillingCycle = yearlyChoice ? billing : 'monthly';
  // What paying once a year saves next to twelve monthly payments (0 when there is no yearly price or it is not cheaper).
  const yearlySaving = plan && yearlyChoice ? Math.max(0, plan.priceMonthly * 12 - priceOf(plan, 'yearly')) : 0;
  const yearlyPct = plan && plan.priceMonthly > 0 ? Math.round((yearlySaving / (plan.priceMonthly * 12)) * 100) : 0;
  const planName = plan ? pick(plan.name, lang) : '';
  const action = plan ? planAction(plan, cycle, current, list) : 'choose';

  const creditsCta = {
    id: 'credits',
    icon: (
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-reward-soft text-reward-text">
        <Wallet className="size-5" aria-hidden />
      </span>
    ),
    name: t('tracks.credits.name'),
    price: t('tracks.credits.price', { price: formatMoney(price, lang) }),
    extra: <WalletBalance />,
    bullets: [t('tracks.credits.b1'), t('tracks.credits.b2'), t('tracks.credits.b3'), t('tracks.credits.b4', { min: formatMoney(wallet?.minTopup ?? 5000, lang) })],
  };

  const monthlyCta = (() => {
    if (!plan) return null;
    const yearly = cycle === 'yearly';
    const label =
      action === 'current' ? t('tracks.monthly.renew', { name: planName }) : action === 'switch' ? t(yearly ? 'subscription.switchYearly' : 'subscription.switchMonthly') : t('tracks.monthly.get', { name: planName });
    // A yearly payment gives the year's cases as ONE pool (cases x 12 + the bonus): the count and the price per case come from it.
    const pool = yearly ? poolOf(plan) : null;
    const perCase = planPricePerCase({ price: yearly ? priceOf(plan, 'yearly') : plan.priceMonthly, cases: yearly ? pool : plan.casesPerMonth });
    return {
      label,
      price: yearly ? `${formatMoney(priceOf(plan, 'yearly'), lang)} ${t('plans.perYear')}` : t('tracks.monthly.price', { price: formatMoney(plan.priceMonthly, lang) }),
      bullets: [
        plan.casesPerMonth === null ? t(yearly ? 'tracks.monthly.unlimitedYear' : 'tracks.monthly.unlimited') : yearly ? t('tracks.monthly.casesYear', { count: pool ?? 0 }) : t('tracks.monthly.cases', { count: plan.casesPerMonth }),
        perCase !== null ? t('tracks.monthly.perCase', { price: formatMoneyApprox(perCase, lang) }) : null,
        t('tracks.monthly.noAuto'),
        t('tracks.monthly.pagesRule'),
        plan.casesPerMonth === null ? null : t(yearly ? 'tracks.monthly.noCarryYear' : 'tracks.monthly.noCarry'),
      ].filter((b): b is string => b !== null),
    };
  })();

  // What the plan you are on covers: a month's cases, or (a yearly pool) the whole year's. Old yearly plans without a pool reset monthly.
  const pooled = standing?.kind === 'plan' && standing.period === 'year' && standing.limit !== null;
  // Renewing the plan you are on: say plainly when the new month (or year) starts. Only the plan's own cases count (not extra packs or credits).
  const planLeft = standing && standing.kind === 'plan' && (standing.billing === 'monthly' || pooled) && standing.limit !== null ? Math.max(0, standing.limit - standing.used) : null;
  // Only a plan whose cases can start a waiting renewal early may say so; one with a long tail of extra days just says when the new month starts.
  const renewNote =
    action === 'current' && plan && plan.casesPerMonth !== null && planLeft !== null
      ? !standing || !startsWhenUsedUp(standing)
        ? t('tracks.monthly.renewAtEnd')
        : planLeft === 0
        ? t(pooled ? 'tracks.monthly.renewNowYear' : 'tracks.monthly.renewNow')
        : t(pooled ? 'tracks.monthly.renewLaterYear' : 'tracks.monthly.renewLater', { count: planLeft })
      : null;
  // The number the box shows: on your own plan, what it covers now; otherwise what the chosen cycle would give.
  const onOwnPlan = action === 'current' && standing?.kind === 'plan' && plan?.casesPerMonth !== null;
  const boxPeriod: QuotaPeriod = onOwnPlan ? (pooled ? 'year' : 'month') : cycle === 'yearly' ? 'year' : 'month';
  const boxCases = !plan ? null : onOwnPlan && standing && standing.limit !== null ? standing.limit : cycle === 'yearly' ? poolOf(plan) : plan.casesPerMonth;

  const showPlanSlot = plansState.status === 'error' && !plans ? 'error' : !plans ? 'loading' : plan ? 'plan' : 'none';
  const twoCols = creditsOn && showPlanSlot !== 'none';

  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6">
      <div className="mb-4">
        <h2 id={`${id}-title`} className="text-[22px] font-bold leading-tight tracking-[-0.015em] text-ink">
          {t('tracks.title')}
        </h2>
        <p className="mt-1 text-[14px] text-ink-3">{t('tracks.subtitle')}</p>
      </div>

      {creditsOn && plan && <BestForYou rec={rec} planName={planName} lang={lang} />}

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

      <div className={cx('mt-6 grid items-stretch gap-5', twoCols && 'md:grid-cols-2')} data-testid="track-grid">
        {creditsOn && (
          <TrackCard
            {...creditsCta}
            recommended={recommended === 'credits'}
            cta={t('wallet.topUp')}
            ctaVariant={recommended === 'plan' ? 'secondary' : 'primary'}
            disabled={!online}
            disabledHint={offlineHint}
            onCta={() => openTopupCheckout()}
          />
        )}
        {showPlanSlot === 'plan' && plan && monthlyCta && (
          <TrackCard
            id="monthly"
            icon={
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
                <CalendarClock className="size-5" aria-hidden />
              </span>
            }
            name={planName}
            badge={action === 'current' || action === 'switch' ? <Badge tone="neutral">{t('tracks.currentPlan')}</Badge> : undefined}
            price={monthlyCta.price}
            bullets={monthlyCta.bullets}
            recommended={recommended === 'plan'}
            extra={
              <div className="flex flex-col gap-3">
                {yearlyChoice && (
                  <Segmented
                    value={billing}
                    onChange={setPickedCycle}
                    options={[
                      { value: 'monthly', label: t('tracks.monthly.billingMonthly') },
                      { value: 'yearly', label: yearlyPct > 0 ? t('tracks.monthly.billingYearlySave', { pct: yearlyPct }) : t('tracks.monthly.billingYearly') },
                    ]}
                  />
                )}
                <MonthlyBox
                  cases={boxCases}
                  left={action === 'current' && standing && boxCases !== null ? Math.min(casesLeft(standing) ?? 0, boxCases) : null}
                  saving={creditsOn && boxCases !== null ? boxCases * price - (boxPeriod === 'year' ? priceOf(plan, 'yearly') : plan.priceMonthly) : 0}
                  yearlySaving={yearlySaving}
                  yearly={cycle === 'yearly'}
                  period={boxPeriod}
                  lang={lang}
                  renewNote={renewNote}
                />
              </div>
            }
            cta={monthlyCta.label}
            ctaVariant={recommended === 'credits' ? 'secondary' : 'primary'}
            disabled={!online}
            disabledHint={offlineHint}
            // Renewing the plan you are on opens the "how long?" pop-up right here (never a page change); other choices go straight to their summary.
            onCta={() => (action === 'current' ? openRenewCheckout() : useCheckout.getState().open({ kind: 'plan', planCode: plan.code, billing: cycle }))}
          />
        )}
        {showPlanSlot === 'loading' && <div className="h-[420px] animate-pulse rounded-[var(--radius)] border border-line bg-surface-2 motion-reduce:animate-none" aria-busy aria-label={t('tracks.loading')} />}
        {showPlanSlot === 'error' && (
          <Card className="flex flex-col items-start justify-center gap-3 p-6" role="alert">
            <p className="text-[14.5px] font-medium text-ink-2">{t('tracks.loadFailed')}</p>
            <Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void useBilling.getState().loadPlans()}>
              {t('common.retry')}
            </Button>
          </Card>
        )}
      </div>

      {creditsOn && plan && (
        <div className="mt-5">
          <CompareTable plan={plan} price={price} lang={lang} cycle={cycle} />
        </div>
      )}
    </section>
  );
}
