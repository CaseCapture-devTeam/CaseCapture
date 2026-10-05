import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import type { AdminUserFeaturesResponse } from '@casecapture/shared';
import { EmptyState } from '@/ui/primitives';
import { adminApi } from '../../api';
import { formatNumber, formatStamp, relativeDays } from '../../format';
import { DataTable, type Column } from '../../ui/DataTable';
import { Section } from '../../ui/Section';
import { ErrorState, LoadingBlock } from '../../ui/States';
import { useLoader } from '../../ui/hooks';

type Row = AdminUserFeaturesResponse['items'][number];

/**
 * "Features used" on a dentist's page: every extra they have used (all time, most used first) with how often and when last, plus how their share
 * links did. Loaded when the Overview tab opens. Counts only: the server holds no patient data, so there is none to show.
 */
export function UserFeatures({ userId }: { userId: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { data, error, reload } = useLoader(() => adminApi.users.features(userId), [userId]);
  const n = (v: number) => formatNumber(v, lang);

  let body;
  if (error && !data) body = <ErrorState error={error} onRetry={() => void reload()} />;
  else if (!data) body = <LoadingBlock rows={3} />;
  else {
    const { items, shareStats: s } = data;
    const columns: Column<Row>[] = [
      { id: 'feature', header: t('console.userDetail.features.feature'), card: 'title', cell: (r) => <span className="font-semibold text-ink">{t(`console.insights.features.${r.feature}`)}</span> },
      { id: 'uses', header: t('console.userDetail.features.uses'), align: 'end', cell: (r) => <span className="tnum">{t('console.insights.unit.uses', { count: r.uses, n: n(r.uses) })}</span> },
      {
        id: 'last',
        header: t('console.userDetail.features.lastUsed'),
        align: 'end',
        cell: (r) => (
          <time dateTime={new Date(r.lastAt).toISOString()} title={formatStamp(r.lastAt, lang)} className="whitespace-nowrap text-[13px] text-ink-2">
            {relativeDays(new Date(r.lastAt).toISOString(), lang)}
          </time>
        ),
      },
    ];
    const share = [
      t('console.userDetail.features.shareLinks', { count: s.links, n: n(s.links) }),
      t('console.userDetail.features.shareOpens', { count: s.opens, n: n(s.opens) }),
      t('console.userDetail.features.shareVisits', { count: s.visits, n: n(s.visits) }),
      t('console.userDetail.features.shareSignups', { count: s.signups, n: n(s.signups) }),
    ].join(' · ');
    body = (
      <div className="flex flex-col gap-4">
        <p data-testid="user-share-stats" className="rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] text-ink-2">
          <span className="font-semibold text-ink">{t('console.userDetail.features.shareTitle')}: </span>
          {share}
        </p>
        <DataTable
          columns={columns}
          rows={items}
          rowKey={(r) => r.feature}
          caption={t('console.userDetail.features.title')}
          empty={<EmptyState icon={<Sparkles className="size-6" aria-hidden />} title={t('console.userDetail.features.empty')} body={t('console.userDetail.features.emptyBody')} />}
        />
      </div>
    );
  }

  return (
    <Section title={t('console.userDetail.features.title')} description={t('console.userDetail.features.hint')}>
      {body}
    </Section>
  );
}
