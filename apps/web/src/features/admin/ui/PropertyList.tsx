import type { ReactNode } from 'react';
import { cx } from '@/ui/primitives';

export interface Property {
  label: ReactNode;
  value: ReactNode;
  /** Show the value left-to-right even in Arabic (emails, phone numbers, codes). */
  ltr?: boolean;
  hidden?: boolean;
}

/** Label / value rows ("Phone — +20 …"). Two columns from `sm`; values wrap instead of overflowing. */
export function PropertyList({ items, columns = 2, className }: { items: Property[]; columns?: 1 | 2 | 3; className?: string }) {
  const cols = columns === 1 ? '' : columns === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-2 xl:grid-cols-3';
  return (
    <dl className={cx('grid gap-x-8 gap-y-4', cols, className)}>
      {items
        .filter((i) => !i.hidden)
        .map((i, n) => (
          <div key={n} className="min-w-0">
            <dt className="text-[12px] font-semibold uppercase tracking-[0.04em] text-ink-3">{i.label}</dt>
            <dd dir={i.ltr ? 'ltr' : undefined} className={cx('mt-0.5 break-words text-[14.5px] font-medium text-ink', i.ltr && 'tnum rtl:text-right')}>
              {i.value ?? '—'}
            </dd>
          </div>
        ))}
    </dl>
  );
}
