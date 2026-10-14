import { useTranslation } from 'react-i18next';
import { LineChart } from 'lucide-react';
import type { FinanceCurrency, FinanceFactsResponse, FinanceSummaryResponse } from '@casecapture/shared';
import { Badge, EmptyState } from '@/ui/primitives';
import { adminApi } from '../../api';
import { formatMoney, monthLabel } from '../../financeLogic';
import { unitEconomics, type UnitEconomics } from '../../financeSmart';
import { formatNumber } from '../../format';
import { Section } from '../../ui/Section';
import { Callout, ErrorState, LoadingBlock } from '../../ui/States';
import { useLoader } from '../../ui/hooks';
import { InfoTile } from './common';

const pct = (change: number, lang: string): string => `${change >= 0 ? '+' : '−'}${formatNumber(Math.round(Math.abs(change) * 100), lang)}%`;

/** The eight tiles of what one dentist brings, costs and is worth. Every tile has its plain line and its formula behind an "i"; one that cannot be known says why instead of a number. */
export function EconomicsTiles({ econ, currency, lang }: { econ: UnitEconomics; currency: FinanceCurrency; lang: string }) {
  const { t } = useTranslation();
  const k = (key: string, vars?: Record<string, unknown>) => t(`console.finance.smart.econ.${key}`, vars);
  const money = (v: number) => formatMoney(v, currency, lang);
  const n1 = (v: number) => new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(v);
  const month = monthLabel(econ.month, lang, 'long');
  const dash = '—';
  const stay = econ.stay;
  const few = k('stayFew', { n: formatNumber(stay.months, lang) });

  const costChange = econ.costPerActive?.previous ? (econ.costPerActive.value - econ.costPerActive.previous) / econ.costPerActive.previous : null;
  const cacChange = econ.cac?.previous ? (econ.cac.value - econ.cac.previous) / econ.cac.previous : null;

  return (
    <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 min-[520px]:grid-cols-2 lg:grid-cols-4">
      <InfoTile
        id="income"
        label={k('income.label')}
        value={econ.incomePerPayer ? money(econ.incomePerPayer.value) : dash}
        unit={k('income.unit')}
        hint={econ.incomePerPayer ? k('income.hint', { count: econ.incomePerPayer.payers, n: formatNumber(econ.incomePerPayer.payers, lang) }) : k('income.none', { month })}
        plain={k('income.plain')}
        formula={k('income.formula')}
        openByDefault
      />
      <InfoTile
        id="costActive"
        label={k('costActive.label')}
        value={econ.costPerActive ? formatMoney(econ.costPerActive.value, currency, lang) : dash}
        unit={k('costActive.unit')}
        hint={
          !econ.costPerActive
            ? k('costActive.none', { month })
            : econ.costPerActive.previous && costChange !== null
              ? k('costActive.hint', { change: pct(costChange, lang), previous: money(econ.costPerActive.previous) })
              : k('costActive.hintNoPrev', { server: money(econ.costPerActive.server), n: formatNumber(econ.costPerActive.active, lang) })
        }
        tone={costChange !== null && costChange > 0.15 ? 'warn' : undefined}
        plain={k('costActive.plain')}
        formula={k('costActive.formula')}
      />
      <InfoTile
        id="margin"
        label={k('margin.label')}
        value={econ.gross ? k('margin.value', { n: formatNumber(Math.round(econ.gross.per100), lang) }) : dash}
        unit={k('margin.unit')}
        hint={econ.gross ? k('margin.hint', { server: money(econ.gross.server), fees: money(econ.gross.fees), income: money(econ.gross.income) }) : k('margin.none', { month })}
        plain={k('margin.plain')}
        formula={k('margin.formula')}
      />
      <InfoTile
        id="stay"
        label={k('stay.label')}
        value={stay.ok && stay.stayMonths !== null ? n1(stay.stayMonths) : dash}
        unit={k('stay.unit')}
        hint={!stay.ok ? few : stay.leaveRate === null || stay.stayMonths === null ? k('stayNobody', { n: formatNumber(stay.months, lang) }) : k('stay.hint', { n: formatNumber(Math.round(stay.leaveRate * 1000) / 10, lang) })}
        plain={k('stay.plain')}
        formula={k('stay.formula')}
      />
      <InfoTile
        id="ltv"
        label={k('ltv.label')}
        value={econ.ltv ? money(econ.ltv.value) : dash}
        unit={k('ltv.unit')}
        hint={econ.ltv ? k('ltv.hint') : !stay.ok ? few : k('ltv.none')}
        plain={k('ltv.plain')}
        formula={k('ltv.formula')}
      />
      <InfoTile
        id="cac"
        label={k('cac.label')}
        value={econ.cac ? money(econ.cac.value) : dash}
        unit={k('cac.unit')}
        hint={
          !econ.cac
            ? k('cac.none', { month })
            : econ.cac.previous && cacChange !== null
              ? k('cac.hint', { marketing: money(econ.cac.marketing), count: econ.cac.newPayers, n: formatNumber(econ.cac.newPayers, lang), previous: money(econ.cac.previous) })
              : k('cac.hintNoPrev', { marketing: money(econ.cac.marketing), count: econ.cac.newPayers, n: formatNumber(econ.cac.newPayers, lang) })
        }
        tone={cacChange !== null && cacChange > 0.15 ? 'warn' : undefined}
        plain={k('cac.plain')}
        formula={k('cac.formula')}
        openByDefault
      />
      <InfoTile
        id="ratio"
        label={k('ratio.label')}
        value={econ.ratio !== null ? `${n1(econ.ratio)} : 1` : dash}
        unit={k('ratio.unit')}
        hint={econ.ratio === null ? (!stay.ok ? few : k('ratio.none')) : econ.ratio >= 3 ? k('ratio.good') : k('ratio.low')}
        tone={econ.ratio === null ? undefined : econ.ratio >= 3 ? 'ok' : 'warn'}
        plain={k('ratio.plain')}
        formula={k('ratio.formula')}
      />
      <InfoTile
        id="payback"
        label={k('payback.label')}
        value={econ.payback !== null ? n1(econ.payback) : dash}
        unit={k('payback.unit')}
        hint={econ.payback === null ? (econ.cac ? k('payback.none') : k('payback.noCac')) : econ.payback < 6 ? k('payback.good') : k('payback.slow')}
        tone={econ.payback === null ? undefined : econ.payback < 6 ? 'ok' : 'warn'}
        plain={k('payback.plain')}
        formula={k('payback.formula')}
      />
    </ul>
  );
}

