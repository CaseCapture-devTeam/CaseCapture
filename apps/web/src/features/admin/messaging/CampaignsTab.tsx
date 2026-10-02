import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Gift, Mail, MoreHorizontal, Pause, Pencil, Play, Send, Square } from 'lucide-react';
import { CAMPAIGN_STATUSES, giftCostPiasters, type CampaignDto, type CampaignStatus } from '@casecapture/shared';
import { Badge, Button, IconButton } from '@/ui/primitives';
import { Menu, toast } from '@/ui/overlays';
import { adminApi } from '../api';
import { saveErrorText } from '../errors';
import { formatDay, formatEgp, formatNumber } from '../format';
import { STATUS_TONE, campaignActions, capUsed, type CampaignAction } from '../messagingLogic';
import { ConfirmWithReason } from '../ui/ConfirmWithReason';
import { DataTable, type Column } from '../ui/DataTable';
import { FilterBar, SelectField } from '../ui/FilterBar';
import { KpiCard } from '../ui/KpiCard';
import { useLoader } from '../ui/hooks';

export function segmentName(c: Pick<CampaignDto, 'segment'>, t: ReturnType<typeof useTranslation>['t']): string {
  if (!c.segment) return t('console.messaging.everyone');
  return c.segment.builtinId ? t(`console.insights.opp.${c.segment.builtinId}.title`, { defaultValue: c.segment.name }) : c.segment.name;
}

export function StatusBadge({ status }: { status: CampaignStatus }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONE[status]}>{t(`console.messaging.status.${status}`)}</Badge>;
}

export function KindBadge({ kind }: { kind: string }) {
  const { t } = useTranslation();
  return (
    <Badge tone={kind === 'gift' ? 'warn' : 'neutral'}>
      {kind === 'gift' && <Gift className="size-3" aria-hidden />}
      {kind === 'email' && <Mail className="size-3" aria-hidden />}
      {t(`console.messaging.kind.${kind}`, { defaultValue: kind })}
    </Badge>
  );
}

const ACTION_ICON: Record<CampaignAction, ReactElement> = {
  edit: <Pencil />,
  activate: <Send />,
  resume: <Play />,
  pause: <Pause />,
  end: <Square />,
  duplicate: <Copy />,
};

