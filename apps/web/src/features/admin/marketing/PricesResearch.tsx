import { useTranslation } from 'react-i18next';
import { ExternalLink } from 'lucide-react';
import { formatMoneyApprox, pick } from '@/features/billing/logic';
import { formatNumber } from '../format';
import { Section } from '../ui/Section';
import { Meaning, egp } from './common';
import { PriceBars, type PriceBar } from './PriceBars';
import { ladder, type PriceBook } from './pricingMath';
import { RESEARCH_CHECKED, RESEARCH_RATE, researchOf, type ResearchGroup, type ResearchItem } from './pricingResearch';

/** Section 3: what one case costs on each way, dearest first, from the live prices. */
export function PricesLadder({ book, lang }: { book: PriceBook; lang: string }) {
  const { t } = useTranslation();
  const p = (k: string, o?: Record<string, unknown>) => t(`console.marketing.prices.ladder.${k}`, o);
  const steps = ladder(book);
  const nameOf = (code: string | null) => pick(book.plans.find((x) => x.code === code)?.name, lang);
  const rows: PriceBar[] = steps.map((s) => ({
    id: s.id,
    label: s.kind === 'wallet' ? p('wallet') : s.kind === 'topup' ? p('topup', { pay: egp(s.pay ?? 0, lang), cases: formatNumber(s.cases ?? 0, lang) }) : s.kind === 'plan' ? p('plan', { name: nameOf(s.planCode) }) : p('year', { name: nameOf(s.planCode) }),
    low: s.perCase,
    text: p('perCase', { price: formatMoneyApprox(Math.round(s.perCase), lang) }),
    ours: s.kind !== 'wallet',
  }));
  return (
    <Section title={p('title')} description={p('subtitle')}>
      <div className="flex flex-col gap-4" data-marketing="ladder">
        <PriceBars rows={rows} max={Math.max(1, ...steps.map((s) => s.perCase))} title={p('title2')} />
        <Meaning id="prices-ladder" means={p('means')} action={p('action')} />
      </div>
    </Section>
  );
}

const unitText = (t: (k: string) => string, item: ResearchItem) => t(`console.marketing.prices.research.unit.${item.unit}`);

/** One research row: the name, the price written out (a range or "from"), a line about it and the link to where it was read. */
function researchRow(t: (k: string, o?: Record<string, unknown>) => string, item: ResearchItem, lang: string): PriceBar {
  const r = (k: string, o?: Record<string, unknown>) => t(`console.marketing.prices.research.${k}`, o);
  const money = (v: number) => egp(v * 100, lang);
  const unit = unitText(t as (k: string) => string, item);
  const text = item.high !== undefined ? r('range', { low: money(item.low), high: money(item.high), unit }) : item.open ? r('from', { amount: money(item.low), unit }) : r('one', { amount: money(item.low), unit });
  return {
    id: item.id,
    label: pick(item.label, lang),
    sub: item.note ? pick(item.note, lang) : undefined,
    low: item.low,
    high: item.high,
    text,
    aside: (
      <a href={item.source.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 font-semibold text-accent-text underline-offset-2 hover:underline" data-source={item.id}>
        {r('source', { name: item.source.name })}
        <ExternalLink className="size-3.5 shrink-0 rtl:-scale-x-100" aria-hidden />
      </a>
    ),
  };
}

/** Section 4: research bars in two groups (two scales), our own plans drawn in each so the difference can be seen. */
export function PricesResearch({ book, lang }: { book: PriceBook; lang: string }) {
  const { t } = useTranslation();
  const r = (k: string, o?: Record<string, unknown>) => t(`console.marketing.prices.research.${k}`, o);
  const ours = (): PriceBar[] =>
    book.plans.map((plan) => ({
      id: `ours-${plan.code}`,
      label: r('ours', { name: pick(plan.name, lang) }),
      low: plan.priceMonthly / 100,
      text: r('one', { amount: egp(plan.priceMonthly, lang), unit: r('unit.month') }),
      ours: true,
    }));
  const group = (g: ResearchGroup) => {
    const items = researchOf(g);
    const rows = [...items.map((i) => researchRow(t, i, lang)), ...ours()].sort((a, b) => (a.high ?? a.low) - (b.high ?? b.low));
    const max = Math.max(1, ...items.map((i) => i.high ?? i.low), ...book.plans.map((x) => x.priceMonthly / 100));
    return { rows, max };
  };
  const a = group('everyday');
  const b = group('professional');
  const times = Math.max(2, Math.round(b.max / a.max));
  return (
    <Section title={r('title')} description={r('subtitle')}>
      <div className="flex flex-col gap-5" data-marketing="research">
        <section aria-labelledby="research-everyday" data-research-group="everyday" className="flex flex-col gap-3">
          <h3 id="research-everyday" className="m-0 text-[14px] font-bold text-ink">
            {r('everyday')}
          </h3>
          <PriceBars rows={a.rows} max={a.max} title={r('chartEveryday')} />
        </section>
        <p role="note" data-marketing="scale-note" className="m-0 rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-[13.5px] leading-relaxed text-ink-2">
          {r('scaleNote', { x: formatNumber(times, lang) })}
        </p>
        <section aria-labelledby="research-pro" data-research-group="professional" className="flex flex-col gap-3">
          <h3 id="research-pro" className="m-0 text-[14px] font-bold text-ink">
            {r('professional')}
          </h3>
          <PriceBars rows={b.rows} max={b.max} title={r('chartPro')} />
        </section>
        <p className="m-0 text-[12.5px] leading-relaxed text-ink-3" data-marketing="research-notes">
          {r('checked', { date: pick(RESEARCH_CHECKED, lang) })} {r('rate', { rate: formatNumber(RESEARCH_RATE.egpPerUsd, lang), bank: pick(RESEARCH_RATE.bank, lang), date: pick(RESEARCH_RATE.dateText, lang) })}{' '}
          <a href={RESEARCH_RATE.source} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 font-semibold text-accent-text underline-offset-2 hover:underline" data-source="rate">
            {r('rateSource')}
            <ExternalLink className="size-3.5 shrink-0 rtl:-scale-x-100" aria-hidden />
          </a>
        </p>
        <Meaning id="prices-research" means={r('means')} action={r('action')} />
      </div>
    </Section>
  );
}
