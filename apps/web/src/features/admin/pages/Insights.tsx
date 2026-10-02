import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { BarChart3, RefreshCw } from 'lucide-react';
import { OPPORTUNITY_IDS, type AdminInsightsResponse, type InsightRange, type OpportunityId } from '@casecapture/shared';
import { Badge, Button, Card, EmptyState, PageHeader, Segmented, cx } from '@/ui/primitives';
import { adminApi } from '../api';
import { useAdmin } from '../access';
import { errorText } from '../errors';
import { formatEgp, formatNumber, formatPercent } from '../format';
import { clinicTypeLabel, governorateLabel, specialtyLabel } from '../labels';
import {
  OPPORTUNITY_LIST_LINKS,
  OPPORTUNITY_MESSAGING_ENABLED,
  TOP_N,
  busiest,
  hourRange,
  isWhatsappOnlyOpportunity,
  messagingLink,
  minutesAgo,
  monthLabel,
  parseRange,
  piastersToPounds,
  retentionShare,
  weekLabel,
  weekdayNames,
} from '../insightsLogic';
import { BarChart, type BarItem } from '../ui/BarChart';
import { DataTable, type Column } from '../ui/DataTable';
import { FunnelChart } from '../ui/FunnelChart';
import { HeatGrid } from '../ui/HeatGrid';
import { KpiCard } from '../ui/KpiCard';
import { Section } from '../ui/Section';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { TrendChart, type TrendPoint } from '../ui/TrendChart';
import { useLoader } from '../ui/hooks';
import { useUrlState } from '../ui/useUrlState';

type Insights = AdminInsightsResponse;

/** Owner Console "Insights": opportunities first, then the funnel, money, retention and how the product is used. */
export default function InsightsPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const permissions = useAdmin((s) => s.me?.permissions ?? []);
  const [f, patch] = useUrlState({ range: '30' });
  const range: InsightRange = parseRange(f.range);
  const force = useRef(false);

  const { data, error, loading, reload } = useLoader(() => {
    const refresh = force.current;
    force.current = false;
    return adminApi.insights(range, refresh);
  }, [range]);

  // "Updated N min ago" keeps counting without asking the server again.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const refresh = () => {
    force.current = true;
    setNow(Date.now());
    void reload();
  };

  const n = (v: number) => formatNumber(v, lang);
  const rangeText = (r: number) => t('console.insights.range', { count: r, n: n(r) });
  const stale = !!data && data.range !== range;
  const minutes = data ? minutesAgo(data.computedAt, now) : 0;

  const header = (
    <PageHeader
      title={t('console.insights.title')}
      subtitle={t('console.insights.subtitle')}
      actions={
        <>
          <Segmented
            size="md"
            value={String(range)}
            onChange={(v) => patch({ range: v })}
            options={[30, 90, 365].map((r) => ({ value: String(r), label: rangeText(r) }))}
            className="max-w-full"
          />
          {data && (
            <span role="status" aria-live="polite" className="text-[13px] text-ink-3">
              {loading ? t('console.insights.refreshing') : minutes < 1 ? t('console.insights.updatedNow') : t('console.insights.updated', { count: minutes, n: n(minutes) })}
            </span>
          )}
          <Button variant="secondary" className="min-h-11" loading={loading && !!data} icon={<RefreshCw className="size-4" aria-hidden />} onClick={refresh}>
            {t('console.refresh')}
          </Button>
        </>
      }
    />
  );

  let body;
  if (error && !data) body = <ErrorState error={error} onRetry={() => void reload()} />;
  else if (!data) body = <LoadingBlock rows={4} />;
  else if (data.totals.dentists === 0) {
    body = (
      <Card>
        <EmptyState icon={<BarChart3 className="size-6" aria-hidden />} title={t('console.insights.empty.title')} body={t('console.insights.empty.body')} />
      </Card>
    );
  } else {
    body = (
      <div className={cx('flex flex-col gap-6 transition-opacity duration-150', stale && 'opacity-60')} aria-busy={stale || undefined}>
        {error !== null && error !== undefined ? (
          <Callout tone="danger">
            {errorText(t, error)}{' '}
            <button type="button" className="font-bold underline" onClick={() => void reload()}>
              {t('common.retry')}
            </button>
          </Callout>
        ) : null}
        <Opportunities data={data} permissions={permissions} lang={lang} />
        <FunnelSection data={data} lang={lang} rangeText={rangeText} />
        <RevenueSection data={data} lang={lang} />
        <RetentionSection data={data} lang={lang} />
        <SpecialtiesSection data={data} lang={lang} rangeText={rangeText} />
        <div className="grid gap-6 lg:grid-cols-2">
          <FormatsSection data={data} lang={lang} rangeText={rangeText} />
          <FeaturesSection data={data} lang={lang} rangeText={rangeText} />
        </div>
        <HoursSection data={data} lang={lang} rangeText={rangeText} />
        <GeographySection data={data} lang={lang} />
        <DevicesSection data={data} lang={lang} rangeText={rangeText} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {header}
      {body}
    </div>
  );
}

