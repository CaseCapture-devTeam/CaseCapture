import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MARKETING_CHANNELS, type AdminMarketingResponse, type MarketingChannel, type MarketingChannelRow } from '@casecapture/shared';
import { Segmented, cx } from '@/ui/primitives';
import { formatNumber } from '../format';
import { MIN_CHANNEL_SIGNUPS, MIN_SIGNUPS, ratioOf, totalSignups, viralNumbers } from '../marketingLogic';
import { Section } from '../ui/Section';
import { Columns, type ColumnPoint } from './Columns';
import { CHANNEL_COLOR, InfoDot, Legend, Meaning, NotEnough, Swatch, egp, formatOne, percentText, useChannelName } from './common';

type Data = AdminMarketingResponse;

/** Part 1: where dentists come from, how each channel does on the way to paying, and how much of it is dentists bringing dentists. */
export function Where({ data, lang }: { data: Data; lang: string }) {
  const { t } = useTranslation();
  const name = useChannelName();
  const [grain, setGrain] = useState<'week' | 'month'>('week');
  const total = totalSignups(data.channels);
  const n = (v: number) => formatNumber(v, lang);
  const viral = viralNumbers(data.viral);

  const points: ColumnPoint[] = useMemo(() => {
    const series = grain === 'week' ? data.weekly : data.monthly;
    return series.map((p, i) => ({
      key: p.key,
      label: grain === 'week' ? shortDay(p.key, lang) : shortMonth(p.key, lang),
      running: i === series.length - 1,
      segments: MARKETING_CHANNELS.map((c) => ({ id: c, label: name(c), value: p.counts[c], color: CHANNEL_COLOR[c] })),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, grain, lang]);

  const best = bestChannels(data.channels);

  return (
    <div className="flex flex-col gap-6" data-marketing-part="where">
      <Section
        title={t('console.marketing.where.chart.title')}
        description={t('console.marketing.where.chart.subtitle')}
        actions={
          <div role="group" aria-label={t('console.marketing.where.grain')}>
            <Segmented size="md" value={grain} onChange={setGrain} options={(['week', 'month'] as const).map((g) => ({ value: g, label: t(`console.marketing.where.grainOption.${g}`) }))} />
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <Columns
            points={points}
            lang={lang}
            title={t('console.marketing.where.chart.title')}
            description={t('console.marketing.where.chart.desc')}
            runningLabel={t(grain === 'week' ? 'console.marketing.runningWeek' : 'console.marketing.runningMonth')}
          />
          <Legend />
          <Meaning id="where-chart" means={t('console.marketing.where.chart.means')} action={t('console.marketing.where.chart.action')} />
        </div>
      </Section>

      <Section
        title={t('console.marketing.where.channels.title')}
        description={t('console.marketing.where.channels.subtitle', { n: n(total), months: n(data.months) })}
        actions={
          <InfoDot
            label={t('console.marketing.where.channels.title')}
            lines={[
              t('console.marketing.where.info.signedUp'),
              t('console.marketing.where.info.firstCase'),
              t('console.marketing.where.info.exported'),
              t('console.marketing.where.info.paid'),
              t('console.marketing.where.info.paid30'),
              t('console.marketing.where.info.active30'),
            ]}
          />
        }
      >
        {total === 0 ? (
          <NotEnough>{t('console.marketing.where.channels.empty')}</NotEnough>
        ) : (
          <div className="flex flex-col gap-4">
            <ul className="m-0 grid list-none gap-3 p-0 min-[640px]:grid-cols-2 xl:grid-cols-3" data-marketing="channel-cards">
              {data.channels.map((row) => (
                <ChannelCard key={row.channel} row={row} total={total} lang={lang} badges={best.get(row.channel) ?? []} />
              ))}
            </ul>
            {total < MIN_SIGNUPS && <NotEnough>{t('console.marketing.where.channels.thin', { n: n(total), needed: n(MIN_SIGNUPS) })}</NotEnough>}
            <Meaning id="where-channels" means={t('console.marketing.where.channels.means')} action={t('console.marketing.where.channels.action')} />
          </div>
        )}
      </Section>

      <Section
        title={t('console.marketing.where.viral.title')}
        description={t('console.marketing.where.viral.subtitle')}
        actions={<InfoDot label={t('console.marketing.where.viral.title')} lines={[t('console.marketing.where.viral.info.share'), t('console.marketing.where.viral.info.each')]} />}
      >
        <div className="flex flex-col gap-4" data-marketing="viral">
          {data.viral.newDentists === 0 ? (
            <NotEnough>{t('console.marketing.where.viral.empty')}</NotEnough>
          ) : (
            <>
              <div className="grid gap-3 min-[520px]:grid-cols-3">
                <Figure label={t('console.marketing.where.viral.brought')} value={n(data.viral.brought)} sub={t('console.marketing.where.viral.ofNew', { n: n(data.viral.newDentists) })} />
                <Figure label={t('console.marketing.where.viral.shareLabel')} value={viral.share === null ? '—' : percentText(data.viral.brought, data.viral.newDentists, lang)} sub={t('console.marketing.where.viral.shareSub')} />
                <Figure
                  label={t('console.marketing.where.viral.eachLabel')}
                  value={viral.eachBrings === null ? '—' : formatOne(viral.eachBrings, lang)}
                  sub={viral.eachBrings === null ? t('console.marketing.where.viral.eachNone') : t('console.marketing.where.viral.eachSub', { n: n(data.viral.sponsors) })}
                />
              </div>
              {!viral.enough && <NotEnough>{t('console.marketing.where.channels.thin', { n: n(data.viral.newDentists), needed: n(MIN_SIGNUPS) })}</NotEnough>}
            </>
          )}
          <Meaning id="where-viral" means={t('console.marketing.where.viral.means')} action={t('console.marketing.where.viral.action')} />
        </div>
      </Section>
    </div>
  );
}

function Figure({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface-2 p-3.5">
      <p className="m-0 text-[12.5px] font-semibold text-ink-3">{label}</p>
      <p className="m-0 mt-1 text-[24px] font-bold leading-none text-ink tnum">{value}</p>
      <p className="m-0 mt-1.5 text-[12.5px] text-ink-3">{sub}</p>
    </div>
  );
}

type Badge = 'stay' | 'pay';
/** Which channel's dentists pay most often, and which stay (active in the last 30 days) most often: only among channels with enough sign-ups to compare. */
function bestChannels(rows: readonly MarketingChannelRow[]): Map<MarketingChannel, Badge[]> {
  const out = new Map<MarketingChannel, Badge[]>();
  const comparable = rows.filter((r) => r.signedUp >= MIN_CHANNEL_SIGNUPS);
  const pick = (value: (r: MarketingChannelRow) => number, badge: Badge) => {
    const ranked = [...comparable].sort((a, b) => value(b) - value(a));
    const top = ranked[0];
    if (!top || value(top) <= 0 || (ranked[1] && value(ranked[1]) === value(top))) return;
    out.set(top.channel, [...(out.get(top.channel) ?? []), badge]);
  };
  pick((r) => (ratioOf(r.paid, r.signedUp) ?? 0), 'pay');
  pick((r) => (ratioOf(r.active30, r.signedUp) ?? 0), 'stay');
  return out;
}

function ChannelCard({ row, total, lang, badges }: { row: MarketingChannelRow; total: number; lang: string; badges: Badge[] }) {
  const { t } = useTranslation();
  const name = useChannelName();
  const n = (v: number) => formatNumber(v, lang);
  const steps: { id: string; value: number }[] = [
    { id: 'firstCase', value: row.firstCase },
    { id: 'exported', value: row.exported },
    { id: 'paid', value: row.paid },
    { id: 'paid30', value: row.paid30 },
    { id: 'active30', value: row.active30 },
  ];
  return (
    <li data-channel={row.channel} className="min-w-0 rounded-[var(--radius)] border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="m-0 inline-flex items-center gap-2 text-[15px] font-bold text-ink">
          <Swatch channel={row.channel} />
          {name(row.channel)}
        </h3>
        <p className="m-0 text-end text-[12.5px] text-ink-3">{t('console.marketing.where.channels.share', { pct: percentText(row.signedUp, total, lang) })}</p>
      </div>
      <p className="m-0 mt-2 text-[28px] font-bold leading-none text-ink tnum">{n(row.signedUp)}</p>
      <p className="m-0 mt-1 text-[12.5px] text-ink-3">{t('console.marketing.where.metric.signedUp')}</p>
      <p className="m-0 mt-1.5 text-[12.5px] leading-snug text-ink-3">{t(`console.marketing.channelHint.${row.channel}`)}</p>
      {badges.length > 0 && (
        <p className="m-0 mt-2 flex flex-wrap gap-1.5" data-marketing="badges">
          {badges.map((b) => (
            <span key={b} className="rounded-full bg-ok-soft px-2.5 py-0.5 text-[12px] font-semibold text-ok">
              {t(`console.marketing.where.best.${b}`)}
            </span>
          ))}
        </p>
      )}
      <dl className="m-0 mt-3 flex flex-col gap-2">
        {steps.map((s) => {
          const pct = row.signedUp > 0 ? Math.round((s.value / row.signedUp) * 100) : 0;
          return (
            <div key={s.id} data-step={s.id}>
              <div className="flex items-baseline justify-between gap-3 text-[13px]">
                <dt className="text-ink-2">{t(`console.marketing.where.metric.${s.id}`)}</dt>
                <dd className="m-0 font-semibold text-ink tnum">
                  {n(s.value)} <span className="font-normal text-ink-3">({percentText(s.value, row.signedUp, lang)})</span>
                </dd>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                <div className={cx('h-full rounded-full')} style={{ width: `${pct}%`, background: CHANNEL_COLOR[row.channel] }} />
              </div>
            </div>
          );
        })}
      </dl>
      {row.money > 0 && <p className="m-0 mt-3 border-t border-line pt-2.5 text-[13px] text-ink-2">{t('console.marketing.where.channels.money', { amount: egp(row.money, lang) })}</p>}
    </li>
  );
}

/** "12 Oct" for a week's Monday (YYYY-MM-DD). */
function shortDay(key: string, lang: string): string {
  return new Date(`${key}T00:00:00Z`).toLocaleDateString(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}
function shortMonth(key: string, lang: string): string {
  return new Date(`${key}-01T00:00:00Z`).toLocaleDateString(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { month: 'short', timeZone: 'UTC' });
}
