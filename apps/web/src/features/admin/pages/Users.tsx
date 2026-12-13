import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Download, MessageCircle, Users as UsersIcon } from 'lucide-react';
import { GOVERNORATES, type AdminUserRowDto } from '@casecapture/shared';
import { Button, EmptyState, PageHeader } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { billingApi } from '@/features/billing/api';
import { adminApi, saveBlob, type UsersFilter } from '../api';
import { can, useAdmin } from '../access';
import { errorText } from '../errors';
import { formatDay, formatNumber, relativeDays, whatsappLink } from '../format';
import { useContent } from '@/features/content/store';
import { governorateLabel, specialtyIds, specialtyLabel } from '../labels';
import { activeFilterCount, type SortState } from '../tableLogic';
import { DataTable, LoadMore, type Column } from '../ui/DataTable';
import { FilterBar, SearchInput, SelectField } from '../ui/FilterBar';
import { AccountStatusBadge, PlanBadge, RoleBadge } from '../ui/badges';
import { useLoader, usePagedList } from '../ui/hooks';
import { useUrlState } from '../ui/useUrlState';

const DEFAULTS = { q: '', plan: '', status: '', specialty: '', governorate: '', activeWithin: '', casesMin: '', role: '', sort: 'createdAt', dir: 'desc' };
const SORT_KEYS = ['createdAt', 'lastActive', 'name', 'casesTotal'] as const;

