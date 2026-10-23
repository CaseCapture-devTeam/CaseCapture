import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'motion/react';
import { useMotionMode } from '@/features/motion/motion';
import { CloudDownload } from 'lucide-react';
import { useEditor } from '@/app/stores';
import { useKeyboardOpen } from '@/app/keyboardSafe';
import { Button } from '@/ui/primitives';
import { useDrive } from './store';

/** The bar waits this long before it shows: most of the time the case updates by itself a moment after it was opened, and a bar that flashes is noise. */
export const BAR_DELAY_MS = 2_500;

/**
 * Inside an open case: "A newer version of this case is on your other device." with an "Update now" button. Shown while a newer copy from Google Drive is
 * held for THIS case. When both devices changed the case, the words say what happens to this device's changes (they are kept as an older version) and a
 * quiet "Later" hides the bar until the next look at Drive finds the case waiting again.
 *
 * It floats over the bottom of the page area (never pushes the page, never covers the top bar or the phone's bottom bar, which sit outside that area)
 * and is out of the way of the keyboard. Mount it inside a relative box.
 */
export function NewerCopyBar({ delayMs = BAR_DELAY_MS }: { delayMs?: number }) {
  const { t } = useTranslation();
  const caseId = useEditor((s) => s.c?.id);
  // (A newer copy that holds only the app's own bookkeeping - a page brought up to date on the other device - waits quietly: nothing the dentist edited.)
  const held = useDrive((s) => (caseId ? s.restoreHeldIds.includes(caseId) && !s.restoreHeldQuiet.includes(caseId) : false));
  const conflict = useDrive((s) => (caseId ? s.restoreHeldConflict.includes(caseId) : false));
  const lookedAt = useDrive((s) => s.lastRestoreAt);
  const update = useDrive((s) => s.updateOpenCase);
  const keyboardOpen = useKeyboardOpen();
  const m = useMotionMode();
  const [busy, setBusy] = useState(false);
  // "Later": hidden for this case until a look at Drive happens after it (a look that still finds it waiting brings the bar back).
  const [later, setLater] = useState<{ id: string; at: number | null } | null>(null);
  const hidden = later !== null && later.id === caseId && lookedAt === later.at;
  const wanted = held && !hidden;

  // A short pause before the bar first shows (see BAR_DELAY_MS).
  const [ready, setReady] = useState(delayMs === 0);
  useEffect(() => {
    if (!wanted) {
      setReady(delayMs === 0);
      return;
    }
    if (delayMs === 0) {
      setReady(true);
      return;
    }
    const id = window.setTimeout(() => setReady(true), delayMs);
    return () => window.clearTimeout(id);
  }, [wanted, delayMs, caseId]);

  const show = wanted && ready && !keyboardOpen;

  const run = async () => {
    if (!caseId || busy) return;
    setBusy(true);
    try {
      await update(caseId);
    } catch {
      /* the failure notice is the lifecycle's */
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="newer-copy"
          data-newer-copy-bar
          className="pointer-events-none absolute inset-x-0 bottom-0 z-[var(--z-sticky)] flex justify-center px-3 pb-3 sm:px-4"
          initial={{ opacity: 0, y: m.y(12) }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: m.y(8), transition: { duration: m.d(0.12) } }}
          transition={{ duration: m.d(0.2), ease: [0.2, 0.8, 0.2, 1] }}
        >
          <div role="status" aria-live="polite" className="pointer-events-auto flex w-full max-w-lg flex-col gap-3 rounded-2xl border border-line-strong bg-surface p-3 ps-4 shadow-lg sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-text" aria-hidden>
                <CloudDownload className="size-4" />
              </span>
              <p className="min-w-0 text-sm font-semibold leading-snug text-ink">{t(conflict ? 'drive.restore.conflictBar' : 'drive.restore.newerBar')}</p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="primary" className="min-h-11 flex-1 sm:flex-none" loading={busy} aria-busy={busy} onClick={() => void run()}>
                {t(busy ? 'drive.restore.updating' : 'drive.restore.updateNow')}
              </Button>
              {conflict && (
                <Button variant="ghost" className="min-h-11 min-w-11" disabled={busy} onClick={() => caseId && setLater({ id: caseId, at: lookedAt })}>
                  {t('drive.restore.later')}
                </Button>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
