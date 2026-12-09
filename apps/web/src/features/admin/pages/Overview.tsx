import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarClock, ChevronRight, ClipboardList, CreditCard, FileDown, Gift, PiggyBank, RefreshCw, Share2, TrendingUp, TriangleAlert, UserCheck, UserPlus, Users, Wallet } from 'lucide-react';
import { Button, PageHeader } from '@/ui/primitives';
import { adminApi } from '../api';
import { useAdmin } from '../access';
import { errorText } from '../errors';
import { formatEgp, formatNumber, formatPercent, percentChange } from '../format';
import { Conclusions } from '../insights/ConclusionList';
import { KpiCard } from '../ui/KpiCard';
import { Section } from '../ui/Section';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { TrendChart, type TrendPoint } from '../ui/TrendChart';
import { useLoader } from '../ui/hooks';

/** Today's numbers at a glance. Every card links to the page that explains it. */
export default function Overview() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const permissions = useAdmin((s) => s.me?.permissions ?? []);
  const { data, error, loading, reload } = useLoader(() => adminApi.overview(), []);
  // The owner reads "what the numbers say" (last 30 days) first. Only asked for when the role may see Insights.
  const canInsights = permissions.includes('insights.view');
  const insights = useLoader(() => (canInsights ? adminApi.insights(30) : Promise.resolve(null)), [canInsights]);
  const canUsers = permissions.includes('users.view');
  const canRequests = permissions.includes('requests.view');
  const canSubs = permissions.includes('subscriptions.view');
  const link = (allowed: boolean, to: string) => (allowed ? to : undefined);

  if (error && !data) return <ErrorState error={error} onRetry={() => void reload()} />;

  const rangeText = (r: number) => t('console.insights.range', { count: r, n: formatNumber(r, lang) });
  const n = (v: number | undefined) => (v === undefined ? '' : formatNumber(v, lang));
  const revenueDelta = data ? percentChange(data.revenue.thisMonth, data.revenue.lastMonth) : null;
  const conv = data?.conversion;
  const trend: TrendPoint[] = (data?.trend ?? []).map((p) => ({ date: p.date, signups: p.signups, exports: p.exports }));
  const totalSignups = trend.reduce((s, p) => s + Number(p.signups), 0);
  const totalExports = trend.reduce((s, p) => s + Number(p.exports), 0);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('console.overview.title')}
        subtitle={t('console.overview.subtitle')}
        actions={
          <Button variant="secondary" loading={loading && !!data} icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void reload()}>
            {t('console.refresh')}
          </Button>
        }
      />

      {canInsights && (
        <section aria-label={t('console.insights.say.title')} className="flex flex-col gap-3">
          {insights.error && !insights.data ? (
            <Callout tone="danger">
              {errorText(t, insights.error)}{' '}
              <button type="button" className="font-bold underline" onClick={() => void insights.reload()}>
                {t('common.retry')}
              </button>
            </Callout>
          ) : !insights.data ? (
            <LoadingBlock rows={2} />
          ) : insights.data.totals.dentists === 0 ? null : (
            <>
              <Conclusions data={insights.data} lang={lang} rangeText={rangeText} permissions={permissions} description={t('console.overview.insightsSubtitle')} />
              <Link to="/admin/insights" className="inline-flex min-h-11 items-center gap-1 self-start rounded-lg px-1 text-[14px] font-bold text-accent-text hover:underline">
                {t('console.overview.insightsLink')}
                <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
              </Link>
            </>
          )}
        </section>
      )}

      <section aria-label={t('console.overview.kpis')} className="grid grid-cols-1 gap-4 min-[520px]:grid-cols-2 xl:grid-cols-4">
        <KpiCard loading={loading && !data} icon={<Users />} label={t('console.overview.totalDentists')} value={n(data?.users.total)} to={link(canUsers, '/admin/users')} />
        <KpiCard
          loading={loading && !data}
          icon={<UserPlus />}
          tone="accent"
          label={t('console.overview.newDentists')}
          value={n(data?.users.new7)}
          hint={t('console.overview.newHint', { last7: n(data?.users.new7), last30: n(data?.users.new30) })}
          to={link(canUsers, '/admin/users?sort=createdAt&dir=desc')}
        />
        <KpiCard
          loading={loading && !data}
          icon={<UserCheck />}
          label={t('console.overview.activeDentists')}
          value={n(data?.users.active7)}
          hint={t('console.overview.activeHint', { last30: n(data?.users.active30) })}
          to={link(canUsers, '/admin/users?activeWithin=7&sort=lastActive&dir=desc')}
        />
        <KpiCard loading={loading && !data} icon={<CreditCard />} tone="ok" label={t('console.overview.paying')} value={n(data?.users.paying)} to={link(canSubs, '/admin/subscriptions?status=active')} />
        <KpiCard
          loading={loading && !data}
          icon={<Wallet />}
          tone="accent"
          label={t('console.overview.revenue')}
          value={data ? formatEgp(data.revenue.thisMonth, lang) : ''}
          delta={data ? revenueDelta : undefined}
          deltaLabel={(d) => (d === null ? t('console.overview.noBaseline') : formatPercent(d, lang, true))}
          hint={data ? t('console.overview.revenueLast', { amount: formatEgp(data.revenue.lastMonth, lang) }) : undefined}
          to={link(canRequests, '/admin/requests?status=approved')}
        />
        <KpiCard
          loading={loading && !data}
          icon={<TrendingUp />}
          label={t('console.overview.conversion')}
          value={conv?.trialToPaid30d == null ? '—' : formatPercent(conv.trialToPaid30d * 100, lang)}
          hint={conv ? t('console.overview.conversionHint', { converted: n(conv.converted30), registered: n(conv.registered30) }) : undefined}
          to={link(canSubs, '/admin/subscriptions')}
        />
        <KpiCard
          loading={loading && !data}
          icon={<Share2 />}
          tone="accent"
          label={t('console.overview.fromShares')}
          value={n(conv?.sources30.share)}
          hint={conv ? t('console.overview.fromSharesHint', { total: n(conv.sourcesTotal.share) }) : undefined}
        />
        <KpiCard
          loading={loading && !data}
          icon={<FileDown />}
          label={t('console.overview.fromFiles')}
          value={n(conv?.sources30.file)}
          hint={conv ? t('console.overview.fromFilesHint', { total: n(conv.sourcesTotal.file) }) : undefined}
        />
        <KpiCard
          loading={loading && !data}
          icon={<ClipboardList />}
          tone={data && data.pending.requests > 0 ? 'warn' : 'neutral'}
          label={t('console.overview.pending')}
          value={n(data?.pending.requests)}
          hint={data && data.pending.requests > 0 ? t('console.overview.pendingHint') : t('console.overview.pendingNone')}
          to={link(canRequests, '/admin/requests?status=pending')}
        />
        <KpiCard
          loading={loading && !data}
          icon={<CalendarClock />}
          tone={data && data.expiring7.count > 0 ? 'warn' : 'neutral'}
          label={t('console.overview.expiring')}
          value={n(data?.expiring7.count)}
          hint={t('console.overview.expiringHint')}
          to={link(canSubs, '/admin/subscriptions?expiring=7&status=active')}
        />
      </section>

      <section aria-label={t('console.overview.walletTitle')} className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          loading={loading && !data}
          icon={<Wallet />}
          tone="accent"
          label={t('console.overview.topupRevenue')}
          value={data ? formatEgp(data.wallet.topupRevenueThisMonth, lang) : ''}
          hint={t('console.overview.topupRevenueHint')}
          to={link(canRequests, '/admin/requests?status=approved&kind=topup')}
        />
        <KpiCard
          loading={loading && !data}
          icon={<PiggyBank />}
          label={t('console.overview.balanceHeld')}
          value={data ? formatEgp(data.wallet.balanceHeld, lang) : ''}
          hint={t('console.overview.balanceHeldHint')}
        />
        <KpiCard
          loading={loading && !data}
          icon={<TriangleAlert />}
          tone={data && data.wallet.negativeBalances > 0 ? 'warn' : 'neutral'}
          label={t('console.overview.negativeBalances')}
          value={n(data?.wallet.negativeBalances)}
          hint={t('console.overview.negativeBalancesHint')}
        />
        <KpiCard
          loading={loading && !data}
          icon={<Gift />}
          label={t('console.overview.referrals')}
          value={n(data?.referrals.rewardedThisMonth)}
          hint={data ? t('console.overview.referralsHint', { signups: n(data.referrals.signedUpThisMonth) }) : ''}
        />
        {data && data.wallet.topReuse.length > 0 && (
          <div className="rounded-[var(--radius)] border border-line bg-surface p-4 sm:col-span-2 sm:p-5 xl:col-span-4">
            <h3 className="text-[13px] font-semibold text-ink-3">{t('console.overview.topReuse')}</h3>
            <ul className="mt-2 divide-y divide-line">
              {data.wallet.topReuse.map((u) => {
                const cls = 'flex min-h-11 items-center justify-between gap-3 py-2 text-[14.5px] font-medium text-ink';
                const inner = (
                  <>
                    <span className="min-w-0 truncate">{u.name}</span>
                    <span className="shrink-0 rounded-full bg-warn-soft px-2 py-0.5 text-[12.5px] font-bold text-warn tnum">{t('console.overview.reuseFlags', { count: u.flags })}</span>
                  </>
                );
                return (
                  <li key={u.userId}>
                    {canUsers ? (
                      <Link to={`/admin/users/${u.userId}?tab=wallet`} className={`${cls} hover:text-accent-text`}>
                        {inner}
                      </Link>
                    ) : (
                      <div className={cls}>{inner}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>

      <Section
        title={t('console.overview.trendTitle')}
        description={t('console.overview.trendSubtitle')}
        actions={data ? <span className="text-[12.5px] text-ink-3">{t('console.overview.syncEvents', { n: formatNumber(data.sync.events24h, lang) })}</span> : undefined}
      >
        {loading && !data ? (
          <div className="h-[290px] animate-pulse rounded-xl bg-surface-2 motion-reduce:animate-none" aria-busy />
        ) : (
          <TrendChart
            lang={lang}
            data={trend}
            title={t('console.overview.trendTitle')}
            description={t('console.overview.trendDesc', { signups: formatNumber(totalSignups, lang), exports: formatNumber(totalExports, lang) })}
            series={[
              { key: 'signups', label: t('console.overview.signups'), color: 'var(--chart-1)', area: true },
              { key: 'exports', label: t('console.overview.exports'), color: 'var(--chart-2)', dashed: true },
            ]}
          />
        )}
      </Section>

      {data && (data.pending.requests > 0 || data.expiring7.count > 0) && (
        <Section title={t('console.overview.attention')}>
          <ul className="flex flex-col divide-y divide-line">
            {data.pending.requests > 0 && canRequests && (
              <li>
                <Link to="/admin/requests?status=pending" className="flex min-h-12 items-center justify-between gap-3 py-2 text-[14.5px] font-medium text-ink hover:text-accent-text">
                  <span>{t('console.overview.attentionPending', { count: data.pending.requests })}</span>
                  <span aria-hidden className="text-ink-3 rtl:rotate-180">›</span>
                </Link>
              </li>
            )}
            {data.expiring7.count > 0 && canSubs && (
              <li>
                <Link to="/admin/subscriptions?expiring=7&status=active" className="flex min-h-12 items-center justify-between gap-3 py-2 text-[14.5px] font-medium text-ink hover:text-accent-text">
                  <span>{t('console.overview.attentionExpiring', { count: data.expiring7.count })}</span>
                  <span aria-hidden className="text-ink-3 rtl:rotate-180">›</span>
                </Link>
              </li>
            )}
          </ul>
        </Section>
      )}
    </div>
  );
}
