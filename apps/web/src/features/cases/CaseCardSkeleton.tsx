import { cx } from '@/ui/primitives';

/**
 * A placeholder with the size of a `CaseCard` (cover block, two text lines, a footer line), so cases that are still on their way in take their
 * place without the page moving. The pulse stops under "reduce motion".
 */
export function CaseCardSkeleton({ className }: { className?: string }) {
  const bar = 'rounded bg-line animate-pulse motion-reduce:animate-none';
  return (
    <div aria-hidden data-case-skeleton className={cx('flex flex-col overflow-hidden rounded-[var(--radius)] border border-line bg-surface', className)}>
      <div className="aspect-[16/10] bg-surface-2" />
      <div className="flex flex-col gap-2 p-3.5">
        <div className="flex items-start gap-2.5">
          <div className="size-8 shrink-0 rounded-lg bg-surface-2" />
          <div className="min-w-0 flex-1 space-y-2 pt-0.5">
            <div className={cx(bar, 'h-3.5 w-3/4')} />
            <div className={cx(bar, 'h-3 w-1/2')} />
          </div>
        </div>
        <div className={cx(bar, 'mt-2 h-3 w-1/3')} />
      </div>
    </div>
  );
}
