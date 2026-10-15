import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, LineChart } from 'lucide-react';
import { FINANCE_CURRENCIES, type FinanceCurrency, type FinanceExpenseDto } from '@casecapture/shared';
import { Button, Card, EmptyState, PageHeader, Segmented, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { adminApi, saveBlob } from '../api';
import { useAdmin } from '../access';
import { errorText } from '../errors';
import { formatNumber } from '../format';
import { FINANCE_RANGES, formatMoney, latestMonths, loadCurrency, parseFinanceRange, saveCurrency, type ExpenseForm } from '../financeLogic';
import { ExpenseDialog } from '../finance/ExpenseDialog';
import { ExpenseList } from '../finance/ExpenseList';
import { Figures } from '../finance/Figures';
import { IncomeList, MoneyList } from '../finance/Lists';
import { MonthChart } from '../finance/MonthChart';
import { PriceHelper } from '../finance/PriceHelper';
import { NoRateCallout, RateLine } from '../finance/RateParts';
import { Statement } from '../finance/Statement';
import { Tiles } from '../finance/Tiles';
import { Section } from '../ui/Section';
import { DecisionsTab } from '../finance/smart/DecisionsTab';
import { EconomicsTab } from '../finance/smart/EconomicsTab';
import { ForecastTab } from '../finance/smart/ForecastTab';
import { GoalsTab } from '../finance/smart/GoalsTab';
import type { PriceReal } from '../priceHelper';
import { Callout, ErrorState, LoadingBlock, NoAccess } from '../ui/States';
import { useLoader } from '../ui/hooks';
import { useUrlState } from '../ui/useUrlState';

const CSV_NAME = 'casecapture-finance.csv';

/**
 * Owner Console "Finance" (owner only), read top to bottom: this month's four numbers, the last months in a chart, where the money came from and
 * went, your expenses, what one dentist brings and costs, a price helper, the month-by-month statement, and a download for Excel.
 * Money arrives from the server in minor units and is written by the console's money helpers.
 */
export default function FinancePage() {
  const role = useAdmin((s) => s.me?.role);
  // The server refuses everybody else too; this keeps a manager who types the address from seeing a page that can only fail.
  if (role !== 'owner') return <NoAccess />;
  return <FinanceBody />;
}

const TABS = ['overview', 'decisions', 'economics', 'forecast', 'goals'] as const;
type Tab = (typeof TABS)[number];
const parseTab = (v: string): Tab => ((TABS as readonly string[]).includes(v) ? (v as Tab) : 'overview');

/** What is really saved in Settings (the price per case and the plan the most dentists have), for the price helper to start from. Null when it could not be read. */
function realFrom(facts: { prices: { pricePerCase: number }; plans: { nameEn: string; nameAr: string; priceMonthly: number; casesPerMonth: number | null; subscribers: number; active: boolean }[] } | null): PriceReal | null {
  if (!facts) return null;
  const main = [...facts.plans].filter((p) => p.active).sort((a, b) => b.subscribers - a.subscribers)[0] ?? null;
  return { pricePerCase: facts.prices.pricePerCase, plan: main ? { nameEn: main.nameEn, nameAr: main.nameAr, priceMonthly: main.priceMonthly, casesPerMonth: main.casesPerMonth } : null };
}

function FinanceBody() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [f, patch] = useUrlState({ months: '6', tab: 'overview' });
  const tab = parseTab(f.tab);
  const months = parseFinanceRange(f.months);
  const [currency, setCurrency] = useState<FinanceCurrency>(loadCurrency);
  // One clock for the whole page: every panel reads "now" from here, so what they say always agrees.
  const [now] = useState(() => Date.now());

  const chooseCurrency = (c: FinanceCurrency) => {
    setCurrency(c);
    saveCurrency(c);
  };

  const header = (
    <PageHeader
      title={t('console.finance.title')}
      subtitle={t('console.finance.subtitle')}
      actions={
        <>
          <div role="group" aria-label={t('console.finance.currencyLabel')}>
            <Segmented size="md" value={currency} onChange={chooseCurrency} options={FINANCE_CURRENCIES.map((c) => ({ value: c, label: c }))} />
          </div>
          {tab === 'overview' && (
            <div role="group" aria-label={t('console.finance.rangeLabel')}>
              <Segmented
                size="md"
                value={String(months)}
                onChange={(v) => patch({ months: v })}
                options={FINANCE_RANGES.map((r) => ({ value: String(r), label: t('console.finance.range', { count: r, n: formatNumber(r, lang) }) }))}
              />
            </div>
          )}
        </>
      }
    />
  );

  return (
    <div className="flex flex-col gap-6">
      {header}
      <div role="group" aria-label={t('console.finance.smart.tabsLabel')} className="no-scrollbar -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0" data-finance="tabs">
        <Segmented size="lg" value={tab} onChange={(v) => patch({ tab: v })} options={TABS.map((x) => ({ value: x, label: t(`console.finance.smart.tabs.${x}`) }))} className="flex-nowrap" />
      </div>
      {tab === 'overview' && <Overview currency={currency} months={months} lang={lang} />}
      {tab === 'decisions' && <DecisionsTab now={now} onGoTab={(x) => patch({ tab: x })} />}
      {tab === 'economics' && <EconomicsTab currency={currency} now={now} />}
      {tab === 'forecast' && <ForecastTab currency={currency} now={now} onGoApprovals={() => patch({ tab: 'decisions' })} />}
      {tab === 'goals' && <GoalsTab currency={currency} now={now} />}
    </div>
  );
}

