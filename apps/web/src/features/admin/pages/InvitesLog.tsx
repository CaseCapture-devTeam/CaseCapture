import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Gift, X } from 'lucide-react';
import { REFERRAL_STATUSES, type AdminReferralRow, type ReferralStatus } from '@casecapture/shared';
import { Badge, Button, EmptyState } from '@/ui/primitives';
import { adminApi } from '../api';
import { formatDay, formatEgp } from '../format';
import { DataTable, LoadMore, type Column } from '../ui/DataTable';
import { FilterBar, SelectField } from '../ui/FilterBar';
import { usePagedList } from '../ui/hooks';

const TONE: Record<ReferralStatus, 'neutral' | 'ok' | 'warn' | 'danger'> = { waiting: 'neutral', rewarded: 'ok', capped: 'warn', stopped: 'danger' };

/** A dentist's name as a link to their page (44px tall on touch screens). */
function PersonLink({ id, name }: { id: string; name: string }) {
  return (
    <Link
      to={`/admin/users/${id}`}
      onClick={(e) => e.stopPropagation()}
      className="inline-flex min-w-0 max-w-full items-center truncate text-[14.5px] font-bold text-ink hover:text-accent-text hover:underline pointer-coarse:min-h-11"
    >
      <span className="truncate">{name}</span>
    </Link>
  );
}

/**
 * The invites log (Plans & packs > Gifts & invites > Invites): every dentist who signed up with an invite code, who invited them,
 * and what came of it. Read-only. Rows are cards on a phone (the console's table does that), names open the dentist's page.
 */
export function InvitesLog({ status, inviter, onFilter }: { status: string; inviter: string; onFilter: (patch: { status?: string; inviter?: string }) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const valid = (REFERRAL_STATUSES as readonly string[]).includes(status) ? status : '';
  // The price per case comes with every page; a row's credits are its amount divided by it.
  const [pricePerCase, setPricePerCase] = useState(0);
  const list = usePagedList(
    async (cursor) => {
      const page = await adminApi.referrals.list({ status: valid || undefined, inviterId: inviter || undefined, cursor, limit: 50 });
      setPricePerCase(page.pricePerCase);
      return page;
    },
    (r: AdminReferralRow) => r.inviteeId,
    [valid, inviter],
  );
  const inviterName = inviter ? list.items.find((r) => r.inviterId === inviter)?.inviterName : undefined;

  const credits = (r: AdminReferralRow, amount: number) => {
    if (amount <= 0) return <span className="text-ink-3">{r.status === 'waiting' ? t('console.invites.notYet') : '—'}</span>;
    return (
      <span className="tnum">
        <span className="font-semibold text-ink">{t('console.invites.credits', { count: Math.round(amount / Math.max(1, pricePerCase)) })}</span>
        <span className="block text-[12px] text-ink-3">{formatEgp(amount, lang)}</span>
      </span>
    );
  };
  const columns: Column<AdminReferralRow>[] = [
    {
      id: 'who',
      header: t('console.invites.colWho'),
      card: 'title',
      cell: (r) => (
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
          <PersonLink id={r.inviterId} name={r.inviterName} />
          <span aria-label={t('console.invites.invited')} className="text-ink-3 rtl:rotate-180">→</span>
          <PersonLink id={r.inviteeId} name={r.inviteeName} />
        </div>
      ),
    },
    { id: 'registered', header: t('console.invites.colRegistered'), cell: (r) => <span className="whitespace-nowrap text-[13px] text-ink-2">{formatDay(r.registeredAt, lang)}</span> },
    {
      id: 'status',
      header: t('console.invites.colStatus'),
      cell: (r) => <Badge tone={TONE[r.status]}>{t(`console.invites.status_${r.status}`)}</Badge>,
    },
    { id: 'inviterGift', header: t('console.invites.colInviterGift'), cell: (r) => credits(r, r.inviterAmount) },
    { id: 'inviteeGift', header: t('console.invites.colInviteeGift'), cell: (r) => credits(r, r.inviteeAmount) },
    { id: 'rewarded', header: t('console.invites.colRewarded'), cell: (r) => <span className="whitespace-nowrap text-[13px] text-ink-2">{r.rewardedAt ? formatDay(r.rewardedAt, lang) : '—'}</span> },
  ];

  const active = (valid ? 1 : 0) + (inviter ? 1 : 0);
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-[70ch] text-[13.5px] leading-relaxed text-ink-3">{t('console.invites.intro')}</p>
      <FilterBar activeCount={active} onClear={() => onFilter({ status: '', inviter: '' })}>
        <SelectField
          label={t('console.invites.filterStatus')}
          value={valid}
          onChange={(v) => onFilter({ status: v })}
          options={[{ value: '', label: t('console.filters.any') }, ...REFERRAL_STATUSES.map((s) => ({ value: s, label: t(`console.invites.status_${s}`) }))]}
        />
        {inviter && (
          <div className="flex flex-col gap-1">
            <span className="text-[12px] font-semibold text-ink-3">{t('console.invites.filterInviter')}</span>
            <Button variant="secondary" icon={<X className="size-4" aria-hidden />} className="flex-row-reverse" onClick={() => onFilter({ inviter: '' })} aria-label={t('console.invites.clearInviter')}>
              {inviterName ?? t('console.invites.oneDentist')}
            </Button>
          </div>
        )}
      </FilterBar>

      <DataTable
        caption={t('console.invites.title')}
        columns={columns}
        rows={list.items}
        rowKey={(r) => r.inviteeId}
        loading={list.loading}
        error={list.error}
        onRetry={() => void list.reload()}
        empty={
          <EmptyState
            icon={<Gift className="size-6" aria-hidden />}
            title={active > 0 ? t('console.invites.emptyFiltered') : t('console.invites.empty')}
            body={active > 0 ? t('console.invites.emptyFilteredBody') : t('console.invites.emptyBody')}
            action={active > 0 ? <Button onClick={() => onFilter({ status: '', inviter: '' })}>{t('console.filters.clear')}</Button> : undefined}
          />
        }
        footer={<LoadMore hasMore={list.hasMore} loading={list.loadingMore} error={list.items.length > 0 ? list.error : null} onMore={() => void list.loadMore()} shown={list.items.length} total={list.total} />}
      />
    </div>
  );
}
