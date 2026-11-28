import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Check, Inbox, Mail, Phone, RefreshCw, X } from 'lucide-react';
import { PAYMENT_KINDS, PAYMENT_METHODS, PAYMENT_STATUSES, type AdminPaymentRequestDto, type BulkApproveResult } from '@casecapture/shared';
import { Badge, Button, Card, EmptyState, PageHeader, Segmented } from '@/ui/primitives';
import { Dialog, confirmDialog, toast } from '@/ui/overlays';
import { isApiError } from '@/features/auth/api';
import { billingApi } from '@/features/billing/api';
import { ReceiptThumb, StatusBadge } from '@/features/billing/parts';
import { toMs } from '@/features/billing/autoDecision';
import { currentPackageOf, formatDate, formatDateTime, requestTiming, requestTitle } from '@/features/billing/logic';
import { adminApi, type RequestsFilter } from '../api';
import { can, useAdmin } from '../access';
import { errorText } from '../errors';
import { formatEgp } from '../format';
import { activeFilterCount, pruneSelection, toggleAll, toggleId } from '../tableLogic';
import { ConfirmWithReason } from '../ui/ConfirmWithReason';
import { DataTable, LoadMore, type Column } from '../ui/DataTable';
import { FilterBar, SearchInput, SelectField } from '../ui/FilterBar';
import { useLoader, usePagedList } from '../ui/hooks';
import { useUrlState } from '../ui/useUrlState';
import { autoLabelOf, autoSubLine, canUndoAuto, remainingText, type AutoLabelKind } from '../rechargeLogic';
import { AutoChecksDialog, UndoAutoButton, type AutoRequest } from './RequestAutoChecks';

const DEFAULTS = { status: 'pending', q: '', method: '', planCode: '', kind: '', auto: '' };
const AUTO_FILTERS = [
  { value: '', key: 'filterAll' },
  { value: 'approved', key: 'filterApproved' },
  { value: 'held', key: 'filterHeld' },
  { value: 'dry', key: 'filterDry' },
] as const;
const LABEL_KEY: Record<AutoLabelKind, string> = { auto: 'labelAuto', for_you: 'labelForYou', suspicious: 'labelSuspicious', would_approve: 'labelWouldApprove', would_hold: 'labelWouldHold', manual: 'labelManual', not_read: 'labelNotRead' };
const BULK_MAX = 50;

function currentText(r: AdminPaymentRequestDto, t: TFunction, lang: string): string {
  const c = currentPackageOf(r.currentPlan);
  if (c.kind === 'trial') return `${t('admin.freeTrial')} · ${t('admin.trialLeft', { count: c.remaining })}`;
  const name = `${c.name}${c.billing ? ` ${t(c.billing === 'yearly' ? 'subscription.yearly' : 'subscription.monthly').toLowerCase()}` : ''}`;
  return c.endsAt ? `${name} · ${t('admin.endsOn', { date: formatDate(c.endsAt, lang, false) })}` : name;
}

/** The title, sub-line and tag of the "Requested" column. For a pending renewal the tag says what approving does NOW (it can differ from what was promised at request time). */
export function requestedText(r: AdminPaymentRequestDto, t: TFunction, lang: string): { title: string; sub: string; tag: string | null } {
  const title = requestTitle(r, lang);
  if (r.kind === 'pack') return { title, sub: t('requests.pack', { count: r.packCases ?? 0 }), tag: null };
  if (r.kind === 'topup') {
    // Pending: the bonus the tiers give today (it is worked out again when the request is approved). Approved: what was credited.
    const bonus = r.topupBonus ?? r.preview.topup?.bonus ?? 0;
    const sub = bonus > 0 ? t(r.topupBonus !== null ? 'console.requests.topupBonus' : 'console.requests.topupBonusEst', { bonus: formatEgp(bonus, lang) }) : t('console.requests.topupNoBonus');
    return { title, sub, tag: t('console.requests.kindTopup') };
  }
  const o = r.outcome ?? r.preview;
  // A yearly payment is one pool of cases for the whole year, fixed when the dentist asked: "1 year · 180 cases".
  const pool = r.billing === 'yearly' ? (r.preview.poolCases ?? null) : null;
  const sub = pool !== null ? `${t('checkout.cycle.year')} · ${t('tracks.cases', { count: pool })}` : t(r.billing === 'yearly' ? 'subscription.yearly' : 'subscription.monthly');
  const timing = requestTiming(r);
  const tag = o.isUpgrade
    ? t('admin.tagUpgrade')
    : timing?.kind === 'now'
      ? t('admin.tagStartsNow')
      : timing?.kind === 'on'
        ? t('admin.tagRenewal', { date: formatDate(timing.startsAt, lang, false) })
        : o.scheduled && o.startsAt
          ? t('admin.tagRenewal', { date: formatDate(o.startsAt, lang, false) })
          : null;
  return { title, sub, tag };
}

