import { useTranslation } from 'react-i18next';
import { Badge } from '@/ui/primitives';
import { formatNumber } from '../../format';
import { TOP_N } from '../../insightsLogic';
import { clinicTypeLabel, governorateLabel, specialtyLabel } from '../../labels';
import { BarChart, type BarItem } from '../../ui/BarChart';
import { DataTable, type Column } from '../../ui/DataTable';
import { scopeRange, SubHeading, type RangeSec } from '../common';

interface SpecialtyRow {
  specialty: string;
  dentists: number;
  cases: number;
  exports: number;
}

/** The specialties table, where dentists are, and which devices they sign in from. */
export function PlacesBody({ data, lang, rangeText }: RangeSec) {
  const { t } = useTranslation();
  const { items, dentistsWithoutSpecialty } = data.specialties;
  const num = (v: number) => <span className="tnum">{formatNumber(v, lang)}</span>;
  const columns: Column<SpecialtyRow>[] = [
    { id: 'specialty', header: t('console.insights.specialties.specialty'), card: 'title', cell: (r) => <span className="font-semibold text-ink">{specialtyLabel(r.specialty, lang)}</span> },
    { id: 'dentists', header: t('console.insights.specialties.dentists'), align: 'end', cell: (r) => num(r.dentists) },
    { id: 'cases', header: t('console.insights.specialties.cases'), align: 'end', cell: (r) => num(r.cases) },
    { id: 'exports', header: t('console.insights.specialties.exports'), align: 'end', cell: (r) => num(r.exports) },
  ];

  const { governorates, governoratesUnknown, clinicTypes, clinicTypesUnknown } = data.geography;
  const govItems: BarItem[] = governorates.slice(0, TOP_N).map((g) => ({ key: g.code, label: governorateLabel(t, g.code), value: g.dentists }));
  const rest = governorates.slice(TOP_N).reduce((sum, g) => sum + g.dentists, 0);
  if (rest > 0) govItems.push({ key: '_rest', label: t('console.insights.geography.others'), value: rest });
  if (governoratesUnknown > 0) govItems.push({ key: '_unknown', label: t('console.insights.geography.notSaid'), value: governoratesUnknown });
  const clinicItems: BarItem[] = clinicTypes.map((c) => ({ key: c.code, label: clinicTypeLabel(t, c.code), value: c.dentists }));
  if (clinicTypesUnknown > 0) clinicItems.push({ key: '_unknown', label: t('console.insights.geography.notSaid'), value: clinicTypesUnknown });

  const devices: BarItem[] = data.devices.items.map((d) => ({ key: d.type, label: t(`console.insights.devices.${d.type}`), value: d.dentists }));

  return (
    <div className="flex flex-col gap-8">
      <div>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <SubHeading>{t('console.insights.specialties.title')}</SubHeading>
          {scopeRange(t, rangeText, data.range)}
        </div>
        <p className="m-0 mb-3 text-[13px] leading-relaxed text-ink-3">{t('console.insights.specialties.subtitle')}</p>
        <DataTable columns={columns} rows={items} rowKey={(r) => r.specialty} caption={t('console.insights.specialties.caption')} empty={<p className="px-4 py-8 text-center text-[13.5px] text-ink-3">{t('console.insights.specialties.empty')}</p>} />
        {dentistsWithoutSpecialty > 0 && <p className="m-0 mt-3 text-[12.5px] text-ink-3">{t('console.insights.specialties.withoutSpecialty', { count: dentistsWithoutSpecialty, n: formatNumber(dentistsWithoutSpecialty, lang) })}</p>}
      </div>

      <div>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <SubHeading>{t('console.insights.geography.title')}</SubHeading>
          <Badge>{t('console.insights.section.scopeAll')}</Badge>
        </div>
        <p className="m-0 mb-3 text-[13px] leading-relaxed text-ink-3">{t('console.insights.geography.subtitle')}</p>
        <div className="grid gap-8 lg:grid-cols-2">
          <div>
            <SubHeading>{t('console.insights.geography.governorates')}</SubHeading>
            <BarChart items={govItems} lang={lang} title={t('console.insights.geography.governorates')} description={t('console.insights.geography.governoratesDesc')} />
          </div>
          <div>
            <SubHeading>{t('console.insights.geography.clinicTypes')}</SubHeading>
            <BarChart items={clinicItems} lang={lang} color="var(--chart-2)" title={t('console.insights.geography.clinicTypes')} description={t('console.insights.geography.clinicTypesDesc')} />
          </div>
        </div>
      </div>

      <div>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <SubHeading>{t('console.insights.devices.title')}</SubHeading>
          {scopeRange(t, rangeText, data.range)}
        </div>
        <p className="m-0 mb-3 text-[13px] leading-relaxed text-ink-3">{t('console.insights.devices.subtitle')}</p>
        <BarChart items={devices} lang={lang} title={t('console.insights.devices.title')} description={t('console.insights.devices.desc')} />
        <p className="m-0 mt-3 text-[12.5px] text-ink-3">{t('console.insights.devices.total', { count: data.devices.dentists, n: formatNumber(data.devices.dentists, lang) })}</p>
      </div>
    </div>
  );
}