export function EconomicsTab({ currency, now }: { currency: FinanceCurrency; now: number }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const summary = useLoader<FinanceSummaryResponse>(() => adminApi.finance.summary(12, currency), [currency]);
  const facts = useLoader<FinanceFactsResponse>(() => adminApi.finance.facts(), []);
  if ((summary.error && !summary.data) || (facts.error && !facts.data)) {
    return (
      <ErrorState
        error={summary.error ?? facts.error}
        onRetry={() => {
          void summary.reload();
          void facts.reload();
        }}
      />
    );
  }
  if (!summary.data || !facts.data) return <LoadingBlock rows={4} />;
  const econ = unitEconomics(summary.data, facts.data, now);
  return (
    <Section
      id="finance-economics"
      title={t('console.finance.smart.econ.title')}
      description={t('console.finance.smart.econ.subtitle')}
      actions={econ ? <Badge tone="accent">{monthLabel(econ.month, lang, 'longYear')}</Badge> : undefined}
    >
      {!econ ? (
        <EmptyState icon={<LineChart className="size-6" aria-hidden />} title={t('console.finance.smart.econ.empty')} body={t('console.finance.smart.econ.emptyBody')} />
      ) : (
        <div className="flex flex-col gap-3">
          {econ.partial && <Callout tone="warn">{t('console.finance.smart.econ.partial')}</Callout>}
          <EconomicsTiles econ={econ} currency={currency} lang={lang} />
        </div>
      )}
    </Section>
  );
}
