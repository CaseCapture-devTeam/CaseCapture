import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Download, ScrollText } from 'lucide-react';
import type { AuditRowDto } from '@casecapture/shared';
import { Badge, Button, EmptyState, PageHeader, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { adminApi, saveBlob, type AuditFilter } from '../api';
import { can, useAdmin } from '../access';
import { errorText } from '../errors';
import { dateInputToIso, formatStamp } from '../format';
import { AUDIT_ACTIONS, auditActionLabel } from '../labels';
import { activeFilterCount } from '../tableLogic';
import { DataTable, LoadMore, type Column } from '../ui/DataTable';
import { DateField, FilterBar, SelectField } from '../ui/FilterBar';
import { JsonDiff } from '../ui/JsonDiff';
import { useLoader, usePagedList } from '../ui/hooks';
import { useUrlState } from '../ui/useUrlState';

const DEFAULTS = { actor: '', action: '', targetType: '', targetId: '', from: '', to: '' };
const TARGET_TYPES = ['user', 'plan', 'pack', 'settings', 'invite', 'roles', 'subscription', 'payment_request', 'export', 'support_thread'];

/** Everything staff did, newest first: who, what, to whom, and the before → after of each change. */
export default function Audit() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const permissions = useAdmin((s) => s.me?.permissions);
  const [f, patch, clear] = useUrlState(DEFAULTS);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState(false);
  // The actor list needs the team permission; without it the actor can still be picked by clicking a name in the table.
  const team = useLoader(async () => (can(permissions, 'team.manage') ? (await adminApi.team.get()).members : []), []);

  const filter: AuditFilter = useMemo(
    () => ({ actor: f.actor, action: f.action, targetType: f.targetType, targetId: f.targetId, from: dateInputToIso(f.from, 'start'), to: dateInputToIso(f.to, 'end') }),
    [f.actor, f.action, f.targetType, f.targetId, f.from, f.to],
  );
  const list = usePagedList((cursor) => adminApi.audit.list({ ...filter, cursor }), (r: AuditRowDto) => r.id, [filter]);
  const active = activeFilterCount(f);

  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const exportCsv = async () => {
    setExporting(true);
    try {
      saveBlob(await adminApi.audit.csv(filter), 'audit-log.csv');
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setExporting(false);
    }
  };

  const actorOptions = [{ value: '', label: t('console.filters.any') }, ...(team.data ?? []).map((m) => ({ value: m.id, label: m.name }))];
  const actionOptions = [{ value: '', label: t('console.filters.any') }, ...AUDIT_ACTIONS.map((a) => ({ value: a, label: auditActionLabel(t, a) }))];

  const columns: Column<AuditRowDto>[] = [
    { id: 'when', header: t('console.audit.colWhen'), card: 'title', cell: (r) => <span className="whitespace-nowrap text-[13px] font-medium text-ink-2 tnum">{formatStamp(r.createdAt, lang)}</span> },
    {
      id: 'actor',
      header: t('console.audit.colActor'),
      cell: (r) =>
        r.actor ? (
          <button type="button" onClick={() => patch({ actor: r.actor!.id })} title={t('console.audit.filterByActor')} className="max-w-[14rem] truncate text-start text-[13.5px] font-semibold text-ink hover:text-accent-text hover:underline">
            {r.actor.name}
            <span dir="ltr" className="block truncate text-[12px] font-normal text-ink-3">{r.actor.email}</span>
          </button>
        ) : (
          <span className="text-[13px] text-ink-3">{t('console.audit.system')}</span>
        ),
    },
    {
      id: 'action',
      header: t('console.audit.colAction'),
      cell: (r) => (
        <span className="text-start">
          <span className="block text-[13.5px] font-semibold text-ink">{auditActionLabel(t, r.action)}</span>
          <span dir="ltr" className="block text-start text-[11.5px] text-ink-3 rtl:text-right">{r.action}</span>
        </span>
      ),
    },
    {
      id: 'target',
      header: t('console.audit.colTarget'),
      cell: (r) => (
        <span className="text-start text-[13px]">
          <Badge>{t(`console.audit.type.${r.targetType}`, { defaultValue: r.targetType })}</Badge>
          {r.targetType === 'user' && can(permissions, 'users.view') ? (
            <Link to={`/admin/users/${r.targetId}`} dir="ltr" className="mt-1 block max-w-[10rem] truncate text-start text-[12px] text-accent-text hover:underline rtl:text-right">
              {r.targetId}
            </Link>
          ) : (
            <span dir="ltr" className="mt-1 block max-w-[10rem] truncate text-start text-[12px] text-ink-3 rtl:text-right">{r.targetId}</span>
          )}
        </span>
      ),
    },
    {
      id: 'details',
      header: <span className="sr-only">{t('console.audit.details')}</span>,
      align: 'end',
      card: 'hide',
      cell: (r) => (
        <Button size="sm" variant="ghost" aria-expanded={open.has(r.id)} onClick={() => toggle(r.id)} icon={<ChevronDown className={cx('size-4 transition-transform duration-150', open.has(r.id) && 'rotate-180')} aria-hidden />} className="flex-row-reverse">
          {t('console.audit.details')}
        </Button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('console.audit.title')}
        subtitle={t('console.audit.subtitle')}
        actions={
          <Button variant="secondary" loading={exporting} icon={<Download className="size-4" aria-hidden />} onClick={() => void exportCsv()}>
            {t('console.exportCsv')}
          </Button>
        }
      />

      <FilterBar activeCount={active} onClear={clear}>
        {can(permissions, 'team.manage') && <SelectField label={t('console.audit.filterActor')} value={f.actor} onChange={(actor) => patch({ actor })} options={actorOptions} />}
        <SelectField label={t('console.audit.filterAction')} value={f.action} onChange={(action) => patch({ action })} options={actionOptions} className="min-w-[13rem]" />
        <SelectField
          label={t('console.audit.filterTarget')}
          value={f.targetType}
          onChange={(targetType) => patch({ targetType })}
          options={[{ value: '', label: t('console.filters.any') }, ...TARGET_TYPES.map((x) => ({ value: x, label: t(`console.audit.type.${x}`) }))]}
        />
        <DateField label={t('console.audit.from')} value={f.from} onChange={(from) => patch({ from })} />
        <DateField label={t('console.audit.to')} value={f.to} onChange={(to) => patch({ to })} />
      </FilterBar>
      {f.actor && !team.data?.some((m) => m.id === f.actor) && (
        <p className="text-[13px] text-ink-3">
          {t('console.audit.actorFiltered')}{' '}
          <button type="button" onClick={() => patch({ actor: '' })} className="font-semibold text-accent-text hover:underline">
            {t('console.filters.clear')}
          </button>
        </p>
      )}

      <DataTable
        caption={t('console.audit.title')}
        columns={columns}
        rows={list.items}
        rowKey={(r) => r.id}
        loading={list.loading}
        error={list.error}
        onRetry={() => void list.reload()}
        onRowClick={(r) => toggle(r.id)}
        expanded={(r) => (open.has(r.id) ? <JsonDiff before={r.before} after={r.after} data={r.data} /> : null)}
        empty={<EmptyState icon={<ScrollText className="size-6" aria-hidden />} title={active > 0 ? t('console.audit.emptyFiltered') : t('console.audit.empty')} body={t('console.audit.emptyBody')} action={active > 0 ? <Button onClick={clear}>{t('console.filters.clear')}</Button> : undefined} />}
        footer={<LoadMore hasMore={list.hasMore} loading={list.loadingMore} error={list.items.length > 0 ? list.error : null} onMore={() => void list.loadMore()} shown={list.items.length} />}
      />
    </div>
  );
}
