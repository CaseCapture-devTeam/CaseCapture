import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Switch } from '@/ui/primitives';
import { formatNumber, formatPercent } from '../../format';
import { retentionCurve, retentionShare, weekLabel } from '../../insightsLogic';
import { BarChart, type BarItem } from '../../ui/BarChart';
import { HeatGrid } from '../../ui/HeatGrid';
import { FoldIntro, type Sec } from '../common';

/** Of every 100 dentists who joined, how many were still using the app after 1, 2, 4, 8 and 12 weeks; the full week-by-week table is one switch away. */
export function BackBody({ data, lang }: Sec) {
  const { t } = useTranslation();
  const switchId = useId();
  const [table, setTable] = useState(false);
  const { cohorts, weeks } = data.retention;

  const curve: BarItem[] = retentionCurve(cohorts).map((p) => ({ key: `w${p.week}`, label: t('console.insights.fold.back.weeks', { count: p.week, n: formatNumber(p.week, lang) }), value: p.share * 100 }));

  const rows = cohorts.map((c) => ({ key: c.weekStart, label: `${weekLabel(c.weekStart, lang)} · ${formatNumber(c.size, lang)}` }));
  const cols = Array.from({ length: weeks }, (_, k) => ({ key: String(k), label: formatNumber(k, lang) }));
  const values = cohorts.map((c) => c.active);
  const intensity = cohorts.map((c) => c.active.map((a) => retentionShare(a, c.size)));

  return (
    <>
      <FoldIntro description={t('console.insights.fold.back.curveTitle')} scope={<Badge>{t('console.insights.section.scopeWeeks')}</Badge>} />
      {curve.length === 0 ? (
        <p className="m-0 rounded-xl bg-surface-2 px-4 py-6 text-center text-[13.5px] text-ink-3">{t('console.insights.fold.back.summaryNone')}</p>
      ) : (
        <BarChart items={curve} lang={lang} max={100} format={(v) => formatPercent(v, lang)} title={t('console.insights.fold.back.curveTitle')} description={t('console.insights.fold.back.curveDesc')} />
      )}
      <div className="mt-5 inline-flex min-h-11 items-center">
        <Switch id={switchId} checked={table} onChange={setTable} label={t('console.insights.fold.back.showTable')} />
      </div>
      {table && (
        <div className="mt-3">
          <p className="m-0 mb-1 text-[13.5px] leading-relaxed text-ink-3">{t('console.insights.retention.subtitle')}</p>
          <p className="m-0 mb-2 text-[12.5px] font-medium text-ink-3">{t('console.insights.retention.weeksSince')}</p>
          <HeatGrid
            rows={rows}
            cols={cols}
            values={values}
            intensity={intensity}
            cellWidth={44}
            labelWidth={104}
            title={t('console.insights.retention.title')}
            description={t('console.insights.retention.desc')}
            cellText={(r, c) => {
              const share = retentionShare(values[r]?.[c] ?? null, cohorts[r]!.size);
              return share === null ? null : formatPercent(share * 100, lang);
            }}
            describe={(r, c, v) => {
              const cohort = cohorts[r]!;
              const date = weekLabel(cohort.weekStart, lang);
              if (v === null) return t('console.insights.retention.tipFuture', { date, week: formatNumber(c, lang) });
              if (cohort.size === 0) return t('console.insights.retention.tipEmpty', { date });
              return t('console.insights.retention.tip', {
                count: cohort.size,
                n: formatNumber(cohort.size, lang),
                date,
                week: formatNumber(c, lang),
                active: formatNumber(v, lang),
                percent: formatPercent((v / cohort.size) * 100, lang),
              });
            }}
          />
        </div>
      )}
    </>
  );
}