type Sec = { data: Insights; lang: string };
type RangeSec = Sec & { rangeText: (r: number) => string };

const scopeRange = (t: TFunction, rangeText: (r: number) => string, range: number) => <Badge>{t('console.insights.section.scopeRange', { range: rangeText(range) })}</Badge>;

/* ------------------------------ opportunities ------------------------------ */

function Opportunities({ data, permissions, lang }: Sec & { permissions: readonly string[] }) {
  const { t } = useTranslation();
  const counts = new Map(data.opportunities.map((o) => [o.id, o.count]));
  return (
    <Section title={t('console.insights.opp.title')} description={t('console.insights.opp.subtitle')} actions={<Badge>{t('console.insights.section.scopeNow')}</Badge>}>
      <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3">
        {OPPORTUNITY_IDS.map((id) => (
          <OpportunityCard key={id} id={id} count={counts.get(id) ?? 0} permissions={permissions} lang={lang} />
        ))}
      </ul>
    </Section>
  );
}

const linkBtn = 'inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-[14px] font-semibold transition-colors duration-150';

function OpportunityCard({ id, count, permissions, lang }: { id: OpportunityId; count: number; permissions: readonly string[]; lang: string }) {
  const { t } = useTranslation();
  const hintId = `opp-${id}-soon`;
  const list = OPPORTUNITY_LIST_LINKS[id];
  const canList = !!list && permissions.includes(list.permission);
  const whatsappOnly = isWhatsappOnlyOpportunity(id);
  const canMessage = OPPORTUNITY_MESSAGING_ENABLED && permissions.includes('messaging.send') && (!whatsappOnly || permissions.includes('users.view')) && count > 0;
  return (
    <li className="flex flex-col rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5" data-opportunity={id}>
      <h3 className="text-[14.5px] font-semibold text-ink">{t(`console.insights.opp.${id}.title`)}</h3>
      <p className="mt-2 text-[26px] font-bold leading-tight tracking-[-0.02em] text-ink tnum">{t('console.insights.unit.dentists', { count, n: formatNumber(count, lang) })}</p>
      <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-3">{count === 0 ? t('console.insights.opp.none') : t(`console.insights.opp.${id}.hint`)}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {canMessage ? (
          <Link to={messagingLink(id)} className={cx(linkBtn, 'bg-accent text-on-accent hover:bg-accent-hover')}>
            {whatsappOnly ? t('console.insights.opp.whatsapp') : t('console.insights.opp.message')}
          </Link>
        ) : !OPPORTUNITY_MESSAGING_ENABLED ? (
          <>
            <Button variant="secondary" disabled className="min-h-11" aria-describedby={hintId}>
              {t('console.insights.opp.message')}
            </Button>
            <span id={hintId} className="text-[12.5px] font-medium text-ink-3" title={t('console.insights.opp.soonHint')}>
              {t('console.insights.opp.soon')}
            </span>
          </>
        ) : null}
        {canList && list && count > 0 && (
          <Link to={list.to} className={cx(linkBtn, 'border border-line text-ink hover:bg-surface-2')}>
            {t('console.insights.opp.seeList')}
          </Link>
        )}
      </div>
    </li>
  );
}

/* ------------------------------ funnel ------------------------------ */

function FunnelSection({ data, lang, rangeText }: RangeSec) {
  const { t } = useTranslation();
  const steps = data.funnel.steps.map((s) => ({ key: s.id, label: t(`console.insights.funnel.${s.id}`), count: s.count, ofPrevious: s.ofPrevious, ofStart: s.ofRegistered }));
  return (
    <Section title={t('console.insights.funnel.title')} description={t('console.insights.funnel.subtitle')} actions={scopeRange(t, rangeText, data.range)}>
      <FunnelChart steps={steps} lang={lang} title={t('console.insights.funnel.title')} description={t('console.insights.funnel.desc')} className="max-w-2xl" />
    </Section>
  );
}

/* ------------------------------ revenue ------------------------------ */

const compact = (n: number, lang: string) => new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

