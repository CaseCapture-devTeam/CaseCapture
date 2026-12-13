import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Minus, Plus } from 'lucide-react';
import { MARKETING_BETA_DAYS, MARKETING_TARGET_PAYING } from '@casecapture/shared';
import { pick } from '@/features/billing/logic';
import { Section } from '../ui/Section';
import { formatNumber } from '../format';
import { Meaning, egp } from './common';
import { estimateIncome, type PriceBook } from './pricingMath';

const MAX_DENTISTS = 999;
const MAX_CASES = 60;

/** A number with a minus and a plus button (44 px each) and a box to type in; never below 0. */
function Stepper({ label, value, onChange, max, more, less, id }: { label: string; value: number; onChange: (v: number) => void; max: number; more: string; less: string; id: string }) {
  const inputId = useId();
  const set = (v: number) => onChange(Math.min(max, Math.max(0, Math.floor(Number.isFinite(v) ? v : 0))));
  return (
    <div data-stepper={id} className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={inputId} className="text-[13px] font-semibold text-ink-2">
        {label}
      </label>
      <div className="inline-flex items-center gap-1.5">
        <button type="button" aria-label={`${less}: ${label}`} disabled={value <= 0} onClick={() => set(value - 1)} className="grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-surface text-ink hover:bg-surface-2 disabled:opacity-40">
          <Minus className="size-4" aria-hidden />
        </button>
        <input
          id={inputId}
          type="number"
          inputMode="numeric"
          min={0}
          max={max}
          value={value}
          onChange={(e) => set(Number(e.target.value))}
          className="h-11 w-20 min-w-0 rounded-xl border border-line bg-surface px-2 text-center text-[16px] font-bold text-ink tnum"
        />
        <button type="button" aria-label={`${more}: ${label}`} disabled={value >= max} onClick={() => set(value + 1)} className="grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-surface text-ink hover:bg-surface-2 disabled:opacity-40">
          <Plus className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** The example mix the steppers start from: a hundred paying dentists, as the target hopes. */
const START = { basic: 40, pro: 30, walletDentists: 30, walletCases: 6 };

/** Section 5: how many dentists pay each way -> the income each month, and how close that is to the "100 paying dentists in 90 days" target. */
export function PricesIncome({ book, lang }: { book: PriceBook; lang: string }) {
  const { t } = useTranslation();
  const p = (k: string, o?: Record<string, unknown>) => t(`console.marketing.prices.income.${k}`, o);
  const [onPlan, setOnPlan] = useState<Record<string, number>>(() => Object.fromEntries(book.plans.map((plan, i) => [plan.code, i === 0 ? START.basic : i === 1 ? START.pro : 0])));
  const [walletDentists, setWalletDentists] = useState(START.walletDentists);
  const [walletCases, setWalletCases] = useState(START.walletCases);
  const r = estimateIncome(book, { onPlan, walletDentists, walletCases }, MARKETING_TARGET_PAYING);
  const n = (v: number) => formatNumber(v, lang);
  const pct = `${n(Math.round(r.shareOfTarget * 100))}%`;

  return (
    <Section title={p('title')} description={p('subtitle')}>
      <div className="flex flex-col gap-4" data-marketing="income">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {book.plans.map((plan) => (
            <Stepper key={plan.code} id={plan.code} label={p('onPlan', { name: pick(plan.name, lang) })} value={onPlan[plan.code] ?? 0} max={MAX_DENTISTS} onChange={(v) => setOnPlan((cur) => ({ ...cur, [plan.code]: v }))} more={p('more')} less={p('less')} />
          ))}
          <Stepper id="wallet" label={p('walletDentists')} value={walletDentists} max={MAX_DENTISTS} onChange={setWalletDentists} more={p('more')} less={p('less')} />
          <Stepper id="wallet-cases" label={p('walletCases')} value={walletCases} max={MAX_CASES} onChange={setWalletCases} more={p('more')} less={p('less')} />
        </div>

        <div role="status" aria-live="polite" data-testid="income-result" className="rounded-xl border border-line bg-surface-2 p-4">
          <p className="m-0 text-[13px] font-semibold text-ink-3">{p('result')}</p>
          <p data-testid="income-value" className="m-0 mt-1 text-[28px] font-bold leading-none tracking-[-0.02em] text-ink tnum">
            {egp(r.income, lang)}
          </p>
          <p className="m-0 mt-2 text-[13.5px] text-ink-2">{p('parts', { plans: egp(r.fromPlans, lang), wallet: egp(r.fromWallet, lang) })}</p>
          <p className="m-0 mt-2 text-[13.5px] font-semibold text-ink" data-testid="income-share">
            {p('share', { paying: n(r.paying), pct, target: n(MARKETING_TARGET_PAYING), days: n(MARKETING_BETA_DAYS) })}
          </p>
          <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
            <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, r.shareOfTarget * 100)}%` }} />
          </div>
        </div>
        <p className="m-0 text-[12.5px] leading-relaxed text-ink-3">{p('note')}</p>
        <Meaning id="prices-income" means={p('means')} action={p('action')} />
      </div>
    </Section>
  );
}
