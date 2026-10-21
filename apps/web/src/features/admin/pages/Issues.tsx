import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bug, Download, RefreshCw } from 'lucide-react';
import { ISSUE_KINDS, ISSUE_STATUSES, type IssueBreakdownDim, type IssueFormFactor, type IssueGroup, type IssueKind } from '@casecapture/shared';
import { Button, EmptyState, PageHeader, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { adminApi, saveBlob } from '../api';
import { can, useAdmin } from '../access';
import { errorText } from '../errors';
import { formatDay, formatNumber } from '../format';
import { shortBuild, sortGroups } from '../issuesLogic';
import { DrillDialog, type DrillTarget } from '../issues/Drill';
import { GroupDrawer, StatusBadge } from '../issues/GroupDrawer';
import { IssuesOverview } from '../issues/Overview';
import { DataTable, type Column } from '../ui/DataTable';
import { FilterBar, SearchInput, SelectField } from '../ui/FilterBar';
import { KpiCard } from '../ui/KpiCard';
import { useLoader } from '../ui/hooks';
import { Callout, NoAccess } from '../ui/States';
import { useUrlState } from '../ui/useUrlState';

const FORMS: IssueFormFactor[] = ['phone', 'tablet', 'pc'];
const PERIODS = ['7', '30', '90'] as const;

/**
 * Owner Console "Issues" (needs `issues.view`; changing a group needs `issues.manage`): what the app reports about its own troubles. At the top the OVERVIEW ANALYSIS (how often requests fail or are slow, and where: by internet
 * provider, region, data center, device, system, browser, request kind and status; the one place that stands out most; response times), then the groups: a table you can filter, and
 * a drawer for each group with the plain-words explanation, an example report, the newest reports, and your status and note.
 */
export default function IssuesPage() {
  const permissions = useAdmin((s) => s.me?.permissions);
  // The server refuses everybody else too; this keeps someone who types the address from seeing a page that can only fail.
  if (!can(permissions, 'issues.view')) return <NoAccess />;
  return <IssuesBody />;
}

function IssuesBody() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [f, patch, clear] = useUrlState({ kind: '', status: '', build: '', form: '', days: '7', q: '', g: '', range: '7' });
  const days = (PERIODS as readonly string[]).includes(f.days) ? Number(f.days) : 7;
  const range: 7 | 30 = f.range === '30' ? 30 : 7;
  const kind = (ISSUE_KINDS as readonly string[]).includes(f.kind) ? (f.kind as IssueKind) : undefined;
  const status = (ISSUE_STATUSES as readonly string[]).includes(f.status) ? f.status : undefined;
  const form = (FORMS as string[]).includes(f.form) ? f.form : undefined;

  const list = useLoader(() => adminApi.issues.list({ kind, status, build: f.build || undefined, formFactor: form, days, q: f.q || undefined }), [kind, status, f.build, form, days, f.q]);
  const overview = useLoader(() => adminApi.issues.overview(range), [range]);
  const [drill, setDrill] = useState<DrillTarget | null>(null);
  const [exporting, setExporting] = useState(false);
  const n = (v: number) => formatNumber(v, lang);

  const groups = sortGroups(list.data?.groups ?? []);
  const active = [f.kind, f.status, f.build, f.form, f.q].filter(Boolean).length + (f.days !== '7' ? 1 : 0);

  const refresh = () => {
    void list.reload();
    void overview.reload();
  };
  const exportCsv = async () => {
    setExporting(true);
    try {
      saveBlob(await adminApi.issues.csv(days), 'casecapture-issue-reports.csv');
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setExporting(false);
    }
  };
  const onChanged = (g: IssueGroup) => list.setData((cur) => (cur ? { ...cur, groups: cur.groups.map((x) => (x.signature === g.signature ? g : x)) } : cur));

  const columns: Column<IssueGroup>[] = [
    {
      id: 'group',
      header: t('console.issues.table.group'),
      card: 'title',
      cell: (g) => (
        <div className="min-w-0">
          <button type="button" onClick={() => patch({ g: g.signature })} className="min-h-11 break-all text-start font-mono text-[13px] font-semibold text-accent-text hover:underline" dir="ltr" data-group={g.signature}>
            {g.signature}
          </button>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12.5px] text-ink-3">
            <span>{t(`console.issues.kinds.${g.kind}`)}</span>
            <StatusBadge group={g} />
          </div>
        </div>
      ),
    },
    { id: 'dentists', header: t('console.issues.table.dentists'), align: 'end', cell: (g) => <span className="tnum">{n(g.dentists)}</span> },
    { id: 'devices', header: t('console.issues.table.devices'), align: 'end', cell: (g) => <span className="tnum">{n(g.devices)}</span> },
    { id: 'reports', header: t('console.issues.table.reports'), align: 'end', cell: (g) => <span className="tnum">{n(g.reports)}</span> },
    { id: 'first', header: t('console.issues.table.first'), cell: (g) => <span className="whitespace-nowrap text-ink-2">{formatDay(g.firstSeen, lang)}</span> },
    { id: 'last', header: t('console.issues.table.last'), cell: (g) => <span className="whitespace-nowrap text-ink-2">{formatDay(g.lastSeen, lang)}</span> },
    { id: 'build', header: t('console.issues.table.build'), cell: (g) => <span dir="ltr" className="tnum text-ink-2">{shortBuild(g.lastBuild)}</span> },
    {
      id: 'open',
      header: <span className="sr-only">{t('console.issues.table.open')}</span>,
      card: 'actions',
      cell: (g) => (
        <Button variant="secondary" size="sm" className="min-h-11" onClick={() => patch({ g: g.signature })}>
          {t('console.issues.table.open')}
        </Button>
      ),
    },
  ];

  const tiles = list.data?.tiles;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('console.issues.title')}
        subtitle={t('console.issues.subtitle')}
        actions={
          <>
            <Button variant="secondary" className="min-h-11" loading={exporting} icon={<Download className="size-4" aria-hidden />} onClick={() => void exportCsv()}>
              {t('console.issues.export')}
            </Button>
            <Button variant="secondary" className="min-h-11" loading={(list.loading || overview.loading) && !!list.data} icon={<RefreshCw className="size-4" aria-hidden />} onClick={refresh}>
              {t('console.refresh')}
            </Button>
          </>
        }
      />

      <IssuesOverview
        data={overview.error && !overview.data ? null : overview.data}
        lang={lang}
        days={range}
        onDays={(d) => patch({ range: String(d) })}
        onOpen={(dim: IssueBreakdownDim, value, label) => setDrill({ dim, value, label, days: range })}
      />
      {!!overview.error && !overview.data && (
        <Callout tone="danger">
          {errorText(t, overview.error)}{' '}
          <button type="button" className="font-bold underline" onClick={() => void overview.reload()}>
            {t('common.retry')}
          </button>
        </Callout>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-issues="tiles">
        <KpiCard label={t('console.issues.tiles.newGroups.label')} value={n(tiles?.newGroups7d ?? 0)} hint={t('console.issues.tiles.newGroups.sub')} icon={<Bug />} tone={(tiles?.newGroups7d ?? 0) > 0 ? 'warn' : 'neutral'} loading={!tiles} />
        <KpiCard label={t('console.issues.tiles.dentists.label')} value={n(tiles?.dentistsAffected ?? 0)} hint={t('console.issues.tiles.dentists.sub')} loading={!tiles} />
        <KpiCard
          label={t('console.issues.tiles.device.label')}
          value={tiles?.topFormFactor ? t(`console.issues.overview.formFactor.${tiles.topFormFactor}`) : t('console.issues.tiles.device.none')}
          hint={t('console.issues.tiles.device.sub')}
          loading={!tiles}
        />
        <KpiCard label={t('console.issues.tiles.today.label')} value={n(tiles?.reportsToday ?? 0)} hint={t('console.issues.tiles.today.sub')} loading={!tiles} />
      </div>

      <FilterBar activeCount={active} onClear={clear}>
        <SelectField label={t('console.issues.filters.kind')} value={f.kind} onChange={(v) => patch({ kind: v })} options={[{ value: '', label: t('console.issues.filters.all') }, ...ISSUE_KINDS.map((k) => ({ value: k, label: t(`console.issues.kinds.${k}`) }))]} />
        <SelectField label={t('console.issues.filters.status')} value={f.status} onChange={(v) => patch({ status: v })} options={[{ value: '', label: t('console.issues.filters.all') }, ...ISSUE_STATUSES.map((s) => ({ value: s, label: t(`console.issues.statuses.${s}`) }))]} />
        <SelectField label={t('console.issues.filters.device')} value={f.form} onChange={(v) => patch({ form: v })} options={[{ value: '', label: t('console.issues.filters.all') }, ...FORMS.map((x) => ({ value: x, label: t(`console.issues.overview.formFactor.${x}`) }))]} />
        <SelectField label={t('console.issues.filters.period')} value={f.days} onChange={(v) => patch({ days: v })} options={PERIODS.map((p) => ({ value: p, label: t('console.issues.filters.days', { n: n(Number(p)) }) }))} />
        <SearchInput value={f.q} onChange={(v) => patch({ q: v })} label={t('console.issues.filters.search')} placeholder={t('console.issues.filters.searchPlaceholder')} />
      </FilterBar>

      <div className={cx('transition-opacity duration-150', list.loading && !!list.data && 'opacity-60')}>
        <DataTable
          columns={columns}
          rows={groups}
          rowKey={(g) => g.signature}
          caption={t('console.issues.table.caption')}
          loading={list.loading}
          error={list.error}
          onRetry={() => void list.reload()}
          empty={<EmptyState icon={<Bug className="size-6" aria-hidden />} title={t('console.issues.empty.title')} body={t('console.issues.empty.body')} />}
        />
      </div>

      <GroupDrawer signature={f.g || null} onClose={() => patch({ g: '' })} onChanged={onChanged} />
      <DrillDialog target={drill} onClose={() => setDrill(null)} onOpenGroup={(sig) => { setDrill(null); patch({ g: sig }); }} />
    </div>
  );
}
