import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarClock, ClipboardList, CreditCard, RefreshCw, TrendingUp, UserCheck, UserPlus, Users, Wallet } from 'lucide-react';
import { Button, PageHeader } from '@/ui/primitives';
import { adminApi } from '../api';
import { useAdmin } from '../access';
import { formatEgp, formatNumber, formatPercent, percentChange } from '../format';
import { KpiCard } from '../ui/KpiCard';
import { Section } from '../ui/Section';
import { ErrorState } from '../ui/States';
import { TrendChart, type TrendPoint } from '../ui/TrendChart';
import { useLoader } from '../ui/hooks';

/** Today's numbers at a glance. Every card links to the page that explains it. */
export default function Overview() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const permissions = useAdmin((s) => s.me?.permissions ?? []);
  const { data, error, loading, reload } = useLoader(() => adminApi.overview(), []);
  const canUsers = permissions.includes('users.view');
  const canRequests = permissions.includes('requests.view');
  const canSubs = permissions.includes('subscriptions.view');
  const link = (allowed: boolean, to: string) => (allowed ? to : undefined);

  if (error && !data) return <ErrorState error={error} onRetry={() => void reload()} />;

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
