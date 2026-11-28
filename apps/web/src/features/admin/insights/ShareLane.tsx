import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link2 } from 'lucide-react';
import { EmptyState } from '@/ui/primitives';
import { formatNumber, formatPercent } from '../format';
import { oneInVisitors, peoplePerLink, ratio, scrollShare, shareIsEmpty, shareLane, splitSeconds } from '../insightsLogic';
import { BarChart, type BarItem } from '../ui/BarChart';
import { ChangeBadge } from '../ui/ChangeBadge';
import { Section } from '../ui/Section';
import { scopeRange, type RangeSec } from './common';
import { SectionFold } from '@/ui/fold';

/** The outsiders who open a shared case, before they are dentists: five steps, then the same story in a few plain sentences. */
export function ShareLane({ data, lang, rangeText }: RangeSec) {
  const { t } = useTranslation();
  const [readOpen, setReadOpen] = useState(false);
  const f = data.shareFunnel;
  const n = (v: number) => formatNumber(v, lang);
  const title = t('console.insights.lane.title');
  const subtitle = t('console.insights.lane.subtitle');
  const actions = scopeRange(t, rangeText, data.range);

  if (shareIsEmpty(f)) {
    return (
      <Section title={title} description={subtitle} actions={actions}>
        <EmptyState icon={<Link2 className="size-6" aria-hidden />} title={t('console.insights.share.empty.title')} body={t('console.insights.share.empty.body')} />
      </Section>
    );
  }

  const lane = shareLane(data);
  const duration = (sec: number) => {
    const { m, s } = splitSeconds(sec);
    return m > 0 ? t('console.insights.share.duration.minSec', { m: n(m), s: n(s) }) : t('console.insights.share.duration.sec', { s: n(s) });
  };

  // the plain sentences: each only when it can be worked out
  const perLink = peoplePerLink(f);
  const oneIn = oneInVisitors(f);
  const read = ratio(f.scrollBuckets.over75, f.visits);
  const readText = read === null ? null : formatPercent(read * 100, lang);
  const timeText = f.medianSeconds > 0 ? duration(f.medianSeconds) : null;
  const bullets: string[] = [];
  if (perLink !== null) bullets.push(t('console.insights.lane.plain.perLink', { perLink: new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { maximumFractionDigits: 1 }).format(perLink) }));
  if (timeText && readText) bullets.push(t('console.insights.lane.plain.timeAndRead', { time: timeText, percent: readText }));
  else if (timeText) bullets.push(t('console.insights.lane.plain.timeOnly', { time: timeText }));
  else if (readText) bullets.push(t('console.insights.lane.plain.readOnly', { percent: readText }));
  if (oneIn !== null) bullets.push(t('console.insights.lane.plain.oneIn', { n: n(oneIn) }));
  // where the sign-up taps came from (the tile above is the sum of all three places; the rest are the top button)
  if (f.ctaSignupEnd >= 1 || f.ctaSignupNudge >= 1) bullets.push(t('console.insights.lane.plain.signupPlaces', { end: n(f.ctaSignupEnd), nudge: n(f.ctaSignupNudge) }));
  if (f.ctaLogin >= 1) bullets.push(t('console.insights.lane.plain.login', { n: n(f.ctaLogin) }));
  // "Forward" is its own number: it is never part of the sign-up tile above
  if (f.ctaForward >= 1) bullets.push(t('console.insights.lane.plain.forward', { n: n(f.ctaForward) }));

  const b = f.scrollBuckets;
  const buckets: BarItem[] = (['under25', 'under50', 'under75', 'over75'] as const).map((k) => ({
    key: k,
    label: t(`console.insights.share.scroll.${k}`),
    value: b[k],
    hint: f.visits > 0 ? formatPercent(scrollShare(b[k], f.visits), lang) : undefined,
  }));

  return (
    <Section title={title} description={subtitle} actions={actions}>
      <ol className="m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 lg:grid-cols-5">
        {lane.map((step) => (
          <li key={step.id} data-lane={step.id} className="flex flex-col rounded-xl border border-line bg-surface px-3 py-2.5">
            <span className="text-[12.5px] font-semibold leading-snug text-ink-3">{t(`console.insights.lane.step.${step.id}`)}</span>
            <span className="mt-1.5 text-[24px] font-bold leading-none text-ink tnum">{n(step.count)}</span>
            <span className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-ink-3 tnum">
              <ChangeBadge current={step.count} previous={step.prevCount} lang={lang} />
              {step.ofBefore !== null && <span>{t('console.insights.lane.ofBefore', { percent: formatPercent(step.ofBefore * 100, lang) })}</span>}
            </span>
          </li>
        ))}
      </ol>

      {bullets.length > 0 && (
        <div className="mt-4 rounded-xl bg-surface-2 p-3.5 text-[13.5px] leading-relaxed text-ink-2">
          <p className="m-0 font-semibold text-ink">{t('console.insights.lane.plain.title')}</p>
          <ul className="m-0 mt-1 list-disc ps-5">
            {bullets.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="m-0 mt-3 text-[12.5px] leading-relaxed text-ink-3">{t('console.insights.lane.privacy')}</p>

      <div className="mt-4">
        <SectionFold level={4} title={t('console.insights.share.scrollTitle')} open={readOpen} onOpenChange={setReadOpen} bodyClassName="mt-3 border-t border-line pt-4" data={{ root: { 'data-fold': 'read' } }}>
          <BarChart items={buckets} lang={lang} color="var(--chart-2)" title={t('console.insights.share.scrollTitle')} description={t('console.insights.share.scrollDesc')} />
          <p className="m-0 mt-3 text-[12.5px] text-ink-3">{t('console.insights.share.scrollNote')}</p>
        </SectionFold>
      </div>
    </Section>
  );
}
