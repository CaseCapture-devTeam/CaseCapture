import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LockKeyhole, RefreshCw, TriangleAlert } from 'lucide-react';
import { Button, Card, EmptyState, cx } from '@/ui/primitives';
import { errorText } from '../errors';
import { isPermissionError } from '../access';

/** "You don't have access to this": shown when the server answers 403 (the menu already hides what a role cannot use). */
export function NoAccess({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <Card className={className}>
      <EmptyState icon={<LockKeyhole className="size-6" aria-hidden />} title={t('console.noAccess.title')} body={t('console.noAccess.body')} />
    </Card>
  );
}

/** A failed load with a "Try again" button. A permission problem shows the friendly no-access message instead. */
export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const { t } = useTranslation();
  if (isPermissionError(error)) return <NoAccess className={className} />;
  return (
    <Card className={className} role="alert">
      <EmptyState
        icon={<TriangleAlert className="size-6" aria-hidden />}
        title={t('console.loadFailed.title')}
        body={errorText(t, error)}
        action={
          onRetry && (
            <Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={onRetry}>
              {t('common.retry')}
            </Button>
          )
        }
      />
    </Card>
  );
}

/** Grey pulsing placeholder block. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none', className)} />;
}

export function LoadingBlock({ rows = 3, className }: { rows?: number; className?: string }) {
  const { t } = useTranslation();
  return (
    <div className={cx('flex flex-col gap-3', className)} aria-busy role="status" aria-label={t('common.loading')}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-24" />
      ))}
    </div>
  );
}

/** Inline callout (info / warning / danger). */
export function Callout({ tone = 'info', children, className }: { tone?: 'info' | 'warn' | 'danger'; children: ReactNode; className?: string }) {
  const tones = { info: 'bg-accent-soft text-accent-text', warn: 'bg-warn-soft text-warn', danger: 'bg-danger-soft text-danger' };
  return (
    <div role={tone === 'danger' ? 'alert' : 'note'} className={cx('rounded-xl px-3.5 py-3 text-[13.5px] font-medium leading-snug', tones[tone], className)}>
      {children}
    </div>
  );
}
