import type { ReactNode } from 'react';
import { Card, cx } from '@/ui/primitives';

/** The small layout pieces of the Sync details screen (a titled card, a list of label / value rows); shared by the screen and the storage test. */
export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Card as="section" className="p-4">
      <h2 className="text-[17px] font-bold text-ink">{title}</h2>
      {hint && <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{hint}</p>}
      <div className="mt-3">{children}</div>
    </Card>
  );
}

export function Rows({ children }: { children: ReactNode }) {
  return <dl className="divide-y divide-line">{children}</dl>;
}

export function Row({ label, value, warn }: { label: string; value: ReactNode; warn?: boolean }) {
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-0.5 py-2">
      <dt className="text-[14px] text-ink-3">{label}</dt>
      <dd className={cx('min-w-0 break-words text-end text-[14px] font-semibold', warn ? 'text-warn' : 'text-ink')}>{value}</dd>
    </div>
  );
}
