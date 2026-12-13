import { Eye } from 'lucide-react';
import { cx } from '@/ui/primitives';

/**
 * "Opened 3 times" / "Not opened yet" as a small chip with an eye, the first thing the eye finds on a link card (a shared case, a patient page). It is quiet
 * grey until somebody opened the link and turns accent-soft after, so a new open is noticed; the words carry the meaning, the colour only helps.
 */
export function OpenedChip({ label, opened, testId }: { label: string; opened: boolean; testId?: string }) {
  return (
    <span
      data-testid={testId}
      data-opened={opened ? 'true' : 'false'}
      className={cx(
        'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-semibold leading-none',
        opened ? 'bg-accent-soft text-accent-text' : 'bg-surface-2 text-ink-2',
      )}
    >
      <Eye className="size-3.5 shrink-0" aria-hidden />
      {label}
    </span>
  );
}