/** The campaigns, newest first, with what each one achieved. Rows open the form; the ⋯ menu starts, pauses, ends or copies. */
export function CampaignsTab({
  lang,
  isOwner,
  status,
  kind,
  onFilter,
  onOpen,
  onNew,
  onNewEmail,
}: {
  lang: string;
  isOwner: boolean;
  status: string;
  kind: string;
  onFilter: (patch: { status?: string; kind?: string }) => void;
  onOpen: (id: string) => void;
  onNew: () => void;
  onNewEmail: () => void;
}) {
  const { t } = useTranslation();
  const { data, error, loading, reload } = useLoader(() => adminApi.messaging.campaigns.list({ status: status === 'all' ? undefined : status, kind: kind || undefined }), [status, kind]);
  const [confirm, setConfirm] = useState<{ campaign: CampaignDto; action: 'activate' | 'end' } | null>(null);
  const n = (v: number) => formatNumber(v, lang);
  const items = data?.items ?? [];
  const price = data?.pricePerCase ?? 0;

  const run = async (c: CampaignDto, action: CampaignAction) => {
    if (action === 'edit') return onOpen(c.id);
    if (action === 'activate' || action === 'resume' || action === 'end') return setConfirm({ campaign: c, action: action === 'end' ? 'end' : 'activate' });
    try {
      if (action === 'pause') {
        await adminApi.messaging.campaigns.pause(c.id);
        toast(t('console.messaging.done.paused'), { tone: 'ok' });
      } else {
        const copy = await adminApi.messaging.campaigns.duplicate(c.id);
        toast(t('console.messaging.done.duplicated'), { tone: 'ok' });
        onOpen(copy.id);
        return;
      }
      void reload();
    } catch (e) {
      toast(saveErrorText(t, e), { tone: 'error' });
    }
  };

  const totals = items.reduce(
    (acc, c) => ({ live: acc.live + (c.status === 'active' ? 1 : 0), delivered: acc.delivered + (c.kind === 'email' ? (c.email?.sent ?? 0) : c.stats.delivered), gifts: acc.gifts + c.stats.giftTotal }),
    { live: 0, delivered: 0, gifts: 0 },
  );

  const columns: Column<CampaignDto>[] = [
    {
      id: 'name',
      header: t('console.messaging.col.name'),
      card: 'title',
      cell: (c) => (
        <div className="min-w-0">
          <p className="max-w-[16rem] truncate font-semibold text-ink">{c.name}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5">
            <KindBadge kind={c.kind} />
            <StatusBadge status={c.status} />
          </p>
        </div>
      ),
    },
    { id: 'segment', header: t('console.messaging.col.segment'), cell: (c) => <span className="text-ink-2">{segmentName(c, t)}</span> },
    {
      id: 'dates',
      header: t('console.messaging.col.dates'),
      cell: (c) => (
        <span className="whitespace-nowrap text-ink-2">
          {formatDay(c.startsAt, lang)} → {c.endsAt ? formatDay(c.endsAt, lang) : t('console.messaging.noEnd')}
        </span>
      ),
    },
    {
      id: 'delivered',
      header: t('console.messaging.col.delivered'),
      align: 'end',
      cell: (c) =>
        c.kind === 'email' && c.email ? (
          <span className="tnum">
            {n(c.email.sent)}
            {c.email.failed > 0 && <span className="block text-[12px] text-danger">{t('console.messaging.email.failedCell', { n: n(c.email.failed) })}</span>}
          </span>
        ) : (
          <span className="tnum">{n(c.stats.delivered)}</span>
        ),
    },
    { id: 'seen', header: t('console.messaging.col.seen'), align: 'end', cell: (c) => (c.kind === 'email' ? <span className="text-ink-3">—</span> : <span className="tnum">{n(c.stats.seen)}</span>) },
    { id: 'clicked', header: t('console.messaging.col.clicked'), align: 'end', cell: (c) => (c.kind === 'email' ? <span className="text-ink-3">—</span> : <span className="tnum">{n(c.stats.clicked)}</span>) },
    {
      id: 'gifts',
      header: t('console.messaging.col.gifts'),
      align: 'end',
      cell: (c) => {
        if (c.kind !== 'gift') return <span className="text-ink-3">—</span>;
        const used = capUsed(c);
        return (
          <span className="tnum">
            {t('console.messaging.giftCell', { count: c.stats.gifted, n: n(c.stats.gifted), amount: formatEgp(c.stats.giftTotal, lang) })}
            {used !== null && <span className="block text-[12px] text-ink-3">{t('console.messaging.capUsed', { n: n(c.stats.delivered), max: n(c.maxRecipients ?? 0) })}</span>}
          </span>
        );
      },
    },
    {
      id: 'actions',
      header: <span className="sr-only">{t('console.messaging.col.actions')}</span>,
      align: 'end',
      cell: (c) => {
        const actions = campaignActions(c, isOwner);
        if (actions.length === 0) return null;
        // The menu is drawn in a portal, but React still passes its clicks up to the row: stop them here so a menu choice never also opens the row.
        return (
          <div className="inline-flex" onClick={(e) => e.stopPropagation()}>
            <Menu
              trigger={
                <IconButton label={t('console.messaging.actionsFor', { name: c.name })}>
                  <MoreHorizontal className="size-[18px]" aria-hidden />
                </IconButton>
              }
              items={actions.map((a) => ({ label: t(`console.messaging.action.${a}`), icon: ACTION_ICON[a], danger: a === 'end', separatorBefore: a === 'end', onSelect: () => run(c, a) }))}
            />
          </div>
        );
      },
    },
  ];

  const target = confirm?.campaign;
  const isGift = target?.kind === 'gift';
  const maxCost = target ? giftCostPiasters(target.giftCredits, target.maxRecipients ?? 0, price) : 0;
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <KpiCard label={t('console.messaging.kpi.live')} value={n(totals.live)} icon={<Send />} tone="accent" loading={!data} />
        <KpiCard label={t('console.messaging.kpi.delivered')} value={n(totals.delivered)} loading={!data} />
        <KpiCard label={t('console.messaging.kpi.gifts')} value={formatEgp(totals.gifts, lang)} icon={<Gift />} tone="warn" loading={!data} />
      </div>
      <FilterBar
        activeCount={(status !== 'all' ? 1 : 0) + (kind ? 1 : 0)}
        onClear={() => onFilter({ status: 'all', kind: '' })}
        actions={
          <>
            <Button variant="secondary" icon={<Mail className="size-4" aria-hidden />} onClick={onNewEmail}>
              {t('console.messaging.email.newEmail')}
            </Button>
            <Button variant="primary" icon={<Send className="size-4" aria-hidden />} onClick={onNew}>
              {t('console.messaging.newCampaign')}
            </Button>
          </>
        }
      >
        <SelectField label={t('console.messaging.filter.status')} value={status} onChange={(v) => onFilter({ status: v })} options={[{ value: 'all', label: t('console.messaging.filter.all') }, ...CAMPAIGN_STATUSES.map((s) => ({ value: s, label: t(`console.messaging.status.${s}`) }))]} />
        <SelectField
          label={t('console.messaging.filter.kind')}
          value={kind}
          onChange={(v) => onFilter({ kind: v })}
          options={[
            { value: '', label: t('console.messaging.filter.all') },
            { value: 'announcement', label: t('console.messaging.kind.announcement') },
            { value: 'gift', label: t('console.messaging.kind.gift') },
            { value: 'email', label: t('console.messaging.kind.email') },
          ]}
        />
      </FilterBar>
      <DataTable
        columns={columns}
        rows={items}
        rowKey={(c) => c.id}
        caption={t('console.messaging.caption')}
        loading={loading}
        error={error}
        onRetry={() => void reload()}
        onRowClick={(c) => onOpen(c.id)}
        empty={
          <div className="px-6 py-12 text-center">
            <p className="text-[15px] font-semibold text-ink">{t('console.messaging.empty.title')}</p>
            <p className="mx-auto mt-1 max-w-md text-[13.5px] text-ink-3">{t('console.messaging.empty.body')}</p>
          </div>
        }
      />
      {target && confirm && (
        <ConfirmWithReason
          open
          onOpenChange={(o) => !o && setConfirm(null)}
          reason="none"
          danger={confirm.action === 'end'}
          title={confirm.action === 'end' ? t('console.messaging.confirm.endTitle', { name: target.name }) : t('console.messaging.confirm.activateTitle', { name: target.name })}
          description={
            confirm.action === 'end'
              ? t('console.messaging.confirm.endBody')
              : isGift
                ? t('console.messaging.confirm.activateGift', { count: target.maxRecipients ?? 0, n: n(target.maxRecipients ?? 0), credits: target.giftCredits, amount: formatEgp(maxCost, lang), segment: segmentName(target, t) })
                : target.kind === 'email'
                  ? t('console.messaging.email.form.activateBody', { segment: segmentName(target, t) })
                  : t('console.messaging.confirm.activateBody', { segment: segmentName(target, t) })
          }
          confirmLabel={confirm.action === 'end' ? t('console.messaging.action.end') : t('console.messaging.action.activate')}
          onConfirm={async () => {
            if (confirm.action === 'end') await adminApi.messaging.campaigns.end(target.id);
            else await adminApi.messaging.campaigns.activate(target.id);
            toast(confirm.action === 'end' ? t('console.messaging.done.ended') : t('console.messaging.done.activated'), { tone: 'ok' });
            void reload();
          }}
        />
      )}
      {error !== null && error !== undefined && data && <p className="text-[12.5px] text-danger">{saveErrorText(t, error)}</p>}
    </div>
  );
}
