import { useTranslation } from 'react-i18next';
import { HandCoins, PiggyBank, Percent, Receipt } from 'lucide-react';
import type { FinanceCurrency, FinanceSummaryResponse } from '@casecapture/shared';
import { cx } from '@/ui/primitives';
import { formatNumber, formatPercent } from '../format';
import { changePercent, expenseRows, formatMoney, keepMinor, latestMonths, monthLabel } from '../financeLogic';
import { KpiCard } from '../ui/KpiCard';

/** The four numbers of the newest month: income, expenses, profit and what is kept from every 100. Each says how it moved against the month before. */
export function Tiles({ summary, currency, lang }: { summary: FinanceSummaryResponse; currency: FinanceCurrency; lang: string }) {
  const { t } = useTranslation();
  const { latest, previous } = latestMonths(summary);
  if (!latest) return null;
  const usable = latest.available;
  const compare = previous && previous.available ? previous : null;
  const money = (minor: number) => formatMoney(minor, currency, lang);
  const deltaFor = (current: number, before: number | undefined) => (usable && compare && before !== undefined ? changePercent(current, before) : undefined);
  const deltaLabel = (d: number | null) => (d === null ? t('console.insights.change.new') : d === 0 ? '0%' : formatPercent(d, lang, true));
  const vs = compare ? <span className="sr-only">{t('console.finance.tiles.change', { month: monthLabel(compare.month, lang, 'long') })}</span> : null;
  const noRate = <span className="font-semibold text-warn">{t('console.finance.tiles.noRate')}</span>;

  const rows = expenseRows(latest, summary.categories, lang);
  const biggest = rows[0];
  const dash = <span aria-label={t('console.finance.tiles.noRate')}>—</span>;

  const profitValue = !usable ? dash : <span className={cx(latest.profit < 0 && 'text-danger')}>{money(latest.profit)}</span>;
  const keep = latest.keepPer100;

  return (
    <section aria-label={t('console.finance.tiles.label')}>
      <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 min-[520px]:grid-cols-2 lg:grid-cols-4">
        <li data-tile="income">
          <KpiCard
            label={t('console.finance.tiles.income.label')}
            icon={<HandCoins />}
            tone="accent"
            value={usable ? money(latest.incomeTotal) : dash}
            delta={deltaFor(latest.incomeTotal, compare?.incomeTotal)}
            deltaLabel={deltaLabel}
            hint={
              <>
                {!usable ? noRate : latest.incomeTotal === 0 ? t('console.finance.tiles.income.none') : t('console.finance.tiles.incomeHint', { count: latest.payingDentists, n: formatNumber(latest.payingDentists, lang) })}
                {vs}
              </>
            }
          />
        </li>
        <li data-tile="expenses">
          <KpiCard
            label={t('console.finance.tiles.expenses.label')}
            icon={<Receipt />}
            value={usable ? money(latest.expensesTotal) : dash}
            delta={deltaFor(latest.expensesTotal, compare?.expensesTotal)}
            deltaLabel={deltaLabel}
            goodWhen="down"
            hint={
              <>
                {!usable ? noRate : biggest ? t('console.finance.tiles.expenses.biggest', { name: biggest.name, amount: money(biggest.amount) }) : t('console.finance.tiles.expenses.none')}
                {vs}
              </>
            }
          />
        </li>
        <li data-tile="profit">
          <KpiCard
            label={t('console.finance.tiles.profit.label')}
            icon={<PiggyBank />}
            tone={usable && latest.profit < 0 ? 'warn' : 'ok'}
            value={profitValue}
            delta={deltaFor(latest.profit, compare?.profit)}
            deltaLabel={deltaLabel}
            hint={
              <>
                {!usable ? (
                  noRate
                ) : latest.profit < 0 ? (
                  // The word is the signal; the red only backs it up.
                  <span className="font-semibold text-danger">
                    {t('console.finance.tiles.profit.loss')}: {t('console.finance.tiles.profit.lossHint')}
                  </span>
                ) : (
                  t('console.finance.tiles.profit.hint')
                )}
                {vs}
              </>
            }
          />
        </li>
        <li data-tile="keep">
          <KpiCard
            label={t('console.finance.tiles.keep.label', { currency })}
            icon={<Percent />}
            value={!usable || keep === null ? dash : <span className={cx(keep < 0 && 'text-danger')}>{money(keepMinor(keep))}</span>}
            hint={!usable ? noRate : keep === null ? t('console.finance.tiles.keep.none') : t('console.finance.tiles.keep.hint')}
          />
        </li>
      </ul>
    </section>
  );
}
