import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarClock, CreditCard, Download } from 'lucide-react';
import { SUBSCRIPTION_STATUSES, type AdminSubscriptionRowDto } from '@casecapture/shared';
import { Badge, Button, EmptyState, PageHeader } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { billingApi } from '@/features/billing/api';
import { adminApi, saveBlob, type SubscriptionsFilter } from '../api';
import { can, useAdmin } from '../access';
import { errorText } from '../errors';
import { formatDay, formatEgp } from '../format';
import { pickText } from '../labels';
import { activeFilterCount } from '../tableLogic';
import { ConfirmWithReason } from '../ui/ConfirmWithReason';
import { DataTable, LoadMore, type Column } from '../ui/DataTable';
import { FilterBar, SearchInput, SelectField, ToggleChip } from '../ui/FilterBar';
import { SubscriptionStatusBadge } from '../ui/badges';
import { useLoader, usePagedList } from '../ui/hooks';
import { useUrlState } from '../ui/useUrlState';

const DEFAULTS = { status: '', plan: '', expiring: '', q: '' };

/** Every subscription (active, scheduled, expired, cancelled), with an "expiring soon" view and a cancel action. */
export default function Subscriptions() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const nav = useNavigate();
  const permissions = useAdmin((s) => s.me?.permissions);
  const canEdit = can(permissions, 'subscriptions.edit');
  const [f, patch, clear] = useUrlState(DEFAULTS);
  const [cancelling, setCancelling] = useState<AdminSubscriptionRowDto | null>(null);
  const [exporting, setExporting] = useState(false);
  const plans = useLoader(async () => (await billingApi.plans()).plans, []);

  const filter: SubscriptionsFilter = useMemo(() => ({ status: f.status, plan: f.plan, expiringWithinDays: f.expiring, q: f.q }), [f.status, f.plan, f.expiring, f.q]);
  const list = usePagedList((cursor) => adminApi.subscriptions.list({ ...filter, cursor }), (s: AdminSubscriptionRowDto) => s.id, [filter]);
  const active = activeFilterCount(f);

  const exportCsv = async () => {
    setExporting(true);
    try {
      saveBlob(await adminApi.subscriptions.csv(filter), 'subscriptions.csv');
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setExporting(false);
    }
  };

  const columns: Column<AdminSubscriptionRowDto>[] = [
    {
      id: 'dentist',
      header: t('console.subs.colDentist'),
      card: 'title',
      cell: (s) => (
        <div className="min-w-0">
          <Link to={`/admin/users/${s.user.id}`} onClick={(e) => e.stopPropagation()} className="block truncate text-[14.5px] font-bold text-ink hover:text-accent-text hover:underline">
            {s.user.name}
          </Link>
          <span dir="ltr" className="block truncate text-start text-[12.5px] text-ink-3 tnum rtl:text-right">
            {s.user.phone}
          </span>
        </div>
      ),
    },
    {
      id: 'plan',
      header: t('console.subs.colPlan'),
      cell: (s) => (
        <span className="text-start">
          <span className="font-semibold text-ink">{pickText(s.planName, lang)}</span>
          <span className="block text-[12.5px] text-ink-3">{t(`subscription.${s.billing}`)}</span>
        </span>
      ),
    },
    { id: 'status', header: t('console.subs.colStatus'), cell: (s) => <SubscriptionStatusBadge status={s.status} /> },
    {
      id: 'period',
      header: t('console.subs.colPeriod'),
      cell: (s) => (
        <span className="text-start text-[13px] text-ink-2">
          <span className="whitespace-nowrap">
            {formatDay(s.startsAt, lang)} → {formatDay(s.endsAt, lang)}
          </span>
          {s.status === 'active' && s.daysLeft !== null && (
            <span className={`block text-[12.5px] font-semibold ${s.daysLeft <= 7 ? 'text-warn' : 'text-ink-3'}`}>{t('subscription.daysLeft', { count: s.daysLeft })}</span>
          )}
          {s.extraDays > 0 && <span className="block text-[12px] text-ink-3">{t('console.subs.extraDays', { count: s.extraDays })}</span>}
        </span>
      ),
    },
    { id: 'paid', header: t('console.subs.colPaid'), align: 'end', cell: (s) => <span className="tnum">{s.source === 'admin' ? t('console.subs.free') : formatEgp(s.pricePaid, lang)}</span> },
    { id: 'source', header: t('console.subs.colSource'), cell: (s) => <Badge tone={s.source === 'admin' ? 'warn' : 'neutral'}>{t(`console.subs.source.${s.source}`)}</Badge> },
    ...(canEdit
      ? [
          {
            id: 'actions',
            header: <span className="sr-only">{t('console.table.actions')}</span>,
            card: 'hide' as const,
            align: 'end' as const,
            cell: (s: AdminSubscriptionRowDto) =>
              s.status === 'active' || s.status === 'scheduled' ? (
                <Button
                  size="sm"
                  variant="secondary"
                  className="text-danger"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCancelling(s);
                  }}
                >
                  {t('console.subs.cancel')}
                </Button>
              ) : null,
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('console.subs.title')}
        subtitle={t('console.subs.subtitle')}
        actions={
          <Button variant="secondary" loading={exporting} icon={<Download className="size-4" aria-hidden />} onClick={() => void exportCsv()}>
            {t('console.exportCsv')}
          </Button>
        }
      />

      <FilterBar activeCount={active} onClear={clear}>
        <SearchInput value={f.q} onChange={(q) => patch({ q })} label={t('console.subs.search')} placeholder={t('console.subs.searchPh')} />
        <SelectField
          label={t('console.subs.filterStatus')}
          value={f.status}
          onChange={(status) => patch({ status })}
          options={[{ value: '', label: t('console.filters.any') }, ...SUBSCRIPTION_STATUSES.map((s) => ({ value: s, label: t(`console.subStatus.${s}`) }))]}
        />
        <SelectField
          label={t('console.subs.filterPlan')}
          value={f.plan}
          onChange={(plan) => patch({ plan })}
          options={[{ value: '', label: t('console.filters.any') }, ...(plans.data ?? []).map((p) => ({ value: p.code, label: lang === 'ar' ? p.name.ar : p.name.en }))]}
        />
        <div className="flex flex-col gap-1 self-end">
          <ToggleChip pressed={f.expiring === '7'} onClick={() => patch({ expiring: f.expiring === '7' ? '' : '7', ...(f.expiring === '7' ? {} : { status: 'active' }) })}>
            <CalendarClock className="size-4" aria-hidden />
            {t('console.subs.expiring7')}
          </ToggleChip>
        </div>
      </FilterBar>

      <DataTable
        caption={t('console.subs.title')}
        columns={columns}
        rows={list.items}
        rowKey={(s) => s.id}
        loading={list.loading}
        error={list.error}
        onRetry={() => void list.reload()}
        onRowClick={(s) => nav(`/admin/users/${s.user.id}?tab=subscriptions`)}
        empty={<EmptyState icon={<CreditCard className="size-6" aria-hidden />} title={active > 0 ? t('console.subs.emptyFiltered') : t('console.subs.empty')} body={active > 0 ? t('console.subs.emptyFilteredBody') : t('console.subs.emptyBody')} action={active > 0 ? <Button onClick={clear}>{t('console.filters.clear')}</Button> : undefined} />}
        footer={<LoadMore hasMore={list.hasMore} loading={list.loadingMore} error={list.items.length > 0 ? list.error : null} onMore={() => void list.loadMore()} shown={list.items.length} total={list.total} />}
      />

      <ConfirmWithReason
        open={!!cancelling}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={t('console.subs.cancelTitle', { name: cancelling?.user.name ?? '' })}
        description={t('console.subs.cancelBody', { plan: cancelling ? pickText(cancelling.planName, lang) : '' })}
        confirmLabel={t('console.subs.cancel')}
        danger
        onConfirm={async (reason) => {
          const s = cancelling;
          if (!s) return;
          const saved = await adminApi.subscriptions.cancel(s.id, reason);
          list.setItems((cur) => cur.map((x) => (x.id === s.id ? { ...x, ...saved } : x)));
          toast(t('console.subs.cancelled'), { tone: 'ok' });
        }}
      />
    </div>
  );
}