function RevenueSection({ data, lang }: Sec) {
  const { t } = useTranslation();
  const { months, totals } = data.revenue;
  const points: TrendPoint[] = months.map((m) => ({ date: `${m.month}-01`, plan: piastersToPounds(m.plan), topup: piastersToPounds(m.topup), pack: piastersToPounds(m.pack) }));
  return (
    <Section title={t('console.insights.revenue.title')} description={t('console.insights.revenue.subtitle')} actions={<Badge>{t('console.insights.section.scopeMonths')}</Badge>}>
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
    </Section>
  );
}

/* ------------------------------ retention ------------------------------ */

function RetentionSection({ data, lang }: Sec) {
  const { t } = useTranslation();
  const { cohorts, weeks } = data.retention;
  const rows = cohorts.map((c) => ({ key: c.weekStart, label: `${weekLabel(c.weekStart, lang)} · ${formatNumber(c.size, lang)}` }));
  const cols = Array.from({ length: weeks }, (_, k) => ({ key: String(k), label: formatNumber(k, lang) }));
  const values = cohorts.map((c) => c.active);
  const intensity = cohorts.map((c) => c.active.map((a) => retentionShare(a, c.size)));
  return (
    <Section title={t('console.insights.retention.title')} description={t('console.insights.retention.subtitle')} actions={<Badge>{t('console.insights.section.scopeWeeks')}</Badge>}>
      <p className="mb-2 text-[12.5px] font-medium text-ink-3">{t('console.insights.retention.weeksSince')}</p>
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
    </Section>
  );
}

/* ------------------------------ specialties ------------------------------ */

interface SpecialtyRow {
  specialty: string;
  dentists: number;
  cases: number;
  exports: number;
}

function SpecialtiesSection({ data, lang, rangeText }: RangeSec) {
  const { t } = useTranslation();
  const { items, dentistsWithoutSpecialty } = data.specialties;
  const num = (v: number) => <span className="tnum">{formatNumber(v, lang)}</span>;
  const columns: Column<SpecialtyRow>[] = [
    { id: 'specialty', header: t('console.insights.specialties.specialty'), card: 'title', cell: (r) => <span className="font-semibold text-ink">{specialtyLabel(r.specialty, lang)}</span> },
    { id: 'dentists', header: t('console.insights.specialties.dentists'), align: 'end', cell: (r) => num(r.dentists) },
    { id: 'cases', header: t('console.insights.specialties.cases'), align: 'end', cell: (r) => num(r.cases) },
    { id: 'exports', header: t('console.insights.specialties.exports'), align: 'end', cell: (r) => num(r.exports) },
  ];
  return (
    <Section title={t('console.insights.specialties.title')} description={t('console.insights.specialties.subtitle')} actions={scopeRange(t, rangeText, data.range)} bodyClassName="p-0 sm:p-0">
      <DataTable columns={columns} rows={items} rowKey={(r) => r.specialty} caption={t('console.insights.specialties.caption')} empty={<p className="px-4 py-8 text-center text-[13.5px] text-ink-3">{t('console.insights.specialties.empty')}</p>} className="rounded-none border-0" />
      {dentistsWithoutSpecialty > 0 && (
        <p className="border-t border-line px-4 py-3 text-[12.5px] text-ink-3 sm:px-5">
          {t('console.insights.specialties.withoutSpecialty', { count: dentistsWithoutSpecialty, n: formatNumber(dentistsWithoutSpecialty, lang) })}
        </p>
      )}
    </Section>
  );
}

/* ------------------------------ formats and features ------------------------------ */

function FormatsSection({ data, lang, rangeText }: RangeSec) {
  const { t } = useTranslation();
  const items: BarItem[] = data.formats.map((f) => ({ key: f.format, label: t(`console.insights.formats.${f.format}`), value: f.exports }));
  return (
    <Section title={t('console.insights.formats.title')} description={t('console.insights.formats.subtitle')} actions={scopeRange(t, rangeText, data.range)}>
      <BarChart items={items} lang={lang} title={t('console.insights.formats.title')} description={t('console.insights.formats.desc')} />
    </Section>
  );
}

function FeaturesSection({ data, lang, rangeText }: RangeSec) {
  const { t } = useTranslation();
  const items: BarItem[] = data.features.map((f) => ({
    key: f.feature,
    label: t(`console.insights.features.${f.feature}`),
    value: f.uses,
    hint: f.uses > 0 ? t('console.insights.unit.dentists', { count: f.dentists, n: formatNumber(f.dentists, lang) }) : undefined,
  }));
  return (
    <Section title={t('console.insights.features.title')} description={t('console.insights.features.subtitle')} actions={scopeRange(t, rangeText, data.range)}>
      <BarChart items={items} lang={lang} color="var(--chart-2)" title={t('console.insights.features.title')} description={t('console.insights.features.desc')} />
    </Section>
  );
}

