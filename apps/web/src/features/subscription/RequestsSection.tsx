import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Receipt, RefreshCw, Send, Trash2, WifiOff } from 'lucide-react';
import { creditsOf, type PaymentRequestDto } from '@casecapture/shared';
import type { PendingRequestRow } from '@/storage/db';
import { Badge, Button, Card, EmptyState, SectionTitle } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { isApiError } from '@/features/auth/api';
import { useBilling } from '@/features/billing/store';
import { useCreditPrice } from '@/features/billing/useCreditPrice';
import { CopyButton, ReceiptThumb, StatusBadge } from '@/features/billing/parts';
import { formatDate, formatDateTime, formatMoney, packLabel, pick, priceOf, requestTiming, requestTitle } from '@/features/billing/logic';
import { readPlansLook } from '@/app/diagnoseProto';

/** Payment history: requests waiting for the internet first, then everything sent, newest first. */
export function RequestsSection() {
  const { t } = useTranslation();
  const requests = useBilling((s) => s.requests);
  const state = useBilling((s) => s.requestsState);
  const pending = useBilling((s) => s.pending);

  const empty = (requests?.length ?? 0) === 0 && pending.length === 0;

  return (
    <section aria-labelledby="requests-title">
      <SectionTitle title={<span id="requests-title">{t('requests.title')}</span>} subtitle={readPlansLook() === 'b' ? undefined : t('requests.subtitle')} />

      {state.status === 'error' && !requests && pending.length === 0 ? (
        <Card className="p-6 text-center" role="alert">
          <p className="text-[14.5px] font-medium text-ink-2">{t('requests.loadFailed')}</p>
          <Button className="mt-3" variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void useBilling.getState().loadRequests()}>
            {t('common.retry')}
          </Button>
        </Card>
      ) : !requests && state.status !== 'error' && pending.length === 0 ? (
        <div className="flex flex-col gap-3" aria-busy>
          {[0, 1].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-[var(--radius)] border border-line bg-surface-2 motion-reduce:animate-none" />
          ))}
        </div>
      ) : empty ? (
        <Card>
          <EmptyState icon={<Receipt className="size-6" aria-hidden />} title={t('requests.emptyTitle')} body={t('requests.emptyBody')} />
        </Card>
      ) : (
        <ul className="flex flex-col gap-3">
          {pending.map((row) => (
            <li key={row.id}>
              <PendingCard row={row} />
            </li>
          ))}
          {(requests ?? []).map((r) => (
            <li key={r.id}>
              <RequestCard r={r} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function methodLabel(t: (k: string) => string, m: PaymentRequestDto['method'] | PendingRequestRow['fields']['method']) {
  return m === 'instapay' ? t('checkout.instapay') : t('checkout.vodafone');
}

function RequestCard({ r }: { r: PaymentRequestDto }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const price = useCreditPrice();
  const [busy, setBusy] = useState(false);
  const title = requestTitle(r, lang);
  const timing = requestTiming(r);
  const sub =
    r.kind === 'plan'
      ? t(r.billing === 'yearly' ? 'subscription.yearly' : 'subscription.monthly')
      : r.kind === 'topup'
        ? r.topupBonus
          ? creditsOf(r.topupBonus, price) > 0 ? t('wallet.requestWithBonus', { bonus: creditsOf(r.topupBonus, price) }) : t('wallet.requestTopup')
          : t('wallet.requestTopup')
        : t('requests.pack', { count: r.packCases ?? 0 });

  const cancel = async () => {
    const ok = await confirmDialog({
      title: t('requests.cancelTitle'),
      body: t('requests.cancelBody'),
      confirmLabel: t('requests.cancelConfirm'),
      cancelLabel: t('requests.cancelKeep'),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await useBilling.getState().cancelRequest(r.id);
      toast(t('requests.cancelled'));
    } catch (e) {
      // 409: it was decided in the meantime — show the real state.
      toast(isApiError(e) && e.code === 'offline' ? t('subscription.needInternet') : t('requests.cancelFailed'), { tone: 'error' });
      void useBilling.getState().refresh();
    } finally {
      setBusy(false);
    }
  };

  // PROTOTYPE (Plans look b, owner 2026-11-28): one compact row. Title and amount on one line; then the status, the kind (never the title twice), the date
  // and the method. The reference stays one tap away on the receipt (and with its copy button while the payment waits).
  if (readPlansLook() === 'b') {
    const kind = sub === title ? null : sub.startsWith(`${title} · `) ? sub.slice(title.length + 3) : sub;
    return (
      <Card className="p-3.5 sm:p-4" data-testid="request-row">
        <div className="flex items-center gap-3">
          <ReceiptThumb request={r} caption={`${r.referenceCode} · ${title}`} size="sm" />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-[15px] font-bold text-ink">{title}</span>
              <span className="shrink-0 text-[15px] font-bold text-ink tnum">{formatMoney(r.amount, lang)}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-3">
              <StatusBadge status={r.status} />
              <span className="tnum">{[kind, formatDate(r.createdAt, lang), methodLabel(t, r.method)].filter(Boolean).join(' · ')}</span>
            </div>
          </div>
        </div>
        {r.status === 'rejected' && r.adminNote && (
          <p className="mt-2.5 rounded-lg bg-danger-soft px-3 py-2 text-[13.5px] leading-snug text-danger">
            <span className="font-bold">{t('requests.reason')}</span> {r.adminNote}
          </p>
        )}
        {r.status === 'pending' && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
            <div className="text-[13px] text-ink-3">
              <p>{t('requests.pendingHint')}</p>
              {timing && (
                <p className="mt-0.5 font-semibold text-ink-2" data-testid="request-timing">
                  {timing.kind === 'now' ? t('requests.pendingStartsNow') : t('requests.pendingStartsOn', { date: formatDate(timing.startsAt, lang) })}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <CopyButton value={r.referenceCode} label={t('requests.reference')} />
              <Button variant="ghost" className="!h-11 text-danger" loading={busy} onClick={() => void cancel()}>
                {t('requests.cancel')}
              </Button>
            </div>
          </div>
        )}
      </Card>
    );
  }

  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-start gap-3.5">
        <ReceiptThumb request={r} caption={`${r.referenceCode} · ${title}`} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
            <div className="min-w-0">
              <div className="truncate text-[15.5px] font-bold text-ink">{title}</div>
              <div className="text-[13px] text-ink-3">{sub}</div>
            </div>
            <div className="flex flex-col items-end gap-1.5">
              <span className="text-[16px] font-bold text-ink tnum">{formatMoney(r.amount, lang)}</span>
              <StatusBadge status={r.status} />
            </div>
          </div>
          <dl className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-ink-3">
            <div className="flex items-center gap-1">
              <dt className="sr-only">{t('requests.method')}</dt>
              <dd>{methodLabel(t, r.method)}</dd>
            </div>
            <div className="flex items-center gap-1">
              <dt>{t('requests.reference')}</dt>
              <dd dir="ltr" className="font-semibold text-ink-2 tnum">{r.referenceCode}</dd>
            </div>
            <div className="flex items-center gap-1">
              <dt className="sr-only">{t('requests.date')}</dt>
              <dd className="tnum">{formatDateTime(r.createdAt, lang)}</dd>
            </div>
          </dl>
        </div>
      </div>

      {r.status === 'rejected' && r.adminNote && (
        <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-[13.5px] leading-snug text-danger">
          <span className="font-bold">{t('requests.reason')}</span> {r.adminNote}
        </p>
      )}
      {r.status === 'pending' && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <div className="text-[13px] text-ink-3">
            <p>{t('requests.pendingHint')}</p>
            {timing && (
              <p className="mt-0.5 font-semibold text-ink-2" data-testid="request-timing">
                {timing.kind === 'now' ? t('requests.pendingStartsNow') : t('requests.pendingStartsOn', { date: formatDate(timing.startsAt, lang) })}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <CopyButton value={r.referenceCode} label={t('requests.reference')} />
            <Button variant="ghost" className="!h-11 text-danger" loading={busy} onClick={() => void cancel()}>
              {t('requests.cancel')}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function PendingCard({ row }: { row: PendingRequestRow }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const plans = useBilling((s) => s.plans);
  const [busy, setBusy] = useState(false);
  const f = row.fields;

  let title: string;
  let amount: number;
  if (f.kind === 'plan') {
    const p = plans?.plans.find((x) => x.code === f.planCode);
    title = p ? pick(p.name, lang) : f.planCode;
    amount = p ? priceOf(p, f.billing) : 0;
  } else if (f.kind === 'pack') {
    const p = plans?.packs.find((x) => x.code === f.packCode);
    title = p ? packLabel(p, lang) : f.packCode;
    amount = p?.price ?? 0;
  } else {
    title = lang === 'ar' ? 'شحن رصيد' : 'Credit recharge';
    amount = f.topupAmount;
  }

  return (
    <Card className="border-warn/30 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <div className="truncate text-[15.5px] font-bold text-ink">{title}</div>
          <div className="text-[13px] text-ink-3">
            {f.kind === 'plan' ? t(f.billing === 'yearly' ? 'subscription.yearly' : 'subscription.monthly') : f.kind === 'topup' ? t('wallet.requestTopup') : t('requests.packLabel')} · {methodLabel(t, f.method)}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          {amount > 0 && <span className="text-[16px] font-bold text-ink tnum">{formatMoney(amount, lang)}</span>}
          <Badge tone={row.failed ? 'danger' : 'warn'} className="!py-1">
            {row.failed ? null : <WifiOff className="size-3.5" aria-hidden />}
            {row.failed ? t('requests.notSent') : t('requests.waiting')}
          </Badge>
        </div>
      </div>
      <p className="mt-2.5 text-[13px] leading-snug text-ink-3">
        {row.failed ? t('requests.failedBody', { code: row.error ? t(`checkout.errors.${row.error}`, { defaultValue: row.error }) : '' }) : t('requests.waitingBody')}
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <span className="text-[12.5px] text-ink-3 tnum">{formatDateTime(row.createdAt, lang)}</span>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            className="!h-11"
            loading={busy}
            icon={<Send className="size-4" aria-hidden />}
            onClick={async () => {
              setBusy(true);
              try {
                await useBilling.getState().retryPending(row.id);
              } finally {
                setBusy(false);
              }
            }}
          >
            {row.failed ? t('requests.tryAgain') : t('requests.sendNow')}
          </Button>
          <Button
            variant="ghost"
            className="!h-11 text-danger"
            icon={<Trash2 className="size-4" aria-hidden />}
            onClick={async () => {
              const ok = await confirmDialog({ title: t('requests.discardTitle'), body: t('requests.discardBody'), confirmLabel: t('requests.discard'), danger: true });
              if (ok) await useBilling.getState().discardPending(row.id);
            }}
          >
            {t('requests.discard')}
          </Button>
        </div>
      </div>
    </Card>
  );
}