/** Dentists: search, filter, sort, page and export. Click a row for the full profile. */
export default function Users() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const content = useContent((s) => s.doc);
  const nav = useNavigate();
  const permissions = useAdmin((s) => s.me?.permissions);
  // A role without `users.contact` (the Developer) sees no phone or e-mail and searches by name only; without `users.billing` no plan or money columns. The server leaves those parts out as well.
  const showContact = can(permissions, 'users.contact');
  const showBilling = can(permissions, 'users.billing');
  const [f, patch, clear] = useUrlState(DEFAULTS);
  const [exporting, setExporting] = useState(false);
  const plans = useLoader(async () => (await billingApi.plans()).plans, []);

  const sort: SortState = { id: (SORT_KEYS as readonly string[]).includes(f.sort) ? f.sort : 'createdAt', dir: f.dir === 'asc' ? 'asc' : 'desc' };
  const filter: UsersFilter = useMemo(
    () => ({ q: f.q, plan: f.plan, status: f.status, specialty: f.specialty, governorate: f.governorate, activeWithin: f.activeWithin, casesMin: f.casesMin, role: f.role, sort: sort.id, dir: sort.dir }),
    [f.q, f.plan, f.status, f.specialty, f.governorate, f.activeWithin, f.casesMin, f.role, sort.id, sort.dir],
  );
  const list = usePagedList((cursor) => adminApi.users.list({ ...filter, cursor, limit: 50 }), (u: AdminUserRowDto) => u.id, [filter]);
  const active = activeFilterCount(f, ['sort', 'dir']);

  const exportCsv = async () => {
    setExporting(true);
    try {
      saveBlob(await adminApi.users.csv(filter), 'users.csv');
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setExporting(false);
    }
  };

  const all = { value: '', label: t('console.filters.any') };
  const planOptions = [
    all,
    { value: 'trial', label: t('console.plan.trial') },
    { value: 'none', label: t('console.users.noPlan') },
    ...(plans.data ?? []).map((p) => ({ value: p.code, label: lang === 'ar' ? p.name.ar : p.name.en })),
  ];

  const planColumn: Column<AdminUserRowDto> = {
      id: 'plan',
      header: t('console.users.colPlan'),
      cell: (u) => (
        <div className="flex flex-col items-start gap-1 sm:items-start">
          <PlanBadge planCode={u.planCode} name={plans.data?.find((p) => p.code === u.planCode)?.name[lang === 'ar' ? 'ar' : 'en']} />
          {u.subEndsAt && <span className="text-[12px] text-ink-3">{t('console.users.endsOn', { date: formatDay(u.subEndsAt, lang) })}</span>}
        </div>
      ),
  };
  const contactColumn: Column<AdminUserRowDto> = {
      id: 'contact',
      header: t('console.users.colContact'),
      card: 'hide',
      className: 'w-12',
      cell: (u) => (
        <a
          href={whatsappLink(u.phone)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          aria-label={t('console.users.whatsappTo', { name: u.name })}
          title={t('console.users.whatsapp')}
          className="grid size-9 place-items-center rounded-lg text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-accent-text"
        >
          <MessageCircle className="size-[18px]" aria-hidden />
        </a>
      ),
  };

  const columns: Column<AdminUserRowDto>[] = [
    {
      id: 'name',
      header: t('console.users.colDentist'),
      sortable: true,
      card: 'title',
      cell: (u) => (
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <Link to={`/admin/users/${u.id}`} onClick={(e) => e.stopPropagation()} className="truncate text-[14.5px] font-bold text-ink hover:text-accent-text hover:underline pointer-coarse:-my-2.5 pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center">
              {u.name}
            </Link>
            {u.role !== 'user' && <RoleBadge role={u.role} />}
          </div>
          {showContact && (
            <>
              <div dir="ltr" className="truncate text-start text-[12.5px] text-ink-3 rtl:text-right">
                {u.email}
              </div>
              <div dir="ltr" className="truncate text-start text-[12.5px] text-ink-3 tnum rtl:text-right">
                {u.phone}
              </div>
            </>
          )}
        </div>
      ),
    },
    ...(showBilling ? [planColumn] : []),
    { id: 'status', header: t('console.users.colStatus'), cell: (u) => <AccountStatusBadge status={u.status} /> },
    {
      id: 'casesTotal',
      header: t('console.users.colCases'),
      sortable: true,
      firstSort: 'desc',
      cell: (u) => (
        <span className="tnum">
          <span className="font-semibold text-ink">{formatNumber(u.casesTotal, lang)}</span>
          {showBilling && <span className="block text-[12px] text-ink-3">{u.planCode === 'trial' ? t('console.users.trialUsed', { used: u.trialUsed, limit: u.trialLimit }) : t('console.users.periodUsed', { used: u.casesUsedThisPeriod })}</span>}
        </span>
      ),
    },
    {
      id: 'profile',
      header: t('console.users.colProfile'),
      cell: (u) => (
        <span className="text-[13px]">
          <span className="block text-ink">{specialtyLabel(u.mainSpecialty, lang, content)}</span>
          <span className="block text-ink-3">{governorateLabel(t, u.governorate)}</span>
        </span>
      ),
    },
    { id: 'lastActive', header: t('console.users.colLastActive'), sortable: true, firstSort: 'desc', cell: (u) => <span className="whitespace-nowrap text-[13px] text-ink-2">{relativeDays(u.lastActiveAt, lang)}</span> },
    { id: 'createdAt', header: t('console.users.colJoined'), sortable: true, firstSort: 'desc', cell: (u) => <span className="whitespace-nowrap text-[13px] text-ink-2">{formatDay(u.createdAt, lang)}</span> },
    ...(showContact ? [contactColumn] : []),
  ];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('console.users.title')}
        subtitle={list.total !== null ? t('console.users.subtitleTotal', { total: formatNumber(list.total, lang) }) : t('console.users.subtitle')}
        actions={
          can(permissions, 'users.view') && (
            <Button variant="secondary" loading={exporting} icon={<Download className="size-4" aria-hidden />} onClick={() => void exportCsv()}>
              {t('console.exportCsv')}
            </Button>
          )
        }
      />

      <FilterBar activeCount={active} onClear={clear}>
        <SearchInput value={f.q} onChange={(q) => patch({ q })} label={t('console.users.search')} placeholder={showContact ? t('console.users.searchPh') : t('console.users.searchNamePh')} />
        {showBilling && <SelectField label={t('console.users.filterPlan')} value={f.plan} onChange={(plan) => patch({ plan })} options={planOptions} />}
        <SelectField
          label={t('console.users.filterStatus')}
          value={f.status}
          onChange={(status) => patch({ status })}
          options={[all, { value: 'active', label: t('console.status.active') }, { value: 'suspended', label: t('console.status.suspended') }]}
        />
        <SelectField
          label={t('console.users.filterSpecialty')}
          value={f.specialty}
          onChange={(specialty) => patch({ specialty })}
          options={[all, ...specialtyIds(content).map((id) => ({ value: id, label: specialtyLabel(id, lang, content) }))]}
        />
        <SelectField
          label={t('console.users.filterGovernorate')}
          value={f.governorate}
          onChange={(governorate) => patch({ governorate })}
          options={[all, ...GOVERNORATES.map((g) => ({ value: g, label: governorateLabel(t, g) }))]}
        />
        <SelectField
          label={t('console.users.filterActive')}
          value={f.activeWithin}
          onChange={(activeWithin) => patch({ activeWithin })}
          options={[all, { value: '7', label: t('console.users.activeDays', { count: 7 }) }, { value: '30', label: t('console.users.activeDays', { count: 30 }) }, { value: '90', label: t('console.users.activeDays', { count: 90 }) }]}
        />
        <SelectField
          label={t('console.users.filterRole')}
          value={f.role}
          onChange={(role) => patch({ role })}
          options={[all, { value: 'user', label: t('console.users.roleDentists') }, { value: 'staff', label: t('console.users.roleStaff') }]}
        />
        <div className="flex w-28 flex-col gap-1">
          <label htmlFor="cases-min" className="text-[12px] font-semibold text-ink-3">
            {t('console.users.filterCasesMin')}
          </label>
          <input
            id="cases-min"
            type="number"
            min={0}
            inputMode="numeric"
            value={f.casesMin}
            onChange={(e) => patch({ casesMin: e.target.value })}
            className="h-10 w-full rounded-[10px] border border-line bg-surface px-3 text-[14.5px] text-ink tnum hover:border-line-strong focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/20"
          />
        </div>
      </FilterBar>

      <DataTable
        caption={t('console.users.title')}
        columns={columns}
        rows={list.items}
        rowKey={(u) => u.id}
        loading={list.loading}
        error={list.error}
        onRetry={() => void list.reload()}
        sort={sort}
        onSort={(s) => patch({ sort: s.id, dir: s.dir })}
        onRowClick={(u) => nav(`/admin/users/${u.id}`)}
        empty={
          <EmptyState
            icon={<UsersIcon className="size-6" aria-hidden />}
            title={active > 0 ? t('console.users.emptyFiltered') : t('console.users.empty')}
            body={active > 0 ? t('console.users.emptyFilteredBody') : t('console.users.emptyBody')}
            action={active > 0 ? <Button onClick={clear}>{t('console.filters.clear')}</Button> : undefined}
          />
        }
        footer={<LoadMore hasMore={list.hasMore} loading={list.loadingMore} error={list.items.length > 0 ? list.error : null} onMore={() => void list.loadMore()} shown={list.items.length} total={list.total} />}
      />
    </div>
  );
}
