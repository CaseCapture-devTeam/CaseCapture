import { useTranslation } from 'react-i18next';
import { Badge } from '@/ui/primitives';
import { formatEgp } from '../../format';
import { monthLabel, piastersToPounds } from '../../insightsLogic';
import { KpiCard } from '../../ui/KpiCard';
import { TrendChart, type TrendPoint } from '../../ui/TrendChart';
import { FoldIntro, type Sec } from '../common';

const compact = (n: number, lang: string) => new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

/** Approved payments by month, split into plans, top-ups and packs. */
export function MoneyBody({ data, lang }: Sec) {
  const { t } = useTranslation();
  const { months, totals } = data.revenue;
  const points: TrendPoint[] = months.map((m) => ({ date: `${m.month}-01`, plan: piastersToPounds(m.plan), topup: piastersToPounds(m.topup), pack: piastersToPounds(m.pack) }));
  return (
    <>
      <FoldIntro description={t('console.insights.revenue.subtitle')} scope={<Badge>{t('console.insights.section.scopeMonths')}</Badge>} />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label={t('console.insights.revenue.total')} value={formatEgp(totals.total, lang)} tone="accent" />
        <KpiCard label={t('console.insights.revenue.plan')} value={formatEgp(totals.plan, lang)} />
        <KpiCard label={t('console.insights.revenue.topup')} value={formatEgp(totals.topup, lang)} />
        <KpiCard label={t('console.insights.revenue.pack')} value={formatEgp(totals.pack, lang)} />
      </div>
      <TrendChart
        lang={lang}
        data={points}
        title={t('console.insights.revenue.title')}
        description={t('console.insights.revenue.desc')}
        formatValue={(v) => formatEgp(Math.round(v * 100), lang)}
        formatTick={(v) => compact(v, lang)}
        formatLabel={(d) => monthLabel(d.slice(0, 7), lang)}
        series={[
          { key: 'plan', label: t('console.insights.revenue.plan'), color: 'var(--chart-1)', area: true },
          { key: 'topup', label: t('console.insights.revenue.topup'), color: 'var(--chart-2)', dashed: true },
          { key: 'pack', label: t('console.insights.revenue.pack'), color: 'var(--chart-3)', dash: '2 3' },
        ]}
      />
    </>
  );
}
