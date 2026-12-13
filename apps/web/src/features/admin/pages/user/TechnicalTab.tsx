import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Bug, Smartphone } from 'lucide-react';
import type { AdminUserTechnicalDto } from '@casecapture/shared';
import { EmptyState } from '@/ui/primitives';
import { adminApi } from '../../api';
import { can, useAdmin } from '../../access';
import { formatNumber, formatStamp } from '../../format';
import { shortBuild } from '../../issuesLogic';
import { DataTable, type Column } from '../../ui/DataTable';
import { PropertyList } from '../../ui/PropertyList';
import { Section } from '../../ui/Section';
import { ErrorState, LoadingBlock } from '../../ui/States';
import { useLoader } from '../../ui/hooks';

type Device = AdminUserTechnicalDto['devices'][number];
type Report = AdminUserTechnicalDto['reports'][number];

/**
 * The technical side of one dentist, for the person who fixes problems: which devices were seen and which app build each one last reported, the latest problem reports
 * (each opens its group in Issues) and what the sync did over the last week. No phone, no e-mail, no plan, no patient field: the server never sends them here.
 */
export function TechnicalTab({ userId }: { userId: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const permissions = useAdmin((s) => s.me?.permissions);
  const { data, error, reload } = useLoader(() => adminApi.users.technical(userId), [userId]);
  if (error && !data) return <ErrorState error={error} onRetry={() => void reload()} />;
  if (!data) return <LoadingBlock rows={3} />;

  const n = (v: number) => formatNumber(v, lang);
  const canSeeIssues = can(permissions, 'issues.view');
  const devices: Column<Device>[] = [
    { id: 'device', header: t('console.userDetail.technical.colDevice'), card: 'title', cell: (d) => <span dir="ltr" className="font-semibold tnum text-ink">{d.deviceId}</span> },
    {
      id: 'kind',
      header: t('console.userDetail.technical.colKind'),
      cell: (d) => {
        const text = [d.browser, d.os, d.formFactor ? t(`console.issues.overview.formFactor.${d.formFactor}`, { defaultValue: d.formFactor }) : null].filter(Boolean).join(' · ');
        return <span dir="auto" className="text-[13px] text-ink-2">{text || '—'}</span>;
      },
    },
    { id: 'build', header: t('console.userDetail.technical.colBuild'), cell: (d) => <span dir="ltr" className="tnum text-[13px]">{d.build ? shortBuild(d.build) : '—'}</span> },
    { id: 'seen', header: t('console.userDetail.technical.colLastSeen'), cell: (d) => <span className="whitespace-nowrap text-[13px]">{formatStamp(d.lastSeenAt, lang)}</span> },
    { id: 'events', header: t('console.userDetail.technical.colEvents'), align: 'end', cell: (d) => <span className="tnum">{n(d.events)}</span> },
  ];
  const reports: Column<Report>[] = [
    {
      id: 'signature',
      header: t('console.userDetail.technical.colProblem'),
      card: 'title',
      cell: (r) =>
        canSeeIssues ? (
          <Link to={`/admin/issues?g=${encodeURIComponent(r.signature)}`} dir="ltr" className="font-semibold text-accent-text hover:underline">
            {r.signature}
          </Link>
        ) : (
          <span dir="ltr" className="font-semibold">{r.signature}</span>
        ),
    },
    { id: 'build', header: t('console.userDetail.technical.colBuild'), cell: (r) => <span dir="ltr" className="tnum text-[13px]">{r.build ? shortBuild(r.build) : '—'}</span> },
    { id: 'when', header: t('console.userDetail.technical.colWhen'), cell: (r) => <span className="whitespace-nowrap text-[13px]">{formatStamp(r.createdAt, lang)}</span> },
    { id: 'note', header: t('console.userDetail.technical.colNote'), cell: (r) => <span dir="auto" className="text-[13px] text-ink-2">{r.note ?? '—'}</span> },
  ];

  return (
    <div className="flex flex-col gap-5" data-user-technical>
      <Section title={t('console.userDetail.technical.syncTitle')} description={t('console.userDetail.technical.syncHint', { count: data.sync.days })}>
        <PropertyList
          items={[
            { label: t('console.userDetail.technical.requests'), value: n(data.sync.requests) },
            { label: t('console.userDetail.technical.rowsRead'), value: n(data.sync.rowsRead) },
            { label: t('console.userDetail.technical.rowsWritten'), value: n(data.sync.rowsWritten) },
            { label: t('console.userDetail.technical.cpu'), value: t('console.userDetail.technical.cpuMs', { ms: n(data.sync.cpuMs) }) },
            { label: t('console.userDetail.technical.lastDay'), value: data.sync.lastDay ?? t('console.userDetail.never') },
            { label: t('console.userDetail.technical.lastLogin'), value: data.sync.lastLoginAt ? formatStamp(data.sync.lastLoginAt, lang) : t('console.userDetail.never') },
            { label: t('console.userDetail.technical.sessions'), value: n(data.sync.activeSessions) },
          ]}
          columns={3}
        />
        {can(permissions, 'usage.view') && (
          <p className="mt-4 text-[13px]">
            <Link to="/admin/usage" className="font-semibold text-accent-text hover:underline">
              {t('console.userDetail.technical.openUsage')}
            </Link>
          </p>
        )}
      </Section>

      <Section title={t('console.userDetail.technical.devicesTitle')} description={t('console.userDetail.technical.devicesHint')} bodyClassName="p-0 sm:p-0">
        <DataTable
          caption={t('console.userDetail.technical.devicesTitle')}
          columns={devices}
          rows={data.devices}
          rowKey={(d) => d.deviceId}
          empty={<EmptyState icon={<Smartphone className="size-6" aria-hidden />} title={t('console.userDetail.technical.noDevices')} />}
        />
      </Section>

      {canSeeIssues && (
        <Section title={t('console.userDetail.technical.reportsTitle')} description={t('console.userDetail.technical.reportsHint')} bodyClassName="p-0 sm:p-0">
          <DataTable
            caption={t('console.userDetail.technical.reportsTitle')}
            columns={reports}
            rows={data.reports}
            rowKey={(r) => r.id}
            empty={<EmptyState icon={<Bug className="size-6" aria-hidden />} title={t('console.userDetail.technical.noReports')} />}
          />
        </Section>
      )}
    </div>
  );
}