/** Payment requests: review each receipt, then approve or reject. Filter, search, and approve many at once. */
export default function Requests() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const permissions = useAdmin((s) => s.me?.permissions);
  const canDecide = can(permissions, 'requests.decide');
  const isOwner = useAdmin((s) => s.me?.role) === 'owner';
  const [f, patch, clear] = useUrlState(DEFAULTS);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [rejecting, setRejecting] = useState<AdminPaymentRequestDto | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [checksOf, setChecksOf] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const plans = useLoader(async () => (await billingApi.plans()).plans, []);

  const filter: RequestsFilter = useMemo(() => ({ status: f.status, q: f.q, method: f.method, planCode: f.planCode, kind: f.kind, auto: f.auto }), [f.status, f.q, f.method, f.planCode, f.kind, f.auto]);
  const list = usePagedList(
    async (cursor) => {
      const res = await adminApi.requests.list({ ...filter, cursor });
      setSelected((s) => pruneSelection(s, cursor ? [...s] : res.items.map((r) => r.id)));
      return res;
    },
    (r: AdminPaymentRequestDto) => r.id,
    [filter],
  );
  const active = activeFilterCount(f, ['status']) + (f.status !== 'pending' ? 1 : 0);
  const pendingIds = list.items.filter((r) => r.status === 'pending').map((r) => r.id);

  const markBusy = (id: string, on: boolean) =>
    setBusyIds((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });

  /** Apply the decision on screen right away; put things back if the server says no. */
  async function decide(r: AdminPaymentRequestDto, run: () => Promise<AdminPaymentRequestDto>, optimistic: Partial<AdminPaymentRequestDto>, doneMsg: string) {
    const before = list.items;
    markBusy(r.id, true);
    list.setItems((cur) => (f.status === 'pending' ? cur.filter((x) => x.id !== r.id) : cur.map((x) => (x.id === r.id ? { ...x, ...optimistic } : x))));
    setSelected((s) => {
      const n = new Set(s);
      n.delete(r.id);
      return n;
    });
    try {
      const saved = await run();
      list.setItems((cur) => (f.status === 'pending' ? cur : cur.map((x) => (x.id === r.id ? saved : x))));
      toast(doneMsg, { tone: 'ok' });
      void useAdmin.getState().refreshPending();
    } catch (e) {
      list.setItems(() => before);
      const conflict = isApiError(e) && (e.status === 409 || e.status === 404);
      toast(conflict ? t('admin.alreadyDecided') : errorText(t, e), { tone: 'error' });
      if (conflict) void list.reload();
    } finally {
      markBusy(r.id, false);
    }
  }

  const approve = async (r: AdminPaymentRequestDto) => {
    const ok = await confirmDialog({
      title: t('admin.approveTitle', { code: r.referenceCode }),
      body: `${t('admin.approveBody', { name: r.user.name, item: requestTitle(r, lang), amount: formatEgp(r.amount, lang) })}${requestTiming(r)?.kind === 'now' ? ` ${t('admin.approveNowNote')}` : ''}`,
      confirmLabel: t('admin.approve'),
    });
    if (ok) await decide(r, () => adminApi.requests.approve(r.id), { status: 'approved' }, t('admin.approved', { name: r.user.name }));
  };

  /** Take back an automatic approval (asks first, with the time left). The list is loaded again: the server decides what the request becomes. */
  const undoAuto = async (r: AutoRequest) => {
    const left = remainingText(Math.max(0, (toMs(r.undoUntil) ?? 0) - Date.now()), lang);
    const ok = await confirmDialog({
      title: t('console.payAuto.undoTitle'),
      body: t('console.payAuto.undoBody', { name: r.user.name, amount: formatEgp(r.amount, lang), time: left }),
      confirmLabel: t('console.payAuto.undoConfirm'),
      danger: true,
    });
    if (!ok) return;
    markBusy(r.id, true);
    try {
      await adminApi.requests.undoAuto(r.id);
      toast(t('console.payAuto.undone'), { tone: 'ok' });
      setChecksOf(null);
      await list.reload();
      void useAdmin.getState().refreshPending();
    } catch (e) {
      toast(isApiError(e) && (e.status === 409 || e.status === 404) ? t('console.payAuto.undoFailed') : errorText(t, e), { tone: 'error' });
    } finally {
      markBusy(r.id, false);
    }
  };

  /** Ask the AI to read the saved picture again (owner only). The new answer replaces the row; nothing is approved. */
  const reread = async (r: AutoRequest) => {
    markBusy(r.id, true);
    try {
      const res = await adminApi.requests.reread(r.id);
      if (res.ok) {
        list.setItems((cur) => cur.map((x) => (x.id === r.id ? res.request : x)));
        toast(t('console.payAuto.rereadDone'), { tone: 'ok' });
      } else {
        toast(t('console.payAuto.rereadNoAnswer', { reason: t(`console.payAuto.reason.${res.reason ?? 'unknown'}`, { defaultValue: t('console.payAuto.reason.unknown') }) }), { tone: 'default' });
      }
    } catch (e) {
      toast(isApiError(e) && (e.status === 409 || e.status === 404) ? t('admin.alreadyDecided') : errorText(t, e), { tone: 'error' });
      if (isApiError(e) && (e.status === 409 || e.status === 404)) void list.reload();
    } finally {
      markBusy(r.id, false);
    }
  };

  const selectedRows = list.items.filter((r) => selected.has(r.id) && r.status === 'pending');
  const bulkTotal = selectedRows.reduce((sum, r) => sum + r.amount, 0);

  const runBulk = async () => {
    const ids = selectedRows.map((r) => r.id).slice(0, BULK_MAX);
    const results: BulkApproveResult[] = await adminApi.requests.bulkApprove(ids);
    const ok = results.filter((r) => r.ok).map((r) => r.id);
    const failed = results.filter((r) => !r.ok);
    setSelected(new Set(failed.map((r) => r.id)));
    if (ok.length) toast(t('console.requests.bulkDone', { ok: ok.length, total: results.length }), { tone: failed.length ? 'default' : 'ok' });
    if (failed.length) toast(t('console.requests.bulkFailed', { count: failed.length }), { tone: 'error' });
    void list.reload();
    void useAdmin.getState().refreshPending();
  };

  const statusOptions = [
    { value: 'all', label: t('console.filters.any') },
    ...PAYMENT_STATUSES.map((s) => ({ value: s, label: t(`requests.status.${s}`) })),
  ];

  const columns: Column<AdminPaymentRequestDto>[] = [
    {
      id: 'dentist',
      header: t('admin.colDentist'),
      card: 'title',
      cell: (r) => (
        <div className="min-w-0">
          <Link to={`/admin/users/${r.user.id}`} className="block truncate text-[14.5px] font-bold text-ink hover:text-accent-text hover:underline">
            {r.user.name}
          </Link>
          <a href={`tel:${r.user.phone}`} dir="ltr" className="inline-flex min-h-8 items-center gap-1.5 text-start text-[13px] font-medium text-accent-text hover:underline rtl:text-right">
            <Phone className="size-3.5" aria-hidden />
            {r.user.phone}
          </a>
          <a href={`mailto:${r.user.email}`} dir="ltr" className="flex min-h-8 items-center gap-1.5 break-all text-start text-[12.5px] text-ink-3 hover:text-ink rtl:text-right">
            <Mail className="size-3.5 shrink-0" aria-hidden />
            {r.user.email}
          </a>
          <p className="mt-1 max-w-[15rem] text-[12.5px] leading-snug text-ink-3">
            <span className="font-semibold">{t('admin.colCurrent')}:</span> {currentText(r, t, lang)}
          </p>
        </div>
      ),
    },
    {
      id: 'requested',
      header: t('admin.colRequested'),
      cell: (r) => {
        const req = requestedText(r, t, lang);
        return (
          <div className="text-start">
            <div className="font-bold text-ink">{req.title}</div>
            <div className="text-[12.5px] text-ink-3">{req.sub}</div>
            {req.tag && <Badge tone="accent" className="mt-1.5">{req.tag}</Badge>}
          </div>
        );
      },
    },
    {
      id: 'payment',
      header: t('admin.colPayment'),
      cell: (r) => (
        <div className="text-start">
          <div className="text-[15px] font-bold text-ink tnum">{formatEgp(r.amount, lang)}</div>
          <dl className="mt-1 grid gap-x-2 gap-y-0.5 text-[12.5px] text-ink-3" style={{ gridTemplateColumns: 'auto 1fr' }}>
            <dt>{t('admin.method')}</dt>
            <dd className="font-medium text-ink-2">{r.method === 'instapay' ? t('checkout.instapay') : t('checkout.vodafone')}</dd>
            <dt>{t('admin.reference')}</dt>
            <dd dir="ltr" className="text-start font-semibold text-ink-2 tnum rtl:text-right">{r.referenceCode}</dd>
            <dt>{t('admin.txnId')}</dt>
            <dd dir="ltr" className="break-all text-start font-medium text-ink-2 tnum rtl:text-right">{r.transactionRef}</dd>
            <dt>{t('admin.senderPhone')}</dt>
            <dd dir="ltr" className="text-start font-medium text-ink-2 tnum rtl:text-right">{r.senderPhone}</dd>
            <dt>{t('admin.submitted')}</dt>
            <dd className="font-medium text-ink-2 tnum">{formatDateTime(r.createdAt, lang)}</dd>
          </dl>
        </div>
      ),
    },
    {
      id: 'auto',
      header: t('console.payAuto.colAuto'),
      cell: (r) => {
        const label = autoLabelOf(r as AutoRequest);
        if (!label) return <span className="text-ink-3" aria-label={t('console.payAuto.noChecks')}>—</span>;
        return (
          <div className="flex max-w-[16rem] flex-col items-start gap-1 text-start" data-auto-label={label.kind}>
            <Badge tone={label.tone} className="!py-1 !text-[12px]">
              {t(`console.payAuto.${LABEL_KEY[label.kind]}`)}
            </Badge>
            <span className="text-[12.5px] leading-snug text-ink-3">{autoSubLine(t, r as AutoRequest, lang)}</span>
            <button type="button" onClick={() => setChecksOf(r.id)} className="inline-flex min-h-11 items-center text-[13px] font-semibold text-accent-text hover:underline">
              {t('console.payAuto.detailsButton')}
            </button>
          </div>
        );
      },
    },
    { id: 'receipt', header: t('admin.colReceipt'), cell: (r) => <ReceiptThumb request={r} caption={`${r.referenceCode} · ${r.user.name}`} /> },
    {
      id: 'decision',
      header: t('admin.colAction'),
      cell: (r) =>
        r.status !== 'pending' ? (
          <div className="flex flex-col items-start gap-1.5">
            <StatusBadge status={r.status} />
            {r.status === 'rejected' && r.adminNote && <span className="max-w-[16rem] text-start text-[12.5px] leading-snug text-ink-3">{r.adminNote}</span>}
            {r.decidedAt && <span className="text-[12px] text-ink-3 tnum">{formatDateTime(r.decidedAt, lang)}</span>}
            {canDecide && canUndoAuto(r as AutoRequest) && <UndoAutoButton request={r as AutoRequest} onUndo={(x) => void undoAuto(x)} busy={busyIds.has(r.id)} />}
          </div>
        ) : canDecide ? (
          <div className="flex flex-wrap justify-end gap-2 md:justify-start">
            <Button variant="primary" className="!h-11" disabled={busyIds.has(r.id)} icon={<Check className="size-4" aria-hidden />} onClick={() => void approve(r)}>
              {t('admin.approve')}
            </Button>
            <Button variant="secondary" className="!h-11 text-danger" disabled={busyIds.has(r.id)} icon={<X className="size-4" aria-hidden />} onClick={() => setRejecting(r)}>
              {t('admin.reject')}
            </Button>
          </div>
        ) : (
          <StatusBadge status={r.status} />
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('admin.title')}
        subtitle={t('admin.subtitle')}
        actions={
          <Button variant="secondary" loading={list.loading && list.items.length > 0} icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void list.reload()}>
            {t('admin.refresh')}
          </Button>
        }
      />

      <FilterBar activeCount={active} onClear={clear}>
        <SearchInput value={f.q} onChange={(q) => patch({ q })} label={t('console.requests.search')} placeholder={t('console.requests.searchPh')} />
        <SelectField label={t('console.requests.filterStatus')} value={f.status} onChange={(status) => patch({ status })} options={statusOptions} />
        <SelectField label={t('console.requests.filterMethod')} value={f.method} onChange={(method) => patch({ method })} options={[{ value: '', label: t('console.filters.any') }, ...PAYMENT_METHODS.map((m) => ({ value: m, label: m === 'instapay' ? t('checkout.instapay') : t('checkout.vodafone') }))]} />
        <SelectField label={t('console.requests.filterKind')} value={f.kind} onChange={(kind) => patch({ kind })} options={[{ value: '', label: t('console.filters.any') }, ...PAYMENT_KINDS.map((k) => ({ value: k, label: t(`console.requests.kind.${k}`) }))]} />
        <SelectField label={t('console.requests.filterPlan')} value={f.planCode} onChange={(planCode) => patch({ planCode })} options={[{ value: '', label: t('console.filters.any') }, ...(plans.data ?? []).map((p) => ({ value: p.code, label: lang === 'ar' ? p.name.ar : p.name.en }))]} />
      </FilterBar>

      <div role="group" aria-label={t('console.payAuto.filterLabel')} className="flex flex-col items-start gap-1">
        <span className="text-[12.5px] font-semibold text-ink-3">{t('console.payAuto.filterLabel')}</span>
        <Segmented
          size="md"
          value={f.auto as '' | 'approved' | 'held' | 'dry'}
          // An automatic approval is, by then, an approved request: the usual "Pending" status filter would hide it, so it widens to any status.
          onChange={(auto) => patch(auto && f.status === 'pending' ? { auto, status: 'all' } : { auto })}
          options={AUTO_FILTERS.map((o) => ({ value: o.value, label: t(`console.payAuto.${o.key}`) }))}
        />
      </div>

      {canDecide && selected.size > 0 && (
        <div role="region" aria-label={t('console.requests.bulkBar')} className="sticky top-16 z-[var(--z-sticky)] flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent bg-accent-soft px-4 py-3">
          <p className="text-[14px] font-semibold text-accent-text">
            {t('console.requests.selected', { count: selectedRows.length })} · {formatEgp(bulkTotal, lang)}
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setSelected(new Set())}>
              {t('console.requests.clearSelection')}
            </Button>
            <Button variant="primary" disabled={selectedRows.length === 0} icon={<Check className="size-4" aria-hidden />} onClick={() => setBulkOpen(true)}>
              {t('console.requests.approveSelected')}
            </Button>
          </div>
        </div>
      )}

      <DataTable
        caption={t('admin.title')}
        columns={columns}
        rows={list.items}
        rowKey={(r) => r.id}
        loading={list.loading}
        error={list.error}
        onRetry={() => void list.reload()}
        selection={
          canDecide && pendingIds.length > 0
            ? {
                selected,
                onToggle: (id) => setSelected((s) => toggleId(s, id)),
                onToggleAll: () => setSelected((s) => toggleAll(s, pendingIds.slice(0, BULK_MAX))),
                disabled: (id) => !pendingIds.includes(id),
                label: (id) => t('console.requests.selectRow', { name: list.items.find((r) => r.id === id)?.user.name ?? '' }),
              }
            : undefined
        }
        empty={
          <EmptyState
            icon={<Inbox className="size-6" aria-hidden />}
            title={t(f.status === 'pending' && active === 0 ? 'admin.emptyPendingTitle' : 'admin.emptyAllTitle')}
            body={t(f.status === 'pending' && active === 0 ? 'admin.emptyPendingBody' : 'admin.emptyAllBody')}
          />
        }
        footer={<LoadMore hasMore={list.hasMore} loading={list.loadingMore} error={list.items.length > 0 ? list.error : null} onMore={() => void list.loadMore()} shown={list.items.length} />}
      />

      <AutoChecksDialog request={(list.items.find((r) => r.id === checksOf) as AutoRequest | undefined) ?? null} onClose={() => setChecksOf(null)} onUndo={(r) => void undoAuto(r)} canDecide={canDecide} busy={checksOf ? busyIds.has(checksOf) : false} canReread={isOwner} onReread={(r) => void reread(r)} />

      <ConfirmWithReason
        open={!!rejecting}
        onOpenChange={(o) => !o && setRejecting(null)}
        title={t('admin.rejectTitle', { code: rejecting?.referenceCode ?? '' })}
        description={t('admin.rejectBody', { name: rejecting?.user.name ?? '' })}
        confirmLabel={t('admin.reject')}
        danger
        reasonLabel={t('admin.rejectReason')}
        reasonHint={t('admin.rejectHint')}
        onConfirm={async (note) => {
          const r = rejecting;
          if (!r) return;
          setRejecting(null);
          await decide(r, () => adminApi.requests.reject(r.id, note), { status: 'rejected', adminNote: note }, t('admin.rejected', { name: r.user.name }));
        }}
      />

      <Dialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        title={t('console.requests.bulkTitle', { count: selectedRows.length })}
        description={t('console.requests.bulkBody', { amount: formatEgp(bulkTotal, lang) })}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setBulkOpen(false)}>
              {t('common.cancel')}
            </Button>
            <BulkConfirm onRun={runBulk} onDone={() => setBulkOpen(false)} />
          </>
        }
      >
        <ul className="mt-2 flex max-h-56 flex-col gap-1 overflow-y-auto text-[13.5px]">
          {selectedRows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 rounded-lg bg-surface-2 px-3 py-2">
              <span className="min-w-0 truncate font-medium text-ink">{r.user.name} · {requestTitle(r, lang)}</span>
              <span className="shrink-0 font-bold tnum">{formatEgp(r.amount, lang)}</span>
            </li>
          ))}
        </ul>
        {selectedRows.length >= BULK_MAX && <Card className="mt-3 p-3 text-[12.5px] text-ink-3">{t('console.requests.bulkLimit', { max: BULK_MAX })}</Card>}
      </Dialog>
    </div>
  );
}

function BulkConfirm({ onRun, onDone }: { onRun: () => Promise<void>; onDone: () => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="primary"
      loading={busy}
      icon={<Check className="size-4" aria-hidden />}
      onClick={async () => {
        setBusy(true);
        try {
          await onRun();
        } catch (e) {
          toast(errorText(t, e), { tone: 'error' });
        } finally {
          setBusy(false);
          onDone();
        }
      }}
    >
      {t('console.requests.approveAll')}
    </Button>
  );
}
