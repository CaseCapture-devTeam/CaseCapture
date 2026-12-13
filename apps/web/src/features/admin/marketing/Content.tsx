import { useTranslation } from 'react-i18next';
import { MARKETING_CHANNELS, type AdminMarketingResponse } from '@casecapture/shared';
import { formatNumber } from '../format';
import { totalSignups } from '../marketingLogic';
import { Section } from '../ui/Section';
import { BarChart } from '../ui/BarChart';
import { InfoDot, Meaning, NotEnough, Swatch, percentText, useChannelName } from './common';

type Data = AdminMarketingResponse;

/** One small number with its name and its sentence. */
function Stat({ id, label, value, sub }: { id: string; label: string; value: string; sub?: string }) {
  return (
    <div data-stat={id} className="min-w-0 rounded-xl border border-line bg-surface-2 p-3.5">
      <p className="m-0 text-[12.5px] font-semibold text-ink-3">{label}</p>
      <p className="m-0 mt-1 text-[22px] font-bold leading-none text-ink tnum">{value}</p>
      {sub && <p className="m-0 mt-1.5 text-[12.5px] leading-snug text-ink-3">{sub}</p>}
    </div>
  );
}

/** Part 4: the messages sent, the shared cases and what came of them, and the features that spread the product. */
export function Content({ data, lang }: { data: Data; lang: string }) {
  const { t } = useTranslation();
  const name = useChannelName();
  const n = (v: number) => formatNumber(v, lang);
  const { content } = data;
  const share = content.share;
  const sent = content.email.sent + content.whatsapp.contacted + content.inApp.delivered;
  const spread = content.features.filter((f) => f.uses > 0).sort((a, b) => b.uses - a.uses);
  const total = totalSignups(data.channels);
  const ranked = [...data.channels].filter((c) => c.signedUp > 0).sort((a, b) => b.signedUp - a.signedUp || MARKETING_CHANNELS.indexOf(a.channel) - MARKETING_CHANNELS.indexOf(b.channel));

  return (
    <div className="flex flex-col gap-6" data-marketing-part="content">
      <Section
        title={t('console.marketing.content.messages.title')}
        description={t('console.marketing.content.messages.subtitle', { months: n(data.months) })}
        actions={<InfoDot label={t('console.marketing.content.messages.title')} lines={[t('console.marketing.content.info.email'), t('console.marketing.content.info.whatsapp'), t('console.marketing.content.info.inApp')]} />}
      >
        {sent === 0 && content.email.failed === 0 ? (
          <NotEnough>{t('console.marketing.content.messages.empty')}</NotEnough>
        ) : (
          <div className="flex flex-col gap-4" data-marketing="messages">
            <div className="grid gap-3 min-[520px]:grid-cols-2 xl:grid-cols-4">
              <Stat id="email" label={t('console.marketing.content.messages.email')} value={n(content.email.sent)} sub={t('console.marketing.content.messages.emailSub', { campaigns: n(content.email.campaigns), failed: n(content.email.failed) })} />
              <Stat id="whatsapp" label={t('console.marketing.content.messages.whatsapp')} value={n(content.whatsapp.contacted)} sub={t('console.marketing.content.messages.whatsappSub', { campaigns: n(content.whatsapp.campaigns) })} />
              <Stat
                id="inApp"
                label={t('console.marketing.content.messages.inApp')}
                value={n(content.inApp.delivered)}
                sub={t('console.marketing.content.messages.inAppSub', { seen: percentText(content.inApp.seen, content.inApp.delivered, lang), clicked: percentText(content.inApp.clicked, content.inApp.delivered, lang) })}
              />
              <Stat id="opens" label={t('console.marketing.content.messages.opens')} value="—" sub={t('console.marketing.content.messages.opensSub')} />
            </div>
            <Meaning id="content-messages" means={t('console.marketing.content.messages.means')} action={t('console.marketing.content.messages.action')} />
          </div>
        )}
      </Section>

      <Section
        title={t('console.marketing.content.share.title')}
        description={t('console.marketing.content.share.subtitle', { months: n(data.months) })}
        actions={<InfoDot label={t('console.marketing.content.share.title')} lines={[t('console.marketing.content.info.shareFunnel'), t('console.marketing.content.info.forward')]} />}
      >
        {share.linksCreated === 0 && share.visits === 0 ? (
          <NotEnough>{t('console.marketing.content.share.empty')}</NotEnough>
        ) : (
          <div className="flex flex-col gap-4" data-marketing="share">
            <div className="grid gap-3 min-[520px]:grid-cols-3 xl:grid-cols-6">
              <Stat id="created" label={t('console.marketing.content.share.created')} value={n(share.linksCreated)} />
              <Stat id="opened" label={t('console.marketing.content.share.opened')} value={n(share.linksOpened)} sub={t('console.marketing.content.share.openedSub', { pct: percentText(share.linksOpened, share.linksCreated, lang) })} />
              <Stat id="visits" label={t('console.marketing.content.share.visits')} value={n(share.visits)} />
              <Stat id="forward" label={t('console.marketing.content.share.forward')} value={n(share.ctaForward)} sub={t('console.marketing.content.share.forwardSub', { pct: percentText(share.ctaForward, share.visits, lang) })} />
              <Stat id="taps" label={t('console.marketing.content.share.taps')} value={n(share.ctaSignup)} sub={t('console.marketing.content.share.tapsSub', { pct: percentText(share.ctaSignup, share.visits, lang) })} />
              <Stat id="signedUp" label={t('console.marketing.content.share.signedUp')} value={n(share.signedUp)} sub={t('console.marketing.content.share.signedUpSub', { first: n(share.firstCase), paid: n(share.paid) })} />
            </div>
            <Meaning id="content-share" means={t('console.marketing.content.share.means')} action={t('console.marketing.content.share.action')} />
          </div>
        )}
      </Section>

      <Section
        title={t('console.marketing.content.spread.title')}
        description={t('console.marketing.content.spread.subtitle', { months: n(data.months) })}
        actions={<InfoDot label={t('console.marketing.content.spread.title')} lines={[t('console.marketing.content.info.spread')]} />}
      >
        <div className="flex flex-col gap-4" data-marketing="spread">
          <div className="grid gap-3 min-[520px]:grid-cols-3">
            <Stat id="portfolios" label={t('console.marketing.content.spread.portfolios')} value={n(content.portfolios.published)} sub={t('console.marketing.content.spread.portfoliosSub', { fresh: n(content.portfolios.newInRange), opens: n(content.portfolios.opensSoFar) })} />
            <Stat id="videos" label={t('console.marketing.content.spread.videos')} value={n(usesOf(content, 'case_video_made'))} sub={t('console.marketing.content.spread.videosSub', { shared: n(usesOf(content, 'case_video_shared')) })} />
            <Stat id="samples" label={t('console.marketing.content.spread.samples')} value={n(usesOf(content, 'sample_case_open'))} sub={t('console.marketing.content.spread.samplesSub', { exported: n(usesOf(content, 'sample_case_export')) })} />
          </div>
          {spread.length === 0 ? (
            <NotEnough>{t('console.marketing.content.spread.empty')}</NotEnough>
          ) : (
            <BarChart
              items={spread.map((f) => ({ key: f.feature, label: t(`console.marketing.content.feature.${f.feature}`), value: f.uses, hint: t('console.marketing.content.spread.dentists', { n: n(f.dentists) }) }))}
              title={t('console.marketing.content.spread.chartTitle')}
              lang={lang}
            />
          )}
          <Meaning id="content-spread" means={t('console.marketing.content.spread.means')} action={t('console.marketing.content.spread.action')} />
        </div>
      </Section>

      <Section
        title={t('console.marketing.content.top.title')}
        description={t('console.marketing.content.top.subtitle')}
        actions={<InfoDot label={t('console.marketing.content.top.title')} lines={[t('console.marketing.content.info.top')]} />}
      >
        {ranked.length === 0 ? (
          <NotEnough>{t('console.marketing.content.top.empty')}</NotEnough>
        ) : (
          <div className="flex flex-col gap-4" data-marketing="top">
            <ol className="m-0 flex list-none flex-col divide-y divide-line p-0">
              {ranked.map((c, i) => (
                <li key={c.channel} data-top={c.channel} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-2 text-[13px] font-bold text-ink-2 tnum">{n(i + 1)}</span>
                  <span className="inline-flex min-w-0 flex-1 items-center gap-2 text-[14px] font-semibold text-ink">
                    <Swatch channel={c.channel} />
                    {t(`console.marketing.content.top.what.${c.channel}`)}
                  </span>
                  <span className="text-end text-[13.5px] text-ink-2 tnum">
                    {t('console.marketing.content.top.row', { n: n(c.signedUp), pct: percentText(c.signedUp, total, lang), paid: n(c.paid) })}
                  </span>
                </li>
              ))}
            </ol>
            <p className="m-0 text-[12.5px] text-ink-3">{t('console.marketing.content.top.note', { name: name('direct') })}</p>
            <Meaning id="content-top" means={t('console.marketing.content.top.means')} action={t('console.marketing.content.top.action')} />
          </div>
        )}
      </Section>
    </div>
  );
}

const usesOf = (content: Data['content'], feature: string): number => content.features.find((f) => f.feature === feature)?.uses ?? 0;

