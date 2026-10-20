import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Gauge, RefreshCw } from 'lucide-react';
import type { HostingPrices } from '@casecapture/shared';
import { Button, Card, EmptyState, PageHeader, Segmented, cx } from '@/ui/primitives';
import { scrollBehavior } from '@/features/motion/motion';
import { adminApi } from '../api';
import { useAdmin } from '../access';
import { formatDay, formatNumber, usdText } from '../format';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { useLoader } from '../ui/hooks';
import { useUrlState } from '../ui/useUrlState';
import { DentistDetail } from '../usage/DentistDetail';
import { DentistsTable, type DentistFocus } from '../usage/DentistsTable';
import { HostingCards } from '../usage/HostingCards';
import { LoadChart } from '../usage/LoadChart';
import { PricesDialog } from '../usage/PricesDialog';
import { SaySection } from '../usage/SaySection';
import { SorterCard } from '../usage/SorterCard';
import { UsageTiles } from '../usage/UsageTiles';
import { computeCosts, hostingFigures, recommendedHosting } from '../usage/usageCost';
import { USAGE_RANGES, dentistViews, heavyDentists, parseUsageRange, topCost, type DentistView } from '../usage/usageLogic';
import { conclude } from '../usage/usageSay';
import { USAGE_THRESHOLDS } from '../usage/usageThresholds';

/**
 * Owner Console "Usage & hosting" (needs `usage.view`: the owner and the developer; only the owner edits the price list): what the meter counted, what it costs with the owner's price list, what the numbers say, the same usage on three
 * kinds of hosting, where the load comes from, and the heaviest dentists. Top to bottom is the order to read it in.
 */
export default function UsagePage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const permissions = useAdmin((s) => s.me?.permissions ?? []);
  // Everyone with `usage.view` reads the page and the price list; only the owner (`team.manage`) edits the prices.
  const canEditPrices = permissions.includes('team.manage');
  const [f, patch] = useUrlState({ range: '30' });
  const days = parseUsageRange(f.range);

  const summary = useLoader(() => adminApi.usage.summary(days), [days]);
  const dentists = useLoader(() => adminApi.usage.dentists(days), [days]);
  const prices = useLoader(() => adminApi.usage.prices(), []);

  const [editing, setEditing] = useState(false);
  const [focus, setFocus] = useState<DentistFocus | null>(null);
  const [open, setOpen] = useState<DentistView | null>(null);

  const s = summary.data;
  const p = prices.data;

  const costs = useMemo(() => (s && p ? computeCosts(s, p) : null), [s, p]);
  const views = useMemo(() => (costs && p && dentists.data ? dentistViews(dentists.data.dentists, costs.factor, p) : null), [costs, p, dentists.data]);
  const figures = useMemo(() => (costs && p ? hostingFigures(costs, p) : null), [costs, p]);
  const conclusions = useMemo(() => (s && p && costs ? conclude({ summary: s, costs, prices: p, dentists: views, growthBytesPerDay: s.storageRunway.bytesPerDay ?? null }) : []), [s, p, costs, views]);
  const heavy = useMemo(() => (views ? heavyDentists(views) : { heavy: [], typical: 0 }), [views]);
  const focusIds = useMemo(() => {
    if (!views || !focus) return null;
    return new Set((focus === 'heavy' ? heavy.heavy : topCost(views, USAGE_THRESHOLDS.topDentists)).map((v) => v.id));
  }, [views, focus, heavy]);

  const reloadAll = () => {
    void summary.reload();
    void dentists.reload();
    void prices.reload();
  };

  const scrollTo = (id: string) =>
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView?.({ behavior: scrollBehavior(), block: 'start' }));

  const n = (v: number) => formatNumber(v, lang);
  const rangeText = (r: number) => t('console.usage.range', { count: r, n: n(r) });
  const stale = !!s && s.days !== days;
  const busy = summary.loading || dentists.loading || prices.loading;

  const header = (
    <PageHeader
      title={t('console.usage.title')}
      subtitle={t('console.usage.subtitle')}
      actions={
        <>
          <Segmented size="md" value={String(days)} onChange={(v) => patch({ range: v })} options={USAGE_RANGES.map((r) => ({ value: String(r), label: rangeText(r), ariaLabel: rangeText(r) }))} className="max-w-full" />
          <Button variant="secondary" className="min-h-11" loading={busy && !!s} icon={<RefreshCw className="size-4" aria-hidden />} onClick={reloadAll}>
            {t('console.refresh')}
          </Button>
        </>
      }
    />
  );

  let body;
  const failure = (summary.data ? null : summary.error) ?? (prices.data ? null : prices.error);
  if (failure) body = <ErrorState error={failure} onRetry={reloadAll} />;
  else if (!s || !p || !costs || !figures) body = <LoadingBlock rows={4} />;
  else if (s.totals.requests === 0) {
    body = (
      <Card>
        <EmptyState icon={<Gauge className="size-6" aria-hidden />} title={t('console.usage.empty.title')} body={t('console.usage.empty.body')} />
      </Card>
    );
  } else {
    body = (
      <div className={cx('flex flex-col gap-6 transition-opacity duration-150', stale && 'opacity-60')} aria-busy={stale || undefined}>
        {!!(summary.error || prices.error) && (
          <Callout tone="danger">
            {t('console.loadFailed.title')}{' '}
            <button type="button" className="font-bold underline" onClick={reloadAll}>
              {t('common.retry')}
            </button>
          </Callout>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-3">
          {s.meterCost.firstDay && <span className="rounded-full bg-surface-2 px-2.5 py-1 font-semibold text-ink-2">{t('console.usage.since', { date: formatDay(`${s.meterCost.firstDay}T12:00:00Z`, lang) })}</span>}
          {costs.observedDays < s.days && <span>{t('console.usage.partial', { count: costs.observedDays, n: n(costs.observedDays) })}</span>}
          <span data-day-note>{t('console.usage.dayNote')}</span>
        </div>
        {s.aiReader && (
          <p data-ai-reader className="text-[13px] text-ink-3">
            {t('console.usage.aiReader', { reads: n(s.aiReader.reads), cost: usdText(s.aiReader.costMicroUsd, lang) })}
          </p>
        )}
        <UsageTiles summary={s} costs={costs} prices={p} lang={lang} />
        <SaySection
          conclusions={conclusions}
          lang={lang}
          permissions={permissions}
          rangeLabel={rangeText(s.days)}
          onShowDentists={(next) => {
            setFocus(next);
            scrollTo('usage-dentists');
          }}
          onShowHosting={() => scrollTo('usage-hosting')}
        />
        <HostingCards figures={figures} recommended={recommendedHosting(figures)} costs={costs} prices={p} lang={lang} onEditPrices={canEditPrices ? () => setEditing(true) : undefined} />
        <LoadChart costs={costs} lang={lang} />
        <DentistsTable
          views={views}
          total={dentists.data?.total ?? 0}
          loading={dentists.loading && !views}
          error={dentists.error}
          onRetry={() => void dentists.reload()}
          lang={lang}
          focusIds={focusIds}
          focus={focus}
          onClearFocus={() => setFocus(null)}
          typical={heavy.typical}
          onOpen={setOpen}
        />
        <DentistDetail dentist={open} days={s.days} lang={lang} onClose={() => setOpen(null)} />
        <PricesDialog open={editing} prices={p} onClose={() => setEditing(false)} onSaved={(saved: HostingPrices) => prices.setData(saved)} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {header}
      {body}
      <SorterCard />
    </div>
  );
}
