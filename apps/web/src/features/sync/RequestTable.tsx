import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleCheck, RotateCw, TriangleAlert } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { sizeText } from '@/features/drive/diag/deviceInfo';
import type { PassReport, PassRequest } from '@/features/drive/passReport';

/**
 * The requests of one sync pass as a small table: what kind of request it was, the status code, the answer in short words, how long it took, how big it was and whether it was
 * tried again (and why). Failed ones come first, then the slowest. Never an address, a token or a name (see `drive/netLog.ts`).
 */

/** How many rows show before "Show all". */
export const REQUESTS_SHOWN = 8;

const isBad = (r: PassRequest): boolean => (r.reason !== undefined && r.reason !== 'ok') || r.status === null || r.status >= 400;

/** Failed ones first (slowest first), then the rest, slowest first. */
export function orderRequests(list: readonly PassRequest[]): PassRequest[] {
  return [...list].sort((a, b) => Number(isBad(b)) - Number(isBad(a)) || b.ms - a.ms);
}

export function RequestTable({ pass, ms }: { pass: PassReport; ms: (v: number) => string }) {
  const { t, i18n } = useTranslation();
  const num = (n: number) => new Intl.NumberFormat(i18n.language).format(n);
  const [all, setAll] = useState(false);
  const list = pass.requestList;
  if (!list || list.length === 0) return null;
  const ordered = orderRequests(list);
  const shown = all ? ordered : ordered.slice(0, REQUESTS_SHOWN);
  const failed = ordered.filter(isBad).length;
  return (
    <div className="mt-3" data-requests={pass.id}>
      <h4 className="text-[13px] font-semibold text-ink-2">
        {t('syncDetails.requests.title', { count: list.length })}
        {failed > 0 && <span className="ms-1.5 text-warn">{t('syncDetails.requests.failedCount', { count: failed })}</span>}
      </h4>
      <div role="table" aria-label={t('syncDetails.requests.label')} className="mt-1.5 overflow-hidden rounded-lg border border-line">
        <div role="row" className="hidden grid-cols-[1.4fr_0.6fr_1.2fr_0.8fr_0.8fr] gap-2 bg-surface-2 px-3 py-1.5 text-[11.5px] font-semibold text-ink-3 sm:grid">
          <span role="columnheader">{t('syncDetails.requests.col.kind')}</span>
          <span role="columnheader">{t('syncDetails.requests.col.status')}</span>
          <span role="columnheader">{t('syncDetails.requests.col.answer')}</span>
          <span role="columnheader">{t('syncDetails.requests.col.time')}</span>
          <span role="columnheader">{t('syncDetails.requests.col.size')}</span>
        </div>
        {shown.map((r, i) => {
          const bad = isBad(r);
          const reason = r.reason ?? (r.failure === 'timeout' ? 'timed_out' : r.failure === 'offline' ? 'no_connection' : r.status === null ? 'other' : 'ok');
          return (
            <div
              key={`${r.at}-${i}`}
              role="row"
              data-request-row
              data-bad={bad}
              className={cx('grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 border-t border-line px-3 py-2 text-[13px] first:border-t-0 sm:grid-cols-[1.4fr_0.6fr_1.2fr_0.8fr_0.8fr] sm:items-center sm:gap-2', bad && 'bg-warn-soft/40')}
            >
              <span role="cell" className="flex min-w-0 items-center gap-1.5 text-ink">
                {bad ? <TriangleAlert className="size-3.5 shrink-0 text-warn" aria-hidden /> : <CircleCheck className="size-3.5 shrink-0 text-ok" aria-hidden />}
                <span className="min-w-0 break-words">{t(`syncDetails.requestKind.${r.kind}`)}</span>
              </span>
              <span role="cell" className="text-end font-semibold tabular-nums text-ink-2 sm:text-start" dir="ltr">
                {r.status === null ? t('syncDetails.requests.noStatus') : r.status}
              </span>
              <span role="cell" className={cx('col-span-2 sm:col-span-1', bad ? 'text-warn' : 'text-ink-3')}>
                {t(`syncDetails.requests.reason.${reason}`)}
                {r.code && (
                  <span className="ms-1 text-ink-3" dir="ltr">
                    ({r.code})
                  </span>
                )}
                {r.retried && (
                  <span className="ms-1.5 inline-flex items-center gap-0.5 text-ink-3">
                    <RotateCw className="size-3" aria-hidden />
                    {t('syncDetails.requests.retried', { reason: t(`syncDetails.requests.reason.${r.retried}`) })}
                  </span>
                )}
              </span>
              <span role="cell" className="tabular-nums text-ink-2">
                {ms(r.ms)}
              </span>
              <span role="cell" className="text-end tabular-nums text-ink-3 sm:text-start" dir="ltr">
                {r.bytes ? sizeText(r.bytes) : t('syncDetails.requests.noSize')}
              </span>
            </div>
          );
        })}
      </div>
      {ordered.length > REQUESTS_SHOWN && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-1 inline-flex h-11 items-center text-[13px] font-semibold text-accent-text hover:underline" aria-expanded={all}>
          {all ? t('syncDetails.requests.fewer') : t('syncDetails.requests.showAll', { count: num(ordered.length) })}
        </button>
      )}
      {pass.retries && pass.retries.length > 0 && (
        <p className="mt-1 text-[12.5px] text-ink-3" data-retries>
          {t('syncDetails.requests.retries', {
            list: pass.retries.map((r) => t('syncDetails.requests.retryItem', { count: r.count, kind: t(`syncDetails.requestKind.${r.kind}`), reason: t(`syncDetails.requests.reason.${r.reason}`), wait: ms(r.waitMs) })).join(' · '),
          })}
        </p>
      )}
    </div>
  );
}
