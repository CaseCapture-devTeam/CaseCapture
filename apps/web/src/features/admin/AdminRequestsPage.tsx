import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Check, Inbox, Mail, Phone, RefreshCw, X } from 'lucide-react';
import type { AdminPaymentRequestDto } from '@casecapture/shared';
import { Badge, Button, Card, EmptyState, Field, PageHeader, Segmented, Textarea } from '@/ui/primitives';
import { Dialog, confirmDialog, toast } from '@/ui/overlays';
import { isApiError } from '@/features/auth/api';
import { adminApi } from '@/features/billing/api';
import { ReceiptThumb, StatusBadge } from '@/features/billing/parts';
import { currentPackageOf, formatDate, formatDateTime, formatMoney, requestTitle } from '@/features/billing/logic';

type Tab = 'pending' | 'all';

/** The owner's minimal review screen: who paid, what for, the receipt, and Approve / Reject. */
export default function AdminRequestsPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('pending');
  const [items, setItems] = useState<AdminPaymentRequestDto[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [moreBusy, setMoreBusy] = useState(false);
  const [rejecting, setRejecting] = useState<AdminPaymentRequestDto | null>(null);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const seq = useRef(0);

  const load = useCallback(async (which: Tab) => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.list(which === 'pending' ? 'pending' : 'all');
      if (mine !== seq.current) return;
      setItems(res.items);
      setCursor(res.nextCursor);
    } catch (e) {
      if (mine !== seq.current) return;
      setError(isApiError(e) ? e.code : 'unknown');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setItems(null);
    void load(tab);
  }, [tab, load]);

  // Coming back to the tab: look again (new requests may have arrived).
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && void load(tab);
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [tab, load]);

  const loadMore = async () => {
    if (!cursor) return;
    setMoreBusy(true);
    try {
      const res = await adminApi.list(tab === 'pending' ? 'pending' : 'all', cursor);
      setItems((cur) => [...(cur ?? []), ...res.items.filter((n) => !(cur ?? []).some((c) => c.id === n.id))]);
      setCursor(res.nextCursor);
    } catch {
      toast(t('admin.loadFailed'), { tone: 'error' });
    } finally {
      setMoreBusy(false);
    }
  };

  /** Apply a decision right away on screen; put things back if the server says no. */
  async function decide(r: AdminPaymentRequestDto, run: () => Promise<AdminPaymentRequestDto>, optimistic: Partial<AdminPaymentRequestDto>, doneMsg: string) {
    const before = items;
    setBusyIds((s) => new Set(s).add(r.id));
    setItems((cur) => {
      if (!cur) return cur;
      // In the "Pending" list a decided request leaves it at once; in "All" it changes status in place.
      return tab === 'pending' ? cur.filter((x) => x.id !== r.id) : cur.map((x) => (x.id === r.id ? { ...x, ...optimistic } : x));
    });
    try {
      const saved = await run();
      setItems((cur) => (cur && tab === 'all' ? cur.map((x) => (x.id === r.id ? saved : x)) : cur));
      toast(doneMsg, { tone: 'ok' });
    } catch (e) {
      setItems(before);
      const conflict = isApiError(e) && (e.status === 409 || e.status === 404);
      toast(conflict ? t('admin.alreadyDecided') : isApiError(e) && e.code === 'offline' ? t('admin.offline') : t('admin.decideFailed'), { tone: 'error' });
      if (conflict) void load(tab);
    } finally {
      setBusyIds((s) => {
        const n = new Set(s);
        n.delete(r.id);
        return n;
      });
    }
  }

  const approve = async (r: AdminPaymentRequestDto, lang: string) => {
    const ok = await confirmDialog({
      title: t('admin.approveTitle', { code: r.referenceCode }),
      body: t('admin.approveBody', { name: r.user.name, item: requestTitle(r, lang), amount: formatMoney(r.amount, lang) }),
      confirmLabel: t('admin.approve'),
    });
    if (ok) await decide(r, () => adminApi.approve(r.id), { status: 'approved' }, t('admin.approved', { name: r.user.name }));
  };

  const doReject = async (r: AdminPaymentRequestDto, note: string) => {
    setRejecting(null);
    await decide(r, () => adminApi.reject(r.id, note), { status: 'rejected', adminNote: note }, t('admin.rejected', { name: r.user.name }));
  };

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <PageHeader
        title={t('admin.title')}
        subtitle={t('admin.subtitle')}
        actions={
          <Button variant="secondary" loading={loading && !!items} icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void load(tab)}>
            {t('admin.refresh')}
          </Button>
        }
      />

      <div className="mt-5">
        <Segmented
          size="lg"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'pending', label: t('admin.tabPending') },
            { value: 'all', label: t('admin.tabAll') },
          ]}
        />
      </div>

      <div className="mt-5">
        {error && !items ? (
          <Card className="p-6 text-center" role="alert">
            <p className="text-[14.5px] font-medium text-ink-2">{error === 'forbidden' ? t('admin.forbidden') : t('admin.loadFailed')}</p>
            <Button className="mt-3" variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void load(tab)}>
              {t('common.retry')}
            </Button>
          </Card>
        ) : !items ? (
          <div className="flex flex-col gap-3" aria-busy>
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-[var(--radius)] border border-line bg-surface-2 motion-reduce:animate-none" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <Card>
            <EmptyState icon={<Inbox className="size-6" aria-hidden />} title={t(tab === 'pending' ? 'admin.emptyPendingTitle' : 'admin.emptyAllTitle')} body={t(tab === 'pending' ? 'admin.emptyPendingBody' : 'admin.emptyAllBody')} />
          </Card>
        ) : (
          <>
            <RequestsTable items={items} busyIds={busyIds} onApprove={approve} onReject={setRejecting} />
            <RequestCards items={items} busyIds={busyIds} onApprove={approve} onReject={setRejecting} />
            {cursor && (
              <div className="mt-5 flex justify-center">
                <Button variant="secondary" loading={moreBusy} onClick={() => void loadMore()}>
                  {t('admin.loadMore')}
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      <RejectDialog request={rejecting} onClose={() => setRejecting(null)} onConfirm={doReject} />
    </div>
  );
}

/* ------------------------------ pieces ------------------------------ */

interface ListProps {
  items: AdminPaymentRequestDto[];
  busyIds: Set<string>;
  onApprove: (r: AdminPaymentRequestDto, lang: string) => void;
  onReject: (r: AdminPaymentRequestDto) => void;
}

function currentText(r: AdminPaymentRequestDto, t: TFunction, lang: string): string {
  const c = currentPackageOf(r.currentPlan);
  if (c.kind === 'trial') return `${t('admin.freeTrial')} · ${t('admin.trialLeft', { count: c.remaining })}`;
  const name = `${c.name}${c.billing ? ` ${t(c.billing === 'yearly' ? 'subscription.yearly' : 'subscription.monthly').toLowerCase()}` : ''}`;
  return c.endsAt ? `${name} · ${t('admin.endsOn', { date: formatDate(c.endsAt, lang, false) })}` : name;
}

function requestedText(r: AdminPaymentRequestDto, t: TFunction, lang: string): { title: string; sub: string; tag: string | null } {
  const title = requestTitle(r, lang);
  if (r.kind === 'pack') return { title, sub: t('requests.pack', { count: r.packCases ?? 0 }), tag: null };
  const sub = t(r.billing === 'yearly' ? 'subscription.yearly' : 'subscription.monthly');
  const tag = r.preview.isUpgrade ? t('admin.tagUpgrade') : r.preview.scheduled && r.preview.startsAt ? t('admin.tagRenewal', { date: formatDate(r.preview.startsAt, lang, false) }) : null;
  return { title, sub, tag };
}

function Dentist({ r }: { r: AdminPaymentRequestDto }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[14.5px] font-bold text-ink">{r.user.name}</div>
      <a href={`tel:${r.user.phone}`} dir="ltr" className="mt-0.5 inline-flex min-h-11 items-center gap-1.5 text-[13px] font-medium text-accent-text xl:min-h-8 hover:underline">
        <Phone className="size-3.5" aria-hidden />
        {r.user.phone}
      </a>
      <a href={`mailto:${r.user.email}`} dir="ltr" className="flex min-h-11 items-center gap-1.5 break-all xl:min-h-8 text-[12.5px] text-ink-3 hover:text-ink">
        <Mail className="size-3.5 shrink-0" aria-hidden />
        {r.user.email}
      </a>
    </div>
  );
}

