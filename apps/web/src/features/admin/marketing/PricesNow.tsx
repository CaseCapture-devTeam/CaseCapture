import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarClock, Gift, Pencil, Wallet } from 'lucide-react';
import { creditsBreakdown, type AdminPlanDto, type CreditsSettings } from '@casecapture/shared';
import { Badge } from '@/ui/primitives';
import { formatMoneyApprox, pick } from '@/features/billing/logic';
import { formatNumber } from '../format';
import { Section } from '../ui/Section';
import { NotEnough, egp } from './common';
import { ladder, type PriceBook } from './pricingMath';

/** One price card: an icon and name, the Edit link that goes to the page where this price is changed, and the lines of what it is. */
function PriceCard({ id, icon, name, to, editLabel, edit, badges, children }: { id: string; icon: ReactNode; name: string; to: string; editLabel: string; edit: string; badges?: ReactNode; children: ReactNode }) {
  return (
    <li data-price-card={id} className="flex min-w-0 flex-col rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent-text">{icon}</span>
          <h3 className="m-0 min-w-0 break-words text-[15px] font-bold text-ink">{name}</h3>
        </div>
        {badges}
      </div>
      <div className="mt-3 flex flex-1 flex-col gap-1.5 text-[13.5px] leading-snug text-ink-2">{children}</div>
      <Link to={to} aria-label={editLabel} className="mt-3 inline-flex min-h-11 items-center gap-1.5 self-start rounded-lg text-[13.5px] font-semibold text-accent-text underline-offset-2 hover:underline">
        <Pencil className="size-4" aria-hidden />
        {edit}
      </Link>
    </li>
  );
}

const Big = ({ children, id }: { children: ReactNode; id?: string }) => (
  <p data-big={id} className="m-0 text-[24px] font-bold leading-tight tracking-[-0.01em] text-ink tnum">
    {children}
  </p>
);

/** Section 1: the prices as they are saved right now (read, never written here). */
export function PricesNow({ book, credits, trialCases, plans, lang }: { book: PriceBook; credits: CreditsSettings; trialCases: number; plans: AdminPlanDto[]; lang: string }) {
  const { t } = useTranslation();
  const p = (k: string, o?: Record<string, unknown>) => t(`console.marketing.prices.now.${k}`, o);
  const steps = ladder(book);
  const perCase = (code: string, year: boolean) => steps.find((s) => s.id === (year ? `${code}:year` : code))?.perCase ?? null;
  const topup = [...credits.tiers].filter((x) => x.bonus > 0).sort((a, b) => b.pay - a.pay)[0];
  const free = topup ? creditsBreakdown(topup.pay, topup.bonus, credits.pricePerCase) : null;
  const live = plans.filter((x) => x.active).sort((a, b) => a.sort - b.sort);
  const edit = p('edit');

  return (
    <Section title={p('title')} description={p('subtitle')}>
      <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 xl:grid-cols-4" data-marketing="price-cards">
        <PriceCard id="free" icon={<Gift className="size-5" aria-hidden />} name={p('free.name')} to="/admin/settings/trial" edit={edit} editLabel={p('editLabel', { name: p('free.name') })}>
          <Big id="free">{t('tracks.cases', { count: trialCases })}</Big>
          <p className="m-0">{p('free.note')}</p>
        </PriceCard>

        <PriceCard
          id="wallet"
          icon={<Wallet className="size-5" aria-hidden />}
          name={p('wallet.name')}
          to="/admin/plans?track=wallet"
          edit={edit}
          editLabel={p('editLabel', { name: p('wallet.name') })}
          badges={credits.enabled ? undefined : <Badge tone="warn">{p('wallet.off')}</Badge>}
        >
          <Big id="wallet">{p('wallet.perCase', { price: egp(credits.pricePerCase, lang) })}</Big>
          <p className="m-0">{p('wallet.buttons', { list: credits.topupAmounts.map((a) => egp(a, lang)).join(' · ') })}</p>
          <p className="m-0">{p('wallet.min', { amount: egp(credits.minTopup, lang) })}</p>
          {topup && free && free.free > 0 && <p className="m-0 font-semibold text-reward-text">{t('tracks.credits.bonus', { pay: egp(topup.pay, lang), count: free.free })}</p>}
        </PriceCard>

        {live.map((plan) => {
          const yearly = plan.priceYearly !== null && plan.priceYearly > 0;
          const m = perCase(plan.code, false);
          const y = perCase(plan.code, true);
          return (
            <PriceCard
              key={plan.code}
              id={plan.code}
              icon={<CalendarClock className="size-5" aria-hidden />}
              name={pick(plan.name, lang)}
              to="/admin/plans"
              edit={edit}
              editLabel={p('editLabel', { name: pick(plan.name, lang) })}
              badges={plan.badge === 'popular' ? <Badge tone="accent">{p('plan.popular')}</Badge> : undefined}
            >
              <Big id={`${plan.code}-monthly`}>{p('plan.monthly', { price: egp(plan.priceMonthly, lang) })}</Big>
              <p className="m-0">{yearly ? p('plan.yearly', { price: egp(plan.priceYearly!, lang) }) : p('plan.noYearly')}</p>
              <p className="m-0">{plan.casesPerMonth === null ? t('tracks.monthly.unlimited') : t('tracks.monthly.cases', { count: plan.casesPerMonth })}</p>
              {m !== null && <p className="m-0 font-semibold text-ink">{p('plan.perCase', { price: formatMoneyApprox(Math.round(m), lang) })}</p>}
              {y !== null && <p className="m-0">{p('plan.perCaseYear', { price: formatMoneyApprox(Math.round(y), lang) })}</p>}
              <p className="m-0 text-ink-3">{p('plan.dentists', { n: formatNumber(plan.activeSubscribers, lang) })}</p>
            </PriceCard>
          );
        })}
      </ul>
      {live.length === 0 && (
        <div className="mt-3">
          <NotEnough>{p('none')}</NotEnough>
        </div>
      )}
    </Section>
  );
}
