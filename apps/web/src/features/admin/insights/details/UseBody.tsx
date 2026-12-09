import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch } from '@/ui/primitives';
import { formatNumber } from '../../format';
import { TOP_FEATURES, isUnusedFeature, topFeaturesByUses } from '../../insightsLogic';
import { sortRows, type SortState } from '../../tableLogic';
import { BarChart, type BarItem } from '../../ui/BarChart';
import { ChangeBadge } from '../../ui/ChangeBadge';
import { DataTable, type Column } from '../../ui/DataTable';
import { scopeRange, SubHeading, type RangeSec } from '../common';

interface AdoptionRow {
  feature: string;
  label: string;
  dentists: number;
  uses: number;
  prevDentists: number;
  prevUses: number;
}

/** How exports are saved, the most used features, and every feature with how it changed against the range before. */
export function UseBody({ data, lang, rangeText }: RangeSec) {
  const { t } = useTranslation();
  const [showUnused, setShowUnused] = useState(false);
  const [sort, setSort] = useState<SortState | null>({ id: 'dentists', dir: 'desc' });
  const n = (v: number) => formatNumber(v, lang);

  const formats: BarItem[] = data.formats.map((f) => ({ key: f.format, label: t(`console.insights.formats.${f.format}`), value: f.exports }));

  const all: AdoptionRow[] = data.featureAdoption.items.map((f) => ({ ...f, label: t(`console.insights.features.${f.feature}`) }));
  const unused = data.featureAdoption.items.filter(isUnusedFeature).length;
  const visible = showUnused ? all : all.filter((r) => !isUnusedFeature(r));
  const rows = sortRows(visible, sort, (r, id) => (id === 'feature' ? r.label : id === 'uses' ? r.uses : r.dentists), lang);
  const top: BarItem[] = topFeaturesByUses([...all], TOP_FEATURES).map((r) => ({ key: r.feature, label: r.label, value: r.uses, hint: t('console.insights.unit.dentists', { count: r.dentists, n: n(r.dentists) }) }));

  const cell = (value: number, was: number) => (
    <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
      <span className="tnum">{n(value)}</span>
      <ChangeBadge current={value} previous={was} lang={lang} />
    </span>
  );
  const columns: Column<AdoptionRow>[] = [
    { id: 'feature', header: t('console.insights.adoption.feature'), card: 'title', sortable: true, cell: (r) => <span className="font-semibold text-ink">{r.label}</span> },
    { id: 'dentists', header: t('console.insights.adoption.dentists'), align: 'end', sortable: true, firstSort: 'desc', cell: (r) => cell(r.dentists, r.prevDentists) },
    { id: 'uses', header: t('console.insights.adoption.uses'), align: 'end', sortable: true, firstSort: 'desc', cell: (r) => cell(r.uses, r.prevUses) },
  ];
  const topTitle = t('console.insights.adoption.topTitle', { count: TOP_FEATURES, n: n(TOP_FEATURES) });

  return (
    <div className="flex flex-col gap-8">
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <SubHeading>{t('console.insights.formats.title')}</SubHeading>
          {scopeRange(t, rangeText, data.range)}
        </div>
        <p className="m-0 mb-3 text-[13px] leading-relaxed text-ink-3">{t('console.insights.formats.subtitle')}</p>
        <BarChart items={formats} lang={lang} title={t('console.insights.formats.title')} description={t('console.insights.formats.desc')} />
      </div>
      <div>
        <SubHeading>{topTitle}</SubHeading>
        <BarChart items={top} lang={lang} color="var(--chart-2)" title={topTitle} description={t('console.insights.adoption.desc')} />
      </div>
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <SubHeading>{t('console.insights.adoption.title')}</SubHeading>
          {unused > 0 && (
            <span className="inline-flex min-h-11 items-center">
              <Switch id="insights-show-unused" checked={showUnused} onChange={setShowUnused} label={t('console.insights.adoption.showUnused', { count: unused, n: n(unused) })} />
            </span>
          )}
        </div>
        <p className="m-0 mb-3 text-[13px] leading-relaxed text-ink-3">{t('console.insights.adoption.subtitle')}</p>
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(r) => r.feature}
          caption={t('console.insights.adoption.caption')}
          sort={sort}
          onSort={setSort}
          empty={<p className="px-4 py-8 text-center text-[13.5px] text-ink-3">{t('console.insights.adoption.empty')}</p>}
        />
        <p className="m-0 mt-3 text-[12.5px] text-ink-3">{t('console.insights.adoption.note', { range: rangeText(data.range) })}</p>
      </div>
    </div>
  );
}
