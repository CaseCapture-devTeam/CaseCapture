import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BellRing, BookOpen, Eye, Hand } from 'lucide-react';
import { PATIENT_TAPS, isRealTime, SHARE_INSIGHT_DAYS, type PatientPageInsightsDto, type PatientTap } from '@casecapture/shared';
import { DevicesRow, InsightsBox, PlacesRow, Row, Sparkline } from '@/features/share/LinkInsights';
import { UpgradeLink } from '@/features/share/ShareLimitUi';
import { useRelativeTime } from '@/lib/hooks';
import { fetchPageInsights } from './api';

/**
 * PAGE INSIGHTS: what happened to one patient page, in plain numbers, in the SAME card as a shared link's insights (`InsightsBox`, rows, sparkline). Everyone sees the basics (opens, last opened, how many different
 * browsers); the details are Pro: the kind of screen, who read to the end, which cards were tapped, notifications on, the places Cloudflare reported (never an IP) and the last 14 days. Counts only: nothing a patient
 * typed ever reaches the server in a readable form.
 */

const T = 'patientRetention.insights.';

export function PatientPageInsights({ pageId, pro, refreshKey }: { pageId: string; pro: boolean; refreshKey?: number }) {
  const { t } = useTranslation();
  const ago = useRelativeTime();
  const [data, setData] = useState<PatientPageInsightsDto | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'failed'>('loading');

  useEffect(() => {
    let live = true;
    setState('loading');
    fetchPageInsights(pageId).then(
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
  }, [pageId, refreshKey]);

  const isPro = data ? data.pro : pro;
  const details = data?.details ?? null;
  const tapped = details ? PATIENT_TAPS.filter((k): k is Exclude<PatientTap, 'notify'> => k !== 'notify' && details.taps[k] > 0) : [];

  return (
    <InsightsBox title={t(`${T}title`)} badge={isPro ? t('share.income.proBadge') : undefined} testId="pp-insights">
      {state === 'loading' && !data && <p className="text-[12.5px] text-ink-3">{t('share.income.insights.loading')}</p>}
      {state === 'failed' && !data && <p className="text-[12.5px] text-ink-3">{t('share.income.insights.failed')}</p>}
      {data && data.people === 0 && data.opens === 0 && <p className="text-[12.5px] text-ink-3">{t(`${T}empty`)}</p>}
      {data && (data.people > 0 || data.opens > 0) && (
        <>
          <Row strong icon={<Eye className="size-4" aria-hidden />}>
            {t(`${T}opened`, { opens: data.opens, people: data.people })}
          </Row>
          <Row icon={<Eye className="size-4 opacity-0" aria-hidden />}>
            <span data-testid="pp-insights-last">{isRealTime(data.lastOpenedAt) ? t(`${T}lastOpened`, { when: ago(data.lastOpenedAt) }) : t(`${T}never`)}</span>
          </Row>
        </>
      )}
      {details && (data?.people ?? 0) > 0 && (
        <>
          <div className="ps-6">
            <p className="text-[11.5px] text-ink-3">{t('share.income.insights.last', { days: SHARE_INSIGHT_DAYS })}</p>
            <Sparkline days={details.days} label={t('share.income.insights.last', { days: SHARE_INSIGHT_DAYS })} />
          </div>
          <PlacesRow places={details.places} />
          <DevicesRow devices={details.devices} />
          {details.measured > 0 && <Row icon={<BookOpen className="size-4" aria-hidden />}>{t(`${T}readEnd`, { n: details.readToEnd, people: details.measured })}</Row>}
          {details.taps.notify > 0 && <Row icon={<BellRing className="size-4" aria-hidden />}>{t(`${T}notify`, { n: details.taps.notify })}</Row>}
          <Row icon={<Hand className="size-4" aria-hidden />}>
            <span data-testid="pp-insights-taps">{tapped.length > 0 ? `${t(`${T}tapsTitle`)}: ${tapped.map((k) => `${t(`${T}tap.${k}`)} ${details.taps[k]}`).join(' · ')}` : t(`${T}noTaps`)}</span>
          </Row>
        </>
      )}
      {data && !data.pro && (
        <div className="flex flex-col gap-1.5" data-testid="pp-insights-teaser">
          <p className="text-[12.5px] leading-snug text-ink-2">{t(`${T}teaser`)}</p>
          <UpgradeLink className="w-fit text-[12.5px] font-semibold text-accent-text underline-offset-2 hover:underline">{t('share.income.upgrade')}</UpgradeLink>
        </div>
      )}
    </InsightsBox>
  );
}
