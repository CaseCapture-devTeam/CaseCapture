import { useTranslation } from 'react-i18next';
import { Check, RotateCw, Undo2, X } from 'lucide-react';
import type { AdminPaymentRequestDto } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { formatDateTime } from '@/features/billing/logic';
import { undoLeftMs, type RechargeFields } from '@/features/billing/autoDecision';
import type { TFunction } from 'i18next';
import { formatEgp } from '../format';
import { SectionFold } from '@/ui/fold';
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

/** The rows of "what the AI read": what the server judged, plus the extra things the reader saw. Pure. */
export function readRows(t: TFunction, request: Pick<AutoRequest, 'read' | 'ai'>, lang: string): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  const read = request.read ?? null;
  const extra = request.ai?.extra ?? {};
  if (read?.app) rows.push({ label: t('console.payAuto.readApp'), value: t(read.app === 'instapay' ? 'console.payAuto.appInstapay' : read.app === 'vodafone_cash' ? 'console.payAuto.appVodafone' : 'console.payAuto.appUnknown') });
  const status = read?.status ?? extra.status;
  if (status) rows.push({ label: t('console.payAuto.readStatus'), value: t(`console.payAuto.statusValue.${status}`) });
  if (read?.amount !== undefined) rows.push({ label: t('console.payAuto.readAmount'), value: formatEgp(read.amount, lang) });
  if (extra.fee !== undefined) rows.push({ label: t('console.payAuto.readFee'), value: formatEgp(extra.fee, lang) });
  if (extra.total !== undefined) rows.push({ label: t('console.payAuto.readTotal'), value: formatEgp(extra.total, lang) });
  if (read?.ref) rows.push({ label: t('console.payAuto.readRef'), value: read.ref });
  if (read?.receiver) rows.push({ label: t('console.payAuto.readReceiver'), value: read.receiver });
  if (extra.receiverName) rows.push({ label: t('console.payAuto.readReceiverName'), value: extra.receiverName });
  if (extra.sender) rows.push({ label: t('console.payAuto.readSender'), value: extra.sender });
  if (read?.paidAt) rows.push({ label: t('console.payAuto.readPaidAt'), value: formatDateTime(new Date(read.paidAt).toISOString(), lang) });
  if (extra.digits) rows.push({ label: t('console.payAuto.readDigits'), value: t(`console.payAuto.digitsValue.${extra.digits}`) });
  if (extra.edited) rows.push({ label: t('console.payAuto.readEdited'), value: !extra.edited.value ? t('console.payAuto.readEditedNo') : extra.edited.reason ? t('console.payAuto.readEditedYes', { reason: extra.edited.reason }) : t('console.payAuto.readEditedYesPlain') });
  if (read?.confidence !== undefined) rows.push({ label: t('console.payAuto.readConfidence'), value: `${Math.round(read.confidence * 100)}%` });
  return rows;
}

/** Who read the picture and how long it took, or why the AI could not read it. */
export function readerLine(t: TFunction, ai: AutoRequest['ai']): string | null {
  if (!ai) return null;
  if (!ai.ok) return t('console.payAuto.readerFailed', { reason: t(`console.payAuto.reason.${ai.reason ?? 'unknown'}`, { defaultValue: t('console.payAuto.reason.unknown') }) });
  // Brand names are the same in both languages.
  const provider = ai.provider === 'workers_ai' ? 'Cloudflare AI' : ai.provider === 'anthropic' ? 'Anthropic' : ai.provider;
  return t('console.payAuto.readerLine', { who: ai.model ? `${provider} · ${ai.model}` : provider, seconds: (Math.round(ai.ms / 100) / 10).toString() });
}

/**
 * What the system looked at for one payment: a tick or a cross per check, what the AI reader read off the picture (and how it did), the owner's "Read again"
 * button and the undo button.
 */
export function AutoChecksDialog({
  request,
  onClose,
  onUndo,
  canDecide,
  busy,
  canReread = false,
  onReread,
}: {
  request: AutoRequest | null;
  onClose: () => void;
  onUndo: (r: AutoRequest) => void;
  canDecide: boolean;
  busy?: boolean;
  /** The owner may ask the AI to read the saved picture again. */
  canReread?: boolean;
  onReread?: (r: AutoRequest) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const r = request;
  const checks = r?.auto?.checks ?? [];
  const rows = r ? readRows(t, r, lang) : [];
  const line = r ? readerLine(t, r.ai) : null;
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
            {line && (
              <p data-reader-line className={cx('mt-1 text-[13px]', r.ai?.ok === false ? 'font-semibold text-danger' : 'text-ink-3')}>
                {line}
              </p>
            )}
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

          {r.ai?.raw && (
            <SectionFold variant="plain" level={4} keepMounted="always" title={t('console.payAuto.rawTitle')} titleClassName="text-[13px] font-semibold text-accent-text" data={{ root: { 'data-ai-raw': '' } }}>
              <pre dir="ltr" className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-surface-2 p-3 text-start text-[12px] text-ink-2">
                {r.ai.raw}
              </pre>
            </SectionFold>
          )}

          {canReread && onReread && (
            <div className="flex flex-col items-start gap-1">
              <Button variant="secondary" className="!h-11" disabled={busy || r.status !== 'pending'} icon={<RotateCw className="size-4" aria-hidden />} onClick={() => onReread(r)}>
                {t('console.payAuto.reread')}
              </Button>
              <span className="text-[12px] text-ink-3">{t('console.payAuto.rereadHint')}</span>
            </div>
          )}

          {canDecide && <UndoAutoButton request={r} onUndo={onUndo} busy={busy} />}
        </div>
      )}
    </Dialog>
  );
}
