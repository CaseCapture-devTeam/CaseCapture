import type { ReactNode } from 'react';
import { Card, cx } from '@/ui/primitives';

/** A titled card: the building block of every console page (a title, a hint, actions on the far side, then content). */
export function Section({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
  id,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  return (
    <Card as="section" id={id} className={cx('overflow-hidden', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            {title && <h2 className="text-[16px] font-bold tracking-[-0.01em] text-ink">{title}</h2>}
            {description && <p className="mt-0.5 max-w-[70ch] text-[13.5px] leading-relaxed text-ink-3">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx('p-4 sm:p-5', bodyClassName)}>{children}</div>
    </Card>
  );
}