/* ------------------------------ busiest hours ------------------------------ */

function HoursSection({ data, lang, rangeText }: RangeSec) {
  const { t } = useTranslation();
  const { grid } = data.activity;
  const short = useMemo(() => weekdayNames(lang, 'short'), [lang]);
  const long = useMemo(() => weekdayNames(lang, 'long'), [lang]);
  const best = busiest(grid);
  const rows = short.map((label, i) => ({ key: String(i), label }));
  const cols = Array.from({ length: 24 }, (_, h) => ({ key: String(h), label: h % 3 === 0 ? formatNumber(h, lang) : '' }));
  return (
    <Section title={t('console.insights.hours.title')} description={t('console.insights.hours.subtitle')} actions={scopeRange(t, rangeText, data.range)}>
      {best.weekday !== null && best.hour !== null && (
        <div className="mb-3 flex flex-wrap gap-2">
          <Badge tone="accent">
            {t('console.insights.hours.busiestDay')}: {long[best.weekday]}
          </Badge>
          <Badge tone="accent">
            {t('console.insights.hours.busiestHour')}: {hourRange(best.hour, lang)}
          </Badge>
        </div>
      )}
      <p className="mb-2 text-[12.5px] font-medium text-ink-3">{t('console.insights.hours.hourLabel')}</p>
      <HeatGrid
        rows={rows}
        cols={cols}
        values={grid}
        cellWidth={22}
        cellHeight={26}
        labelWidth={64}
        title={t('console.insights.hours.title')}
        description={t('console.insights.hours.desc')}
        describe={(r, c, v) => t('console.insights.hours.tip', { day: long[r], hours: hourRange(c, lang), events: t('console.insights.unit.events', { count: v ?? 0, n: formatNumber(v ?? 0, lang) }) })}
      />
    </Section>
  );
}

/* ------------------------------ geography ------------------------------ */

function GeographySection({ data, lang }: Sec) {
  const { t } = useTranslation();
  const { governorates, governoratesUnknown, clinicTypes, clinicTypesUnknown } = data.geography;
  const govItems: BarItem[] = governorates.slice(0, TOP_N).map((g) => ({ key: g.code, label: governorateLabel(t, g.code), value: g.dentists }));
  const rest = governorates.slice(TOP_N).reduce((sum, g) => sum + g.dentists, 0);
  if (rest > 0) govItems.push({ key: '_rest', label: t('console.insights.geography.others'), value: rest });
  if (governoratesUnknown > 0) govItems.push({ key: '_unknown', label: t('console.insights.geography.notSaid'), value: governoratesUnknown });
  const clinicItems: BarItem[] = clinicTypes.map((c) => ({ key: c.code, label: clinicTypeLabel(t, c.code), value: c.dentists }));
  if (clinicTypesUnknown > 0) clinicItems.push({ key: '_unknown', label: t('console.insights.geography.notSaid'), value: clinicTypesUnknown });
  return (
    <Section title={t('console.insights.geography.title')} description={t('console.insights.geography.subtitle')} actions={<Badge>{t('console.insights.section.scopeAll')}</Badge>}>
      <div className="grid gap-8 lg:grid-cols-2">
        <div>
          <h3 className="mb-2 text-[13px] font-semibold text-ink-3">{t('console.insights.geography.governorates')}</h3>
          <BarChart items={govItems} lang={lang} title={t('console.insights.geography.governorates')} description={t('console.insights.geography.governoratesDesc')} />
        </div>
        <div>
          <h3 className="mb-2 text-[13px] font-semibold text-ink-3">{t('console.insights.geography.clinicTypes')}</h3>
          <BarChart items={clinicItems} lang={lang} color="var(--chart-2)" title={t('console.insights.geography.clinicTypes')} description={t('console.insights.geography.clinicTypesDesc')} />
        </div>
      </div>
    </Section>
  );
}

/* ------------------------------ devices ------------------------------ */

function DevicesSection({ data, lang, rangeText }: RangeSec) {
  const { t } = useTranslation();
  const items: BarItem[] = data.devices.items.map((d) => ({ key: d.type, label: t(`console.insights.devices.${d.type}`), value: d.dentists }));
  return (
    <Section title={t('console.insights.devices.title')} description={t('console.insights.devices.subtitle')} actions={scopeRange(t, rangeText, data.range)}>
      <BarChart items={items} lang={lang} title={t('console.insights.devices.title')} description={t('console.insights.devices.desc')} />
      <p className="mt-3 text-[12.5px] text-ink-3">{t('console.insights.devices.total', { count: data.devices.dentists, n: formatNumber(data.devices.dentists, lang) })}</p>
    </Section>
  );
}
