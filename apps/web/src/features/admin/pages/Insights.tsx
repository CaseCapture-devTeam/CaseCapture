import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BarChart3, RefreshCw } from 'lucide-react';
import type { InsightRange } from '@casecapture/shared';
import { Button, Card, EmptyState, PageHeader, Segmented, cx } from '@/ui/primitives';
import { adminApi } from '../api';
import { useAdmin } from '../access';
import { errorText } from '../errors';
import { formatNumber } from '../format';
import { minutesAgo, parseRange } from '../insightsLogic';
import { Conclusions } from '../insights/ConclusionList';
import { DigestControls } from '../insights/DigestControls';
import { Details } from '../insights/Details';
import { Journey } from '../insights/Journey';
import { Scoreboard } from '../insights/Scoreboard';
import { ShareLane } from '../insights/ShareLane';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { useLoader } from '../ui/hooks';
import { useUrlState } from '../ui/useUrlState';

/**
 * Owner Console "Insights", read top to bottom in two minutes: the scoreboard, the dentist's journey, the people who arrive through shared
 * links, what the numbers say (written by the page), and everything else in closed cards.
 */
export default function InsightsPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const rtl = i18n.dir(lang) === 'rtl';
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
    const sec = { data, lang, rangeText };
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
        <Scoreboard {...sec} />
        <Journey {...sec} rtl={rtl} />
        <ShareLane {...sec} />
        <Conclusions {...sec} permissions={permissions} />
        <Details {...sec} permissions={permissions} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {header}
      <DigestControls lang={lang} />
      {body}
    </div>
  );
}
