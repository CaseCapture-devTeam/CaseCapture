import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { pick } from '@/features/billing/logic';
import { Section } from '../ui/Section';
import { formatNumber } from '../format';
import { CostChart } from './CostChart';
import { Meaning, NotEnough, egp } from './common';
import { cheapestAt, costsAt, crossovers, monthlyWays, yearlyWays, type PriceBook, type Way } from './pricingMath';

export const MIN_CASES = 1;
export const MAX_CASES = 40;
export const DEFAULT_CASES = 12;

/** A range slider with a thumb big enough for a finger (44 px) and a clear keyboard focus. */
const SLIDER = [
  'h-11 w-full cursor-pointer appearance-none rounded-full bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
  '[&::-webkit-slider-runnable-track]:h-2 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-surface-3',
  '[&::-webkit-slider-thumb]:-mt-[18px] [&::-webkit-slider-thumb]:size-11 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-[6px] [&::-webkit-slider-thumb]:border-surface [&::-webkit-slider-thumb]:bg-accent [&::-webkit-slider-thumb]:shadow-md',
  '[&::-moz-range-track]:h-2 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-surface-3',
  '[&::-moz-range-thumb]:size-11 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-[6px] [&::-moz-range-thumb]:border-solid [&::-moz-range-thumb]:border-surface [&::-moz-range-thumb]:bg-accent',
].join(' ');

const capitalize = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** The words for a way: "the wallet", the plan's own name, or the plan name for a yearly month. */
export function useWayName(book: PriceBook, lang: string): (w: Way, forYear?: 'plain' | 'long') => string {
  const { t } = useTranslation();
  return (w, forYear = 'long') => {
    if (w.kind === 'wallet') return t('console.marketing.prices.way.wallet');
    const plan = book.plans.find((p) => p.code === w.planCode);
    const name = plan ? pick(plan.name, lang) : (w.planCode ?? '');
    return w.kind === 'year' && forYear === 'long' ? t('console.marketing.prices.way.year', { name }) : name;
  };
}

/** Section 2: the slider, the chart of a month's cost against cases made, the crossover points and the one plain sentence. */
export function PricesCheapest({ book, lang }: { book: PriceBook; lang: string }) {
  const { t } = useTranslation();
  const p = (k: string, o?: Record<string, unknown>) => t(`console.marketing.prices.cheapest.${k}`, o);
  const [cases, setCases] = useState(DEFAULT_CASES);
  const sliderId = useId();
  const name = useWayName(book, lang);
  const n = (v: number) => formatNumber(v, lang);
  const money = (v: number) => egp(Math.round(v), lang);

  const monthly = monthlyWays(book);
  const rows = costsAt(book, cases, monthly);
  const winner = cheapestAt(book, cases);
  const list = rows.map((r) => p('item', { name: name(r.way, 'plain'), amount: money(r.cost) })).join(p('sep'));
  const yearly = yearlyWays(book).map((w) => p('yearlyItem', { name: name(w, 'plain'), amount: money(costsAt(book, cases, [w])[0]!.cost) }));
  const cross = crossovers(book, MAX_CASES, monthly);
  const first = cheapestAt(book, MIN_CASES);

  if (book.plans.length === 0) {
    return (
      <Section title={p('title')} description={p('subtitle')}>
        <NotEnough>{t('console.marketing.prices.now.none')}</NotEnough>
      </Section>
    );
  }

  return (
    <Section title={p('title')} description={p('subtitle')}>
      <div className="flex flex-col gap-4" data-marketing="cheapest">
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor={sliderId} className="text-[13.5px] font-semibold text-ink-2">
              {p('slider')}
            </label>
            <output htmlFor={sliderId} data-testid="cases-value" className="text-[22px] font-bold leading-none text-ink tnum">
              {n(cases)}
            </output>
          </div>
          <input
            id={sliderId}
            type="range"
            dir="ltr"
            min={MIN_CASES}
            max={MAX_CASES}
            step={1}
            value={cases}
            aria-valuetext={t('tracks.cases', { count: cases })}
            onChange={(e) => setCases(Number(e.target.value))}
            className={SLIDER}
            data-testid="cases-slider"
          />
        </div>

        <div role="status" aria-live="polite" data-testid="cheapest-sentence" className="rounded-xl border border-line bg-accent-soft px-4 py-3 text-[14.5px] leading-relaxed text-ink">
          <p className="m-0">{p('sentence', { cases: n(cases), list, winner: capitalize(name(winner.way, 'plain')) })}</p>
          {yearly.length > 0 && <p className="m-0 mt-1.5 text-[13.5px] text-ink-2">{p('yearly', { list: yearly.join(p('yearlyJoin')) })}</p>}
        </div>

        <CostChart
          book={book}
          cases={cases}
          lang={lang}
          wayName={(w) => name(w, 'long')}
          title={p('chartTitle')}
          description={p('chartDesc')}
          money={money}
          axisCases={p('axisCases')}
          axisMoney={p('axisMoney')}
          yourNumber={p('yourNumber')}
        />

        <div data-marketing="crossovers">
          <h3 className="m-0 text-[13.5px] font-bold text-ink">{p('crossTitle')}</h3>
          {cross.length === 0 ? (
            <p className="m-0 mt-1.5 text-[13.5px] text-ink-3">{p('noCross')}</p>
          ) : (
            <ul className="m-0 mt-2 flex list-none flex-wrap gap-2 p-0">
              <li data-cross="first" className="rounded-full bg-surface-2 px-3 py-1.5 text-[13px] font-semibold text-ink-2">
                {p('upTo', { name: capitalize(name(first.way, 'plain')), at: n(cross[0]!.at - 1) })}
              </li>
              {cross.map((c) => (
                <li key={c.at} data-cross={c.at} className="rounded-full bg-surface-2 px-3 py-1.5 text-[13px] font-semibold text-ink-2">
                  {p('from', { name: capitalize(name(c.to, 'plain')), at: n(c.at) })}
                </li>
              ))}
            </ul>
          )}
        </div>

        <Meaning id="prices-cheapest" means={p('means')} action={p('action')} />
      </div>
    </Section>
  );
}
