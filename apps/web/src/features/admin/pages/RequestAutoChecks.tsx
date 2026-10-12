import { useTranslation } from 'react-i18next';
import { Check, Undo2, X } from 'lucide-react';
import type { AdminPaymentRequestDto } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { formatDateTime } from '@/features/billing/logic';
import { undoLeftMs, type RechargeFields } from '@/features/billing/autoDecision';
import { formatEgp } from '../format';
import { canUndoAuto, remainingText } from '../rechargeLogic';

export type AutoRequest = AdminPaymentRequestDto & RechargeFields;

/** The "Undo automatic approval" button, with the time left. Shown only while the server's undo window is open. */
export function UndoAutoButton({ request, onUndo, busy, now = Date.now(), className }: { request: AutoRequest; onUndo: (r: AutoRequest) => void; busy?: boolean; now?: number; className?: string }) {
  const { t, i18n } = useTranslation();
  if (!canUndoAuto(request, now)) return null;
  return (
    <div className={cx('flex flex-col items-start gap-1', className)}>
      <Button variant="secondary" className="!h-11" disabled={busy} icon={<Undo2 className="size-4" aria-hidden />} onClick={() => onUndo(request)}>
        {t('console.payAuto.undo')}
      </Button>
      <span className="text-[12px] text-ink-3">{t('console.payAuto.undoLeft', { time: remainingText(undoLeftMs(request, now), i18n.language) })}</span>
    </div>
  );
}

/** What the system looked at for one payment: a tick or a cross per check, what the phone read off the picture, and the undo button. */
export function AutoChecksDialog({ request, onClose, onUndo, canDecide, busy }: { request: AutoRequest | null; onClose: () => void; onUndo: (r: AutoRequest) => void; canDecide: boolean; busy?: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const r = request;
  const checks = r?.auto?.checks ?? [];
  const read = r?.read ?? null;
  const rows: { label: string; value: string }[] = [];
  if (read) {
    if (read.app) rows.push({ label: t('console.payAuto.readApp'), value: t(read.app === 'instapay' ? 'console.payAuto.appInstapay' : read.app === 'vodafone_cash' ? 'console.payAuto.appVodafone' : 'console.payAuto.appUnknown') });
    if (read.amount !== undefined) rows.push({ label: t('console.payAuto.readAmount'), value: formatEgp(read.amount, lang) });
    if (read.ref) rows.push({ label: t('console.payAuto.readRef'), value: read.ref });
    if (read.receiver) rows.push({ label: t('console.payAuto.readReceiver'), value: read.receiver });
    if (read.paidAt) rows.push({ label: t('console.payAuto.readPaidAt'), value: formatDateTime(new Date(read.paidAt).toISOString(), lang) });
    if (read.confidence !== undefined) rows.push({ label: t('console.payAuto.readConfidence'), value: `${Math.round(read.confidence * 100)}%` });
  }
  return (
    <Dialog
      open={!!r}
      onOpenChange={(o) => !o && onClose()}
      title={t('console.payAuto.detailsTitle')}
      description={r ? t('console.payAuto.detailsBody', { name: r.user.name }) : undefined}
      size="md"
      footer={
        <Button variant="ghost" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      {r && (
        <div className="mt-2 flex flex-col gap-4" data-auto-checks>
          {checks.length === 0 ? (
            <p className="text-[13.5px] text-ink-3">{t('console.payAuto.noChecks')}</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {checks.map((c) => (
                <li key={c.id} data-check={c.id} data-ok={c.ok} className={cx('flex items-start gap-2.5 rounded-lg px-3 py-2.5', c.ok ? 'bg-ok-soft' : 'bg-danger-soft')}>
                  {c.ok ? <Check className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden /> : <X className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />}
                  <div className="min-w-0">
                    <span className="sr-only">{t(c.ok ? 'console.payAuto.passed' : 'console.payAuto.failed')}: </span>
                    <span className="text-[14px] font-medium text-ink">{t(`console.payAuto.check.${c.id}.${c.ok ? 'ok' : 'bad'}`)}</span>
                    {c.note && (
                      <div dir="auto" className="mt-0.5 text-[12.5px] text-ink-3">
                        {c.note}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          <section aria-label={t('console.payAuto.readTitle')}>
            <h3 className="text-[13px] font-bold uppercase tracking-wide text-ink-3">{t('console.payAuto.readTitle')}</h3>
            {rows.length === 0 ? (
              <p className="mt-1 text-[13.5px] text-ink-3">{t('console.payAuto.readNone')}</p>
            ) : (
              <dl className="mt-1.5 grid gap-x-3 gap-y-1 text-[13.5px]" style={{ gridTemplateColumns: 'auto 1fr' }}>
                {rows.map((row) => (
                  <div key={row.label} className="contents">
                    <dt className="text-ink-3">{row.label}</dt>
                    <dd dir="ltr" className="break-all text-start font-semibold text-ink tnum rtl:text-right">
                      {row.value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </section>

          {canDecide && <UndoAutoButton request={r} onUndo={onUndo} busy={busy} />}
        </div>
      )}
    </Dialog>
  );
}
