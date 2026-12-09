import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog } from '@/ui/overlays';
import { adminApi } from '../api';
import { formatNumber } from '../format';
import { governorateLabel, specialtyLabel } from '../labels';
import { TrendChart, type TrendSeries } from '../ui/TrendChart';
import { ErrorState, LoadingBlock } from '../ui/States';
import { useLoader } from '../ui/hooks';
import { formatBytes } from './usageFormat';
import { detailSeries, storagePoints, type DentistView } from './usageLogic';

const COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)'];

function Body({ dentist, days, lang }: { dentist: DentistView; days: number; lang: string }) {
  const { t } = useTranslation();
  const { data, error, loading, reload } = useLoader(() => adminApi.usage.dentist(dentist.id, days), [dentist.id, days]);
  const series = useMemo(() => (data ? detailSeries(data) : null), [data]);
  const storage = useMemo(() => (data ? storagePoints(data) : []), [data]);

  if (error && !data) return <ErrorState error={error} onRetry={() => void reload()} />;
  if (!data || !series || loading) return <LoadingBlock rows={2} />;

  const lines: TrendSeries[] = [
    ...series.features.map((f, i) => ({ key: f, label: t(`console.usage.features.${f}`, { defaultValue: f }), color: COLORS[i] ?? COLORS[2]!, dashed: i === 1, dash: i === 2 ? '2 3' : undefined, area: i === 0 })),
    ...(series.hasOther ? [{ key: 'other', label: t('console.usage.detail.otherWork'), color: 'var(--text-3)', dash: '1 4' }] : []),
  ];

  return (
    <div className="flex flex-col gap-6 pt-2">
      <section aria-labelledby="usage-detail-perday">
        <h3 id="usage-detail-perday" className="m-0 text-[15px] font-bold text-ink">
          {t('console.usage.detail.perDay')}
        </h3>
        <p className="m-0 mb-3 mt-0.5 text-[13px] text-ink-3">
          {t('console.usage.detail.total')}: <span className="font-semibold text-ink tnum">{formatNumber(series.total, lang)}</span>
        </p>
        {series.points.length === 0 ? (
          <p className="m-0 rounded-xl bg-surface-2 px-4 py-6 text-center text-[13.5px] text-ink-3">{t('console.usage.detail.empty')}</p>
        ) : (
          <TrendChart data={series.points} series={lines} lang={lang} height={220} title={t('console.usage.detail.perDay')} description={t('console.usage.detail.perDayDescription')} />
        )}
      </section>
      <section aria-labelledby="usage-detail-storage">
        <h3 id="usage-detail-storage" className="m-0 text-[15px] font-bold text-ink">
          {t('console.usage.detail.storage')}
        </h3>
        <p className="m-0 mb-3 mt-0.5 text-[13px] text-ink-3">{t('console.usage.detail.storageDescription')}</p>
        {storage.length === 0 ? (
          <p className="m-0 rounded-xl bg-surface-2 px-4 py-6 text-center text-[13.5px] text-ink-3">{t('console.usage.detail.noStorage')}</p>
        ) : (
          <TrendChart
            data={storage}
            series={[{ key: 'mb', label: t('console.usage.detail.storageSeries'), color: 'var(--chart-1)', area: true }]}
            lang={lang}
            height={200}
            title={t('console.usage.detail.storage')}
            description={t('console.usage.detail.storageDescription')}
            formatValue={(v) => formatBytes(v * 1_000_000, lang)}
          />
        )}
      </section>
    </div>
  );
}

/** One dentist's usage in detail: requests a day by kind of work, and the files they hold, day by day. Opens over the page and closes back to the table. */
export function DentistDetail({ dentist, days, lang, onClose }: { dentist: DentistView | null; days: number; lang: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const name = dentist ? (dentist.name ?? t('console.usage.dentists.removed')) : t('console.usage.detail.title');
  const meta = dentist ? [dentist.specialty ? specialtyLabel(dentist.specialty, i18n.language) : null, dentist.governorate ? governorateLabel(t, dentist.governorate) : null].filter(Boolean).join(' · ') : '';
  return (
    <Dialog open={!!dentist} onOpenChange={(o) => !o && onClose()} title={name} description={meta || t('console.usage.detail.title')} size="lg">
      {dentist && <Body key={dentist.id} dentist={dentist} days={days} lang={lang} />}
    </Dialog>
  );
}