function Decision({ r, busy, onApprove, onReject }: { r: AdminPaymentRequestDto; busy: boolean; onApprove: ListProps['onApprove']; onReject: ListProps['onReject'] }) {
  const { t, i18n } = useTranslation();
  if (r.status !== 'pending') {
    return (
      <div className="flex flex-col items-start gap-1.5">
        <StatusBadge status={r.status} />
        {r.status === 'rejected' && r.adminNote && <span className="max-w-[16rem] text-[12.5px] leading-snug text-ink-3">{r.adminNote}</span>}
        {r.decidedAt && <span className="text-[12px] text-ink-3 tnum">{formatDateTime(r.decidedAt, i18n.language)}</span>}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="primary" className="!h-11" disabled={busy} icon={<Check className="size-4" aria-hidden />} onClick={() => onApprove(r, i18n.language)}>
        {t('admin.approve')}
      </Button>
      <Button variant="secondary" className="!h-11 text-danger" disabled={busy} icon={<X className="size-4" aria-hidden />} onClick={() => onReject(r)}>
        {t('admin.reject')}
      </Button>
    </div>
  );
}

function RequestsTable({ items, busyIds, onApprove, onReject }: ListProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const th = 'px-3 py-2.5 text-start text-[12px] font-bold uppercase tracking-[0.05em] text-ink-3';
  return (
    <Card className="hidden overflow-x-auto xl:block">
      <table className="w-full min-w-[880px] border-collapse text-[13.5px]">
        <caption className="sr-only">{t('admin.title')}</caption>
        <thead className="border-b border-line bg-surface-2/60">
          <tr>
            <th scope="col" className={th}>{t('admin.colDentist')}</th>
            <th scope="col" className={th}>{t('admin.colRequested')}</th>
            <th scope="col" className={th}>{t('admin.colPayment')}</th>
            <th scope="col" className={th}>{t('admin.colReceipt')}</th>
            <th scope="col" className={th}>{t('admin.colAction')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {items.map((r) => {
            const req = requestedText(r, t, lang);
            return (
              <tr key={r.id} className="align-top">
                <td className="px-3 py-3.5">
                  <Dentist r={r} />
                  <p className="mt-1.5 max-w-[14rem] text-[12.5px] leading-snug text-ink-3">
                    <span className="font-semibold">{t('admin.colCurrent')}:</span> {currentText(r, t, lang)}
                  </p>
                </td>
                <td className="px-3 py-3.5">
                  <div className="font-bold text-ink">{req.title}</div>
                  <div className="text-[12.5px] text-ink-3">{req.sub}</div>
                  {req.tag && <Badge tone="accent" className="mt-1.5">{req.tag}</Badge>}
                </td>
                <td className="px-3 py-3.5">
                  <div className="text-[15px] font-bold text-ink tnum">{formatMoney(r.amount, lang)}</div>
                  <PaymentFacts r={r} />
                </td>
                <td className="px-3 py-3.5"><ReceiptThumb request={r} caption={`${r.referenceCode} · ${r.user.name}`} /></td>
                <td className="px-3 py-3.5"><Decision r={r} busy={busyIds.has(r.id)} onApprove={onApprove} onReject={onReject} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

function PaymentFacts({ r }: { r: AdminPaymentRequestDto }) {
  const { t, i18n } = useTranslation();
  return (
    <dl className="mt-1 grid gap-x-2 gap-y-0.5 text-[12.5px] text-ink-3" style={{ gridTemplateColumns: 'auto 1fr' }}>
      <dt>{t('admin.method')}</dt>
      <dd className="font-medium text-ink-2">{r.method === 'instapay' ? t('checkout.instapay') : t('checkout.vodafone')}</dd>
      <dt>{t('admin.reference')}</dt>
      <dd dir="ltr" className="font-semibold text-ink-2 tnum">{r.referenceCode}</dd>
      <dt>{t('admin.txnId')}</dt>
      <dd dir="ltr" className="break-all font-medium text-ink-2 tnum">{r.transactionRef}</dd>
      <dt>{t('admin.senderPhone')}</dt>
      <dd dir="ltr" className="font-medium text-ink-2 tnum">{r.senderPhone}</dd>
      <dt>{t('admin.submitted')}</dt>
      <dd className="font-medium text-ink-2 tnum">{formatDateTime(r.createdAt, i18n.language)}</dd>
    </dl>
  );
}

function RequestCards({ items, busyIds, onApprove, onReject }: ListProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  return (
    <ul className="flex flex-col gap-3 xl:hidden">
      {items.map((r) => {
        const req = requestedText(r, t, lang);
        return (
          <li key={r.id}>
            <Card className="p-4">
              <div className="flex items-start justify-between gap-3">
                <Dentist r={r} />
                <ReceiptThumb request={r} caption={`${r.referenceCode} · ${r.user.name}`} />
              </div>
              <div className="mt-3 rounded-xl bg-surface-2 p-3">
                <div className="text-[12px] font-semibold text-ink-3">{t('admin.colCurrent')}</div>
                <div className="text-[13.5px] font-medium text-ink-2">{currentText(r, t, lang)}</div>
              </div>
              <div className="mt-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[12px] font-semibold text-ink-3">{t('admin.colRequested')}</div>
                  <div className="text-[15px] font-bold text-ink">{req.title}</div>
                  <div className="text-[12.5px] text-ink-3">{req.sub}</div>
                  {req.tag && <Badge tone="accent" className="mt-1.5">{req.tag}</Badge>}
                </div>
                <div className="text-[18px] font-bold text-ink tnum">{formatMoney(r.amount, lang)}</div>
              </div>
              <PaymentFacts r={r} />
              <div className="mt-4 border-t border-line pt-3">
                <Decision r={r} busy={busyIds.has(r.id)} onApprove={onApprove} onReject={onReject} />
              </div>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

const NOTE_MAX = 500;

function RejectDialog({ request, onClose, onConfirm }: { request: AdminPaymentRequestDto | null; onClose: () => void; onConfirm: (r: AdminPaymentRequestDto, note: string) => void }) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    setNote('');
    setTouched(false);
  }, [request?.id]);
  const trimmed = note.trim();
  const invalid = trimmed.length === 0;
  return (
    <Dialog
      open={!!request}
      onOpenChange={(o) => !o && onClose()}
      title={t('admin.rejectTitle', { code: request?.referenceCode ?? '' })}
      description={t('admin.rejectBody', { name: request?.user.name ?? '' })}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              setTouched(true);
              if (!invalid && request) onConfirm(request, trimmed);
            }}
          >
            {t('admin.reject')}
          </Button>
        </>
      }
    >
      <div className="pt-2">
        <Field label={t('admin.rejectReason')} htmlFor="reject-note" hint={t('admin.rejectHint')} aside={<span className="text-[12px] text-ink-3 tnum">{trimmed.length}/{NOTE_MAX}</span>}>
          <Textarea
            id="reject-note"
            value={note}
            maxLength={NOTE_MAX}
            onChange={(e) => setNote(e.target.value)}
            aria-invalid={touched && invalid}
            aria-required
            aria-describedby={touched && invalid ? 'reject-note-err' : undefined}
            className={touched && invalid ? '!border-danger' : undefined}
            autoFocus
          />
          {touched && invalid && (
            <p id="reject-note-err" role="alert" className="text-[12.5px] font-medium text-danger">
              {t('admin.rejectRequired')}
            </p>
          )}
        </Field>
      </div>
    </Dialog>
  );
}
