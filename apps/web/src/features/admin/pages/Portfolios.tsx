import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Images } from 'lucide-react';
import type { AdminPortfolioRow } from '@casecapture/shared';
import { Badge, Button, EmptyState, PageHeader } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { adminApi } from '../api';
import { can, useAdmin } from '../access';
import { errorText } from '../errors';
import { DataTable, type Column } from '../ui/DataTable';
import { useLoader } from '../ui/hooks';

/** The public portfolios: who has one, how big it is, how often it was opened, the reports nobody looked at, and the staff actions. */
export default function Portfolios() {
  const { t } = useTranslation();
  const permissions = useAdmin((s) => s.me?.permissions);
  const canEdit = can(permissions, 'users.edit');
  const list = useLoader(async () => (await adminApi.portfolios.list()).items, []);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (row: AdminPortfolioRow, action: 'take-down' | 'allow' | 'dismiss-reports') => {
    if (action === 'take-down') {
      const ok = await confirmDialog({ title: t('console.portfolios.takeDownTitle', { handle: row.handle }), body: t('console.portfolios.takeDownBody'), confirmLabel: t('console.portfolios.takeDown'), danger: true });
      if (!ok) return;
    }
    setBusy(row.userId + action);
    try {
      await adminApi.portfolios.act(row.userId, action);
      await list.reload();
      toast(t('console.portfolios.done'), { tone: 'ok' });
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const columns: Column<AdminPortfolioRow>[] = [
    {
      id: 'who',
      header: t('console.portfolios.who'),
      card: 'title',
      cell: (r) => (
        <Link to={`/admin/users/${r.userId}`} className="font-semibold text-accent-text hover:underline">
          {r.name}
        </Link>
      ),
    },
    { id: 'handle', header: t('console.portfolios.handle'), cell: (r) => <span dir="ltr">/dr/{r.handle}</span> },
    { id: 'cases', header: t('console.portfolios.cases'), align: 'end', cell: (r) => r.cases },
    { id: 'opens', header: t('console.portfolios.opens'), align: 'end', cell: (r) => r.openCount },
    { id: 'reports', header: t('console.portfolios.reports'), align: 'end', cell: (r) => (r.reports > 0 ? <Badge tone="danger">{r.reports}</Badge> : 0) },
    {
      id: 'status',
      header: t('console.portfolios.status'),
      cell: (r) => <Badge tone={r.takenDown ? 'danger' : r.published ? 'ok' : 'neutral'}>{r.takenDown ? t('console.portfolios.takenDown') : r.published ? t('console.portfolios.published') : t('console.portfolios.draft')}</Badge>,
    },
    {
      id: 'actions',
      header: <span className="sr-only">{t('console.portfolios.actions')}</span>,
      card: 'actions',
      cell: (r) =>
        canEdit ? (
          <span className="flex flex-wrap justify-end gap-2">
            {r.reports > 0 && (
              <Button size="sm" disabled={busy !== null} onClick={() => void run(r, 'dismiss-reports')}>
                {t('console.portfolios.dismiss')}
              </Button>
            )}
            {r.takenDown ? (
              <Button size="sm" disabled={busy !== null} onClick={() => void run(r, 'allow')}>
                {t('console.portfolios.allow')}
              </Button>
            ) : (
              r.published && (
                <Button size="sm" variant="danger" disabled={busy !== null} onClick={() => void run(r, 'take-down')}>
                  {t('console.portfolios.takeDown')}
                </Button>
              )
            )}
          </span>
        ) : null,
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t('console.portfolios.title')} subtitle={t('console.portfolios.subtitle')} />
      <DataTable
        columns={columns}
        rows={list.data ?? []}
        rowKey={(r) => r.userId}
        caption={t('console.portfolios.title')}
        loading={list.loading && !list.data}
        error={list.error}
        onRetry={() => void list.reload()}
        empty={<EmptyState icon={<Images className="size-6" />} title={t('console.portfolios.empty')} />}
      />
    </div>
  );
}
