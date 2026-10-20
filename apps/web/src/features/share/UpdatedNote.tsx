import { useEffect, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { RefreshCw } from 'lucide-react';
import { useMotionMode } from '@/features/motion/motion';

/** How long the quiet "Updated just now" stays on screen. */
export const UPDATED_NOTE_MS = 4_000;

/**
 * The quiet note an open page shows after it swapped in a newer copy: "Updated just now". A small pill at the bottom corner, never a dialog, never in the way of a tap; it fades in
 * with a small rise (softer and slower in gentle mode, still in off mode) and goes by itself. `show` is controlled by the viewer (it sets it when a swap happened and clears it through
 * `onDone`). The words are the viewer's own (both languages on a patient's page, the page's language on a shared case).
 */
export function UpdatedNote({ show, onDone, children, className }: { show: boolean; onDone: () => void; children: ReactNode; className?: string }) {
  const m = useMotionMode();
  useEffect(() => {
    if (!show) return undefined;
    const t = window.setTimeout(onDone, UPDATED_NOTE_MS);
    return () => window.clearTimeout(t);
  }, [show, onDone]);
  return (
    <AnimatePresence>
      {show && (
        <motion.p
          key="updated"
          role="status"
          aria-live="polite"
          data-testid="page-updated-note"
          className={`pointer-events-none flex items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-2 text-[13.5px] font-semibold text-ink shadow-lg ${className ?? ''}`}
          initial={{ opacity: 0, y: m.y(8) }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: m.y(4) }}
          transition={{ duration: m.d(0.2), ease: [0.2, 0.8, 0.2, 1] }}
        >
          <RefreshCw className="size-4 shrink-0 text-accent-text" aria-hidden />
          <span>{children}</span>
        </motion.p>
      )}
    </AnimatePresence>
  );
}
