import { useTranslation } from 'react-i18next';
import { Users } from 'lucide-react';
import { SEGMENT_PREVIEW_SAMPLE } from '@casecapture/shared';
import { cx } from '@/ui/primitives';
import { errorText } from '../errors';
import { formatNumber } from '../format';
import { Skeleton } from '../ui/States';
import type { PreviewState } from './usePreview';

/** "This reaches 23 dentists now", with the first names so the owner can see the rule does what they meant. */
export function PreviewPanel({ state, lang, showNames = true, className }: { state: PreviewState; lang: string; showNames?: boolean; className?: string }) {
  const { t } = useTranslation();
  const { data, loading, error } = state;
  const n = (v: number) => formatNumber(v, lang);
  return (
    <div className={cx('rounded-xl border border-line bg-surface-2/60 p-3.5', className)} aria-busy={loading || undefined} data-preview-panel>
      <div className="flex items-center gap-2.5" role="status" aria-live="polite">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
          <Users className="size-[18px]" aria-hidden />
        </span>
        {data ? (
          <p className={cx('text-[15px] font-bold text-ink transition-opacity duration-150', loading && 'opacity-50')}>{t('console.messaging.preview.reaches', { count: data.count, n: n(data.count) })}</p>
        ) : loading ? (
          <Skeleton className="h-5 w-48" />
        ) : (
          <p className="text-[13.5px] text-ink-3">{t('console.messaging.preview.none')}</p>
        )}
      </div>
      {error !== null && error !== undefined && (
        <p role="alert" className="mt-2 text-[13px] font-medium text-danger">
          {errorText(t, error)}
        </p>
      )}
      {showNames && data && data.count > 0 && (
        <div className={cx('mt-3 transition-opacity duration-150', loading && 'opacity-50')}>
          <p className="text-[12px] font-semibold text-ink-3">{t('console.messaging.preview.first', { count: Math.min(data.sample.length, SEGMENT_PREVIEW_SAMPLE), n: n(Math.min(data.sample.length, SEGMENT_PREVIEW_SAMPLE)) })}</p>
          <ul className="m-0 mt-1.5 flex list-none flex-wrap gap-1.5 p-0">
            {data.sample.map((p) => (
              <li key={p.id} className="max-w-full truncate rounded-full bg-surface px-2.5 py-1 text-[12.5px] font-medium text-ink-2 ring-1 ring-line">
                {p.name || '—'}
              </li>
            ))}
          </ul>
          {data.count > data.sample.length && <p className="mt-1.5 text-[12.5px] text-ink-3">{t('console.messaging.preview.more', { count: data.count - data.sample.length, n: n(data.count - data.sample.length) })}</p>}
        </div>
      )}
    </div>
  );
}
