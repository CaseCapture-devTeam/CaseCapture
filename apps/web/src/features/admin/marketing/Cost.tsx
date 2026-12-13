import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Coins } from 'lucide-react';
import type { AdminMarketingResponse, MarketingCostRow } from '@casecapture/shared';
import { cx } from '@/ui/primitives';
import { formatNumber } from '../format';
import { costToWin, nextThousand, returnPerSpent } from '../marketingLogic';
import { Callout } from '../ui/States';
import { Section } from '../ui/Section';
import { InfoDot, Meaning, NotEnough, Swatch, egp, formatOne, useChannelName } from './common';

type Data = AdminMarketingResponse;

/** Part 2: what each channel cost, which paying dentists it won, what they paid so far, and where the next 1,000 EGP should go. */
export function Cost({ data, lang }: { data: Data; lang: string }) {
  const { t } = useTranslation();
  const name = useChannelName();
  const n = (v: number) => formatNumber(v, lang);
  const { cost } = data;
  const spentAny = cost.channels.some((c) => c.spend > 0);
  const nothing = !spentAny && cost.newPaying === 0 && cost.untaggedSpend === 0;
  const next = nextThousand(cost.channels);
  const totalSpend = cost.channels.reduce((s, c) => s + c.spend, 0);
  const rows = [...cost.channels].sort((a, b) => b.spend - a.spend || b.newPaying - a.newPaying);

  return (
    <div className="flex flex-col gap-6" data-marketing-part="cost">
      {cost.skipped > 0 && <Callout tone="warn">{t('console.marketing.cost.skipped', { n: n(cost.skipped) })}</Callout>}

      <Section
        title={t('console.marketing.cost.next.title')}
        description={t('console.marketing.cost.next.subtitle')}
        actions={<InfoDot label={t('console.marketing.cost.next.title')} lines={[t('console.marketing.cost.next.info')]} />}
      >
        <div data-marketing="next-thousand" className="flex flex-col gap-3">
          <div className="flex items-start gap-3 rounded-xl border border-line bg-surface-2 p-4">
            <Coins className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden />
            <div className="min-w-0 text-[14.5px] leading-relaxed text-ink">
              {next.kind === 'pick' ? (
                <>
                  <p className="m-0 font-bold" data-next="pick">
                    {t('console.marketing.cost.next.pick', { channel: name(next.channel) })}
                  </p>
                  <p className="m-0 mt-1 text-[13.5px] text-ink-2">{t('console.marketing.cost.next.pickBody', { ratio: formatOne(next.ratio, lang), n: n(next.newPaying), compared: n(next.compared) })}</p>
                  {next.thin && <p className="m-0 mt-1.5 text-[13.5px] font-semibold text-warn">{t('console.marketing.cost.next.thin', { n: n(next.newPaying) })}</p>}
                </>
              ) : (
                <p className="m-0 text-ink-2" data-next={next.kind}>
                  {t(`console.marketing.cost.next.${next.kind}`)}
                </p>
              )}
            </div>
          </div>
          <Meaning id="cost-next" means={t('console.marketing.cost.next.means')} action={t('console.marketing.cost.next.action')} />
        </div>
      </Section>

      <Section
        title={t('console.marketing.cost.channels.title')}
        description={t('console.marketing.cost.channels.subtitle', { months: n(data.months) })}
        actions={
          <InfoDot
            label={t('console.marketing.cost.channels.title')}
            lines={[t('console.marketing.cost.info.spend'), t('console.marketing.cost.info.newPaying'), t('console.marketing.cost.info.costToWin'), t('console.marketing.cost.info.money'), t('console.marketing.cost.info.back')]}
          />
        }
      >
        {nothing ? (
          <NotEnough>{t('console.marketing.cost.channels.empty')}</NotEnough>
        ) : (
          <div className="flex flex-col gap-4">
            <ul className="m-0 grid list-none gap-3 p-0 min-[640px]:grid-cols-2 xl:grid-cols-3" data-marketing="cost-cards">
              {rows.map((row) => (
                <CostCard key={row.channel} row={row} lang={lang} />
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line pt-3 text-[13.5px] text-ink-2" data-marketing="cost-totals">
              <span>{t('console.marketing.cost.totals', { spend: egp(totalSpend, lang), paying: n(cost.newPaying), money: egp(cost.money, lang) })}</span>
              {cost.untaggedSpend > 0 && (
                <span className="text-warn" data-marketing="untagged">
                  {t('console.marketing.cost.untagged', { amount: egp(cost.untaggedSpend, lang) })}
                </span>
              )}
            </div>
            <p className="m-0 text-[13px] text-ink-3">
              {t('console.marketing.cost.howTo')}{' '}
              <Link to="/admin/finance" className="font-semibold text-accent-text underline">
                {t('console.marketing.cost.openFinance')}
              </Link>
            </p>
            <Meaning id="cost-channels" means={t('console.marketing.cost.channels.means')} action={t('console.marketing.cost.channels.action')} />
          </div>
        )}
      </Section>
    </div>
  );
}

function CostCard({ row, lang }: { row: MarketingCostRow; lang: string }) {
  const { t } = useTranslation();
  const name = useChannelName();
  const n = (v: number) => formatNumber(v, lang);
  const win = costToWin(row);
  const back = returnPerSpent(row);
  const spent = row.spend > 0;
  const cell = (id: string, label: string, value: string, muted = false) => (
    <div key={id} data-cost={id} className="min-w-0">
      <dt className="text-[12.5px] text-ink-3">{label}</dt>
      <dd className={cx('m-0 mt-0.5 text-[16px] font-bold tnum', muted ? 'text-ink-3' : 'text-ink')}>{value}</dd>
    </div>
  );
  return (
    <li data-channel={row.channel} className="min-w-0 rounded-[var(--radius)] border border-line bg-surface p-4">
      <h3 className="m-0 inline-flex items-center gap-2 text-[15px] font-bold text-ink">
        <Swatch channel={row.channel} />
        {name(row.channel)}
      </h3>
      <dl className="m-0 mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
        {cell('spend', t('console.marketing.cost.metric.spend'), spent ? egp(row.spend, lang) : t('console.marketing.cost.nothingSpent'), !spent)}
        {cell('newPaying', t('console.marketing.cost.metric.newPaying'), n(row.newPaying))}
        {cell('costToWin', t('console.marketing.cost.metric.costToWin'), win === null ? '—' : egp(win, lang), win === null)}
        {cell('money', t('console.marketing.cost.metric.money'), row.money > 0 ? egp(row.money, lang) : '—', row.money === 0)}
      </dl>
      <p className="m-0 mt-3 border-t border-line pt-2.5 text-[13px] text-ink-2" data-cost="back">
        {back === null ? (row.newPaying > 0 ? t('console.marketing.cost.freeWin', { n: n(row.newPaying) }) : t('console.marketing.cost.noReturn')) : t('console.marketing.cost.back', { ratio: formatOne(back, lang) })}
      </p>
    </li>
  );
}
