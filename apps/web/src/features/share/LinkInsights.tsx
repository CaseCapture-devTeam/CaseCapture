import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, Eye, MapPin, Smartphone, ZoomIn, MessageCircle, Download } from 'lucide-react';
import { SHARE_INSIGHT_DAYS, type ShareInsightsDto } from '@casecapture/shared';
import { cx } from '@/ui/primitives';
import { fetchShareInsights } from './api';
import { UpgradeLink } from './ShareLimitUi';

/**
 * LINK INSIGHTS (a Pro thing): what happened to one link, in plain numbers. Only counts: no visitor is named, no address is kept. The places are what Cloudflare itself says about the first request (city, else
 * region), the device is what the visitor's browser reported, "read to the end" is a scroll of 90% or more, the pictures are the plain names of the groups opened full screen. A Basic dentist sees one quiet teaser line.
 */

/** A small line of the last 14 days: the opens as a line over a faint area. Drawn, not charted: it has no axes and says "last 14 days" in words. */
export function Sparkline({ days, label }: { days: number[]; label: string }) {
  const w = 160;
  const h = 36;
  const max = Math.max(1, ...days);
  const step = w / Math.max(1, days.length - 1);
  const pts = days.map((v, i) => [i * step, h - 3 - (v / max) * (h - 8)] as const);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} className="h-9 w-40 max-w-full overflow-visible text-accent" data-testid="insights-spark">
      <polygon points={`0,${h} ${line} ${w},${h}`} className="fill-current opacity-15" />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
      {last && <circle cx={last[0]} cy={last[1]} r="2.6" className="fill-current" />}
    </svg>
  );
}

export function Row({ icon, children, strong }: { icon: ReactNode; children: ReactNode; strong?: boolean }) {
  return (
    <div className={cx('flex items-start gap-2.5 text-[13.5px] leading-snug', strong ? 'font-bold text-ink' : 'text-ink-2')}>
      <span className="mt-0.5 shrink-0 text-ink-3">{icon}</span>
      <span className="min-w-0">{children}</span>
    </div>
  );
}

/** The one look of every insights card (a link's, a patient page's): a quiet box, a title, an optional Pro badge, and the rows. */
export function InsightsBox({ title, badge, testId, children }: { title: string; badge?: string | undefined; testId?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-surface-2 p-3" data-testid={testId}>
      <div className="flex items-center gap-2">
        <span className="text-[13px] font-bold text-ink">{title}</span>
        {badge && <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-bold text-warn">{badge}</span>}
      </div>
      {children}
    </div>
  );
}

/** The places and device rows, the same for every kind of insights. */
export function PlacesRow({ places }: { places: { name: string; count: number }[] }) {
  if (places.length === 0) return null;
  return (
    <Row icon={<MapPin className="size-4" aria-hidden />}>
      <span dir="auto">{places.map((p) => `${p.name} ${p.count}`).join(' · ')}</span>
    </Row>
  );
}
export function DevicesRow({ devices }: { devices: { phone: number; tablet: number; pc: number } }) {
  const { t } = useTranslation();
  if (devices.phone + devices.tablet + devices.pc === 0) return null;
  return (
    <Row icon={<Smartphone className="size-4" aria-hidden />}>
      {[
        devices.phone > 0 ? t('share.income.insights.phone', { n: devices.phone }) : '',
        devices.tablet > 0 ? t('share.income.insights.tablet', { n: devices.tablet }) : '',
        devices.pc > 0 ? t('share.income.insights.pc', { n: devices.pc }) : '',
      ]
        .filter(Boolean)
        .join(' · ')}
    </Row>
  );
}

export function LinkInsights({ shareId, pro, refreshKey }: { shareId: string; pro: boolean; refreshKey?: number }) {
  const { t } = useTranslation();
  const [data, setData] = useState<ShareInsightsDto | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'failed'>('loading');

  useEffect(() => {
    if (!pro) return;
    let live = true;
    setState('loading');
    fetchShareInsights(shareId).then(
      (d) => {
        if (!live) return;
        setData(d);
        setState('ok');
      },
      () => live && setState('failed'),
    );
    return () => {
      live = false;
    };
  }, [shareId, pro, refreshKey]);

  if (!pro) {
    return (
      <InsightsBox title={t('share.income.insights.title')} badge={t('share.income.proBadge')} testId="insights-teaser">
        <p className="text-[12.5px] leading-snug text-ink-2">{t('share.income.insights.teaser')}</p>
        <UpgradeLink className="w-fit text-[12.5px] font-semibold text-accent-text underline-offset-2 hover:underline">{t('share.income.upgrade')}</UpgradeLink>
      </InsightsBox>
    );
  }

  return (
    <InsightsBox title={t('share.income.insights.title')} badge={t('share.income.proBadge')} testId="insights">
      {state === 'loading' && !data && <p className="text-[12.5px] text-ink-3">{t('share.income.insights.loading')}</p>}
      {state === 'failed' && !data && <p className="text-[12.5px] text-ink-3">{t('share.income.insights.failed')}</p>}
      {data && data.people === 0 && data.opens === 0 && <p className="text-[12.5px] text-ink-3">{t('share.income.insights.empty')}</p>}
      {data && (data.people > 0 || data.opens > 0) && (
        <>
          <Row strong icon={<Eye className="size-4" aria-hidden />}>
            {t('share.income.insights.openedBy', { opens: data.opens, people: data.people })}
          </Row>
          <div className="ps-6">
            <p className="text-[11.5px] text-ink-3">{t('share.income.insights.last', { days: SHARE_INSIGHT_DAYS })}</p>
            <Sparkline days={data.days} label={t('share.income.insights.last', { days: SHARE_INSIGHT_DAYS })} />
          </div>
          <PlacesRow places={data.places} />
          <DevicesRow devices={data.devices} />
          <Row icon={<BookOpen className="size-4" aria-hidden />}>{t('share.income.insights.readEnd', { n: data.readToEnd, people: data.people })}</Row>
          {data.zoomed.length > 0 && (
            <Row icon={<ZoomIn className="size-4" aria-hidden />}>
              <span dir="auto">{t('share.income.insights.zoomed', { names: data.zoomed.map((z) => z.label).join(', ') })}</span>
            </Row>
          )}
          {data.asked > 0 && <Row icon={<MessageCircle className="size-4" aria-hidden />}>{t('share.income.insights.asked', { count: data.asked })}</Row>}
          {data.downloaded > 0 && <Row icon={<Download className="size-4" aria-hidden />}>{t('share.income.insights.downloaded', { count: data.downloaded })}</Row>}
        </>
      )}
    </InsightsBox>
  );
}
