import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PAYMENT_KINDS, type FinanceCurrency, type FinanceSummaryResponse } from '@casecapture/shared';
import { cx } from '@/ui/primitives';
import { formatNumber } from '../format';
import { formatPlainAmount, monthLabel, statementOf } from '../financeLogic';
import { SectionFold } from '@/ui/fold';

/**
 * "Monthly statement": the classic month-by-month table an accountant reads (income by kind, expenses by group, totals, profit), folded under a
 * title. A month without a dollar rate shows "No rate" instead of numbers. The first column stays in view while the months scroll on a phone.
 */
export function Statement({ summary, currency, lang }: { summary: FinanceSummaryResponse; currency: FinanceCurrency; lang: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { months, groups } = statementOf(summary, lang);
  const amount = (minor: number) => formatPlainAmount(minor, lang);
  const sticky = 'sticky start-0 z-[1]';
  const cell = 'whitespace-nowrap px-3 py-2.5 text-end tnum';
  const head = 'whitespace-nowrap px-3 py-2.5 text-start font-semibold';

  const line = (key: string, label: string, pick: (m: (typeof months)[number]) => number, opts: { strong?: boolean; tone?: string; section?: boolean } = {}) => (
    <tr key={key} className={cx('border-t border-line', opts.strong && 'bg-surface-2 font-bold', opts.tone)}>
      <th scope="row" className={cx(head, sticky, opts.strong ? 'bg-surface-2 font-bold' : 'bg-surface font-normal text-ink-2')}>
        {label}
      </th>
      {months.map((m) => (
        <td key={m.month} className={cx(cell, !m.available && 'text-ink-3')}>
          {m.available ? amount(pick(m)) : '—'}
        </td>
      ))}
    </tr>
  );
  const heading = (label: string) => (
    <tr key={label} className="border-t border-line bg-surface">
      <th scope="colgroup" colSpan={months.length + 1} className={cx(head, 'text-[11.5px] uppercase tracking-[0.06em] text-ink-3')}>
        {label}
      </th>
    </tr>
  );

  return (
    <div data-finance="statement">
      <SectionFold level={3} data={{ root: { 'data-fold': 'finance-statement' } }} bodyClassName="mt-3 border-t border-line pt-4" title={t('console.finance.statement.title')} summary={t('console.finance.statement.summary')} open={open} onOpenChange={setOpen}>
        {months.length === 0 ? (
          <p className="text-[13.5px] text-ink-3">{t('console.finance.statement.none')}</p>
        ) : (
          <div className="-mx-4 overflow-x-auto px-4 sm:-mx-5 sm:px-5" tabIndex={0} role="region" aria-label={t('console.finance.statement.title')}>
            <table className="w-full min-w-[34rem] border-collapse text-[13.5px]">
              <caption className="mb-2 text-start text-[12.5px] text-ink-3">{t('console.finance.statement.caption', { currency })}</caption>
              <thead>
                <tr className="text-ink-3">
                  <th scope="col" className={cx(head, sticky, 'bg-surface')}>
                    {t('console.finance.statement.amounts', { currency })}
                  </th>
                  {months.map((m) => (
                    <th key={m.month} scope="col" className={cx(head, 'text-end')}>
                      {monthLabel(m.month, lang, 'short')}
                      {!m.available && <span className="block text-[11px] font-medium text-warn">{t('console.finance.statement.noRate')}</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="bg-surface">
                {heading(t('console.finance.statement.income'))}
                {PAYMENT_KINDS.map((kind) => line(`i-${kind}`, t(`console.finance.incomeList.kind.${kind}`), (m) => m.income[kind]))}
                {line('i-total', t('console.finance.statement.totalIncome'), (m) => m.incomeTotal, { strong: true })}
                {heading(t('console.finance.statement.expenses'))}
                {groups.map((g) => line(`e-${g.id}`, g.name, (m) => m.expenses.find((e) => e.categoryId === g.id)?.amount ?? 0))}
                {line('e-total', t('console.finance.statement.totalExpenses'), (m) => m.expensesTotal, { strong: true })}
                <tr className="border-t border-line bg-ok-soft font-bold text-ink">
                  <th scope="row" className={cx(head, sticky, 'bg-ok-soft font-bold')}>
                    {t('console.finance.statement.profit')}
                  </th>
                  {months.map((m) => (
                    <td key={m.month} className={cx(cell, m.available && m.profit < 0 && 'text-danger')}>
                      {m.available ? amount(m.profit) : '—'}
                    </td>
                  ))}
                </tr>
                <tr className="border-t border-line">
                  <th scope="row" className={cx(head, sticky, 'bg-surface font-normal text-ink-2')}>
                    {t('console.finance.statement.paying')}
                  </th>
                  {months.map((m) => (
                    <td key={m.month} className={cell}>
                      {formatNumber(m.payingDentists, lang)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </SectionFold>
    </div>
  );
}
