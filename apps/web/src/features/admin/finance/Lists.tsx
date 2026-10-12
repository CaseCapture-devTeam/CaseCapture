import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { PAYMENT_KINDS, type FinanceCategoryDto, type FinanceCurrency, type FinanceMonthDto } from '@casecapture/shared';
import { Button } from '@/ui/primitives';
import { expenseRows, formatMoney, monthLabel } from '../financeLogic';
import { BarChart } from '../ui/BarChart';
import { Section } from '../ui/Section';

function Total({ label, value }: { label: string; value: string }) {
  return (
    <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3 text-[14px]">
      <span className="font-semibold text-ink-2">{label}</span>
      <span className="font-bold text-ink tnum">{value}</span>
    </div>
  );
}

const Empty = ({ children }: { children: string }) => <p className="rounded-xl bg-surface-2 px-4 py-6 text-center text-[13.5px] text-ink-3">{children}</p>;

/** Where the income of the newest month came from, in plain words: plans, extra-case packs, wallet top-ups. */
export function IncomeList({ month, currency, lang }: { month: FinanceMonthDto; currency: FinanceCurrency; lang: string }) {
  const { t } = useTranslation();
  const label = monthLabel(month.month, lang, 'long');
  const money = (v: number) => formatMoney(v, currency, lang);
  const items = PAYMENT_KINDS.map((kind) => ({ key: kind, label: t(`console.finance.incomeList.kind.${kind}`), value: month.income[kind] })).sort((a, b) => b.value - a.value);
  const title = t('console.finance.incomeList.title');
  return (
    <Section title={title} description={t('console.finance.incomeList.subtitle', { month: label })} className="h-full" bodyClassName="flex flex-col">
      <div data-finance="income-list">
        {month.available && month.incomeTotal > 0 ? (
          <>
            <BarChart items={items} title={title} lang={lang} format={money} />
            <Total label={t('console.finance.incomeList.total')} value={money(month.incomeTotal)} />
          </>
        ) : (
          <Empty>{t('console.finance.incomeList.empty', { month: label })}</Empty>
        )}
      </div>
    </Section>
  );
}

/** Where the money of the newest month went, by expense group, with the "Add expense" button. */
export function MoneyList({
  month,
  categories,
  currency,
  lang,
  onAdd,
}: {
  month: FinanceMonthDto;
  categories: FinanceCategoryDto[];
  currency: FinanceCurrency;
  lang: string;
  onAdd: () => void;
}) {
  const { t } = useTranslation();
  const label = monthLabel(month.month, lang, 'long');
  const money = (v: number) => formatMoney(v, currency, lang);
  const rows = expenseRows(month, categories, lang);
  const title = t('console.finance.moneyList.title');
  return (
    <Section
      title={title}
      description={t('console.finance.moneyList.subtitle', { month: label })}
      className="h-full"
      actions={
        <Button variant="primary" className="min-h-11" icon={<Plus className="size-4" aria-hidden />} onClick={onAdd}>
          {t('console.finance.moneyList.add')}
        </Button>
      }
    >
      <div data-finance="money-list">
        {month.available && month.expensesTotal > 0 ? (
          <>
            <BarChart items={rows.map((r) => ({ key: r.id, label: r.name, value: r.amount }))} title={title} lang={lang} format={money} color="var(--chart-3)" />
            <Total label={t('console.finance.moneyList.total')} value={money(month.expensesTotal)} />
          </>
        ) : (
          <Empty>{t('console.finance.moneyList.empty', { month: label })}</Empty>
        )}
      </div>
    </Section>
  );
}
