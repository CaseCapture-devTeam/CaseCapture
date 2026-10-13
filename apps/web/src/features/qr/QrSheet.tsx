import { useEffect, useState, type RefObject } from 'react';
import * as RDialog from '@radix-ui/react-dialog';
import { MotionConfig, motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { Button, cx } from '@/ui/primitives';
import { QUIET_MODULES, qrMatrix, qrPathData, type QrMatrix } from './qr';

type Drawn = { state: 'loading' } | { state: 'ready'; matrix: QrMatrix } | { state: 'error' };

/** Makes the pattern of the code for this text on this device (nothing is sent anywhere). `retry` tries again after a failure (the library could not be loaded). */
export function useQrMatrix(text: string, enabled = true): { drawn: Drawn; retry: () => void } {
  const [drawn, setDrawn] = useState<Drawn>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setDrawn({ state: 'loading' });
    qrMatrix(text).then(
      (matrix) => live && setDrawn({ state: 'ready', matrix }),
      () => live && setDrawn({ state: 'error' }),
    );
    return () => {
      live = false;
    };
  }, [text, enabled, attempt]);
  return { drawn, retry: () => setAttempt((n) => n + 1) };
}

/** The code as an SVG: dark squares on white with the quiet zone, as large as its box allows (the box decides the size). */
export function QrImage({ matrix, label, className }: { matrix: QrMatrix; label: string; className?: string }) {
  const side = matrix.size + 2 * QUIET_MODULES;
  return (
    <svg viewBox={`0 0 ${side} ${side}`} shapeRendering="crispEdges" role="img" aria-label={label} className={cx('block aspect-square h-auto w-full', className)} data-qr-image>
      <rect width={side} height={side} fill="var(--paper)" />
      <path d={qrPathData(matrix)} fill="var(--on-paper)" />
    </svg>
  );
}

/**
 * A clean full-screen sheet that shows one link as a large QR code, for a dentist presenting to a room: the code on a white card with one line saying what scanning does and the plain
 * truth about how long the link lives. Nothing else (no case title, no patient). The code holds the whole `text`; it is drawn on this device. Closes with the button, Escape or a
 * tap beside the card, and focus goes back to where it came from.
 */
export function QrSheet({
  open,
  onOpenChange,
  text,
  scanLine,
  truthLine,
  label,
  returnFocusTo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the code opens (the whole link, with its key after the `#`). */
  text: string;
  /** "Scan to open the case". */
  scanLine: string;
  /** The line saying how long the link works. */
  truthLine: string;
  /** The code's accessible name. */
  label: string;
  /** The button that opened the sheet: focus goes back to it when the sheet closes (a tap does not focus a button on every phone, so the sheet cannot rely on remembering it). */
  returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const { drawn, retry } = useQrMatrix(text, open);
  return (
    <MotionConfig reducedMotion="user">
      <RDialog.Root open={open} onOpenChange={onOpenChange}>
        <RDialog.Portal>
          <RDialog.Overlay className="fixed inset-0 z-[var(--z-modal)] bg-bg" />
          <RDialog.Content
            data-qr-sheet
            aria-describedby={undefined}
            className="fixed inset-0 z-[var(--z-modal)] flex flex-col items-center overflow-y-auto px-4 pb-6 pt-4 outline-none safe-bottom"
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              returnFocusTo?.current?.focus({ preventScroll: true });
            }}
            onOpenAutoFocus={(e) => {
              // the first thing a screen reader should hear is the code's own words, not the close button
              e.preventDefault();
              (e.currentTarget as HTMLElement).focus({ preventScroll: true });
            }}
          >
            <RDialog.Title className="sr-only">{scanLine}</RDialog.Title>
            <div className="flex w-full max-w-xl justify-end">
              <RDialog.Close asChild>
                <button
                  type="button"
                  aria-label={t('common.close')}
                  title={t('common.close')}
                  className="grid size-11 place-items-center rounded-full text-ink-2 outline-none transition-[background-color,color] duration-150 hover:bg-surface-2 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none"
                >
                  <X className="size-6" aria-hidden />
                </button>
              </RDialog.Close>
            </div>
            <div className="flex w-full flex-1 items-center justify-center py-2">
              <motion.div
                initial={{ opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
                className="flex w-full max-w-[min(100%,34rem)] flex-col items-center gap-4 rounded-3xl bg-paper p-5 shadow-lg sm:p-7"
                data-qr-card
              >
                {/* a square the size of the code from the first moment, so nothing moves when the code appears */}
                <div className="grid aspect-square w-[min(100%,calc(100dvh-17rem),28rem)] place-items-center" data-qr-box>
                  {drawn.state === 'ready' && <QrImage matrix={drawn.matrix} label={label} />}
                  {drawn.state === 'loading' && (
                    <p role="status" className="m-0 flex items-center gap-2 text-[14px] text-on-paper-2">
                      <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
                      {t('common.loading')}
                    </p>
                  )}
                  {drawn.state === 'error' && (
                    <div role="alert" className="flex flex-col items-center gap-3 text-center">
                      <TriangleAlert className="size-7 text-danger" aria-hidden />
                      <p className="m-0 text-[14px] leading-snug text-on-paper">{t('share.qr.failed')}</p>
                      <Button variant="secondary" onClick={retry}>
                        {t('share.error.retry')}
                      </Button>
                    </div>
                  )}
                </div>
                <p className="m-0 text-center text-[22px] font-bold leading-tight text-on-paper" data-qr-scan>
                  {scanLine}
                </p>
                <p className="m-0 text-center text-[14px] leading-snug text-on-paper-2" data-qr-truth>
                  {truthLine}
                </p>
              </motion.div>
            </div>
          </RDialog.Content>
        </RDialog.Portal>
      </RDialog.Root>
    </MotionConfig>
  );
}
