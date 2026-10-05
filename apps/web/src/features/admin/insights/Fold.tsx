import { useId, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Card, cx } from '@/ui/primitives';

/**
 * A closed-by-default card: a title and a one-line summary that stay visible, and a body that is only built while the card is open
 * (so a closed fold costs nothing). The whole header is one 44 px button.
 */
export function Fold({
  id,
  title,
  summary,
  open,
  onToggle,
  children,
  nested,
}: {
  /** Used for tests and for the persisted list. */
  id: string;
  title: ReactNode;
  summary?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  /** Inside another card: its title is one heading level lower. */
  nested?: boolean;
}) {
  const uid = useId();
  const bodyId = `${uid}-body`;
  const Heading = nested ? 'h4' : 'h3';
  return (
    <Card as="section" data-fold={id} className="overflow-hidden">
      <Heading className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors duration-150 hover:bg-surface-2 sm:px-5"
        >
          <span className="min-w-0">
            <span className="block text-[15px] font-bold text-ink">{title}</span>
            {summary && <span className="mt-0.5 block text-[13px] leading-snug text-ink-3">{summary}</span>}
          </span>
          <ChevronDown className={cx('size-5 shrink-0 text-ink-3 transition-transform duration-150', open && 'rotate-180')} aria-hidden />
        </button>
      </Heading>
      {open && (
        <div id={bodyId} className="border-t border-line p-4 sm:p-5">
          {children}
        </div>
      )}
    </Card>
  );
}