/** The page as it always was: this month's numbers, the chart, where the money came from and went, the expenses, the figures, the price helper, the statement and the download. */
function Overview({ currency, months, lang }: { currency: FinanceCurrency; months: number; lang: string }) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<{ editing: FinanceExpenseDto | null; preset: Partial<ExpenseForm> | null } | null>(null);
  const [downloading, setDownloading] = useState(false);

  const summary = useLoader(() => adminApi.finance.summary(months, currency), [months, currency]);
  const expenses = useLoader(async () => (await adminApi.finance.expenses()).expenses, []);
  // What is saved in Settings right now: the price helper starts from it (not from a made-up price). If it cannot be read the helper says so.
  const facts = useLoader(() => adminApi.finance.facts(), []);
  const real = useMemo(() => realFrom(facts.data), [facts.data]);
  const { data, error, loading } = summary;
  const reloadAll = () => {
    void summary.reload();
    void expenses.reload();
  };

  const download = async () => {
    setDownloading(true);
    try {
      saveBlob(await adminApi.finance.exportCsv(months, currency), CSV_NAME);
      toast(t('console.finance.download.done'), { tone: 'ok' });
    } catch (e) {
      toast(`${t('console.finance.download.failed')} ${errorText(t, e)}`, { tone: 'error' });
    } finally {
      setDownloading(false);
    }
  };
  let body;
  if (error && !data) body = <ErrorState error={error} onRetry={() => void summary.reload()} />;
  else if (!data) body = <LoadingBlock rows={4} />;
  else {
    const { latest } = latestMonths(data);
    const missing = data.months.find((m) => !m.available);
    const skipped = data.months.reduce((sum, m) => sum + m.skippedExpenses, 0);
    const nothing = data.months.every((m) => !m.available || (m.incomeTotal === 0 && m.expensesTotal === 0));
    const chartTitle = t('console.finance.chart.title', { count: data.months.length, n: formatNumber(data.months.length, lang) });
    body = (
      <div className={cx('flex flex-col gap-6 transition-opacity duration-150', loading && 'opacity-60')} aria-busy={loading || undefined}>
        {error ? (
          <Callout tone="danger">
            {errorText(t, error)}{' '}
            <button type="button" className="font-bold underline" onClick={() => void summary.reload()}>
              {t('common.retry')}
            </button>
          </Callout>
        ) : null}

        {latest && <RateLine rate={latest.rate ?? data.latestRate} month={latest.month} onSaved={reloadAll} />}
        {currency === 'USD' && missing && <NoRateCallout month={missing.month} onSaved={reloadAll} />}
        {currency === 'EGP' && skipped > 0 && <Callout tone="warn">{t('console.finance.skipped', { amount: formatMoney(skipped, 'USD', lang) })}</Callout>}

        <Tiles summary={data} currency={currency} lang={lang} />

        <Section id="finance-chart" title={chartTitle} description={t('console.finance.chart.subtitle', { currency })}>
          {nothing ? (
            <EmptyState icon={<LineChart className="size-6" aria-hidden />} title={t('console.finance.chart.empty')} />
          ) : (
            <MonthChart months={data.months} currency={currency} lang={lang} />
          )}
        </Section>

        {latest && (
          <div className="grid gap-6 lg:grid-cols-2">
            <IncomeList month={latest} currency={currency} lang={lang} />
            <MoneyList month={latest} categories={data.categories} currency={currency} lang={lang} onAdd={() => setDialog({ editing: null, preset: null })} />
          </div>
        )}

        <ExpenseList
          expenses={expenses.data}
          loading={expenses.loading}
          error={expenses.error}
          categories={data.categories}
          lang={lang}
          onRetry={() => void expenses.reload()}
          onEdit={(e) => setDialog({ editing: e, preset: null })}
          onInvoice={(e) => setDialog({ editing: null, preset: { category: e.category, kind: 'once', startsOn: e.startsOn, currency: e.currency } })}
          onChanged={reloadAll}
        />

        {latest && <Figures month={latest} currency={currency} lang={lang} />}
        {latest && <PriceHelper key={`${latest.month}-${currency}-${latest.incomeTotal}-${latest.expensesTotal}-${latest.payingDentists}-${real?.pricePerCase ?? 'x'}`} month={latest} currency={currency} lang={lang} real={real} />}

        <Statement summary={data} currency={currency} lang={lang} />

        <Card className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4 sm:px-5" data-finance="download">
          <Button variant="secondary" className="min-h-11" loading={downloading} icon={<Download className="size-4" aria-hidden />} onClick={() => void download()}>
            {downloading ? t('console.finance.download.busy') : t('console.finance.download.button')}
          </Button>
          <p className="m-0 min-w-0 flex-1 basis-60 text-[13px] text-ink-3">{t('console.finance.download.note')}</p>
        </Card>

        <p className="m-0 text-[13px] leading-relaxed text-ink-3" data-finance="footer">
          {t('console.finance.footer')}
        </p>
      </div>
    );
  }

  return (
    <>
      {body}
      <ExpenseDialog
        open={dialog !== null}
        onClose={() => setDialog(null)}
        editing={dialog?.editing ?? null}
        preset={dialog?.preset ?? null}
        categories={data?.categories ?? []}
        defaultCurrency={currency}
        onSaved={reloadAll}
        onCategoryAdded={() => void summary.reload()}
      />
    </>
  );
}
