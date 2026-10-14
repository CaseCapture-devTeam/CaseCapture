import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'motion/react';
import { useMotionMode } from '@/features/motion/motion';
import { ImageOff, Loader2, RefreshCw } from 'lucide-react';
import { useSession } from '@/features/auth/session';
import { isCaseEditorPath } from '@/features/support/SupportHost';
import { SHELL_PATH } from '@/app/UpdateBanner';
import { useAppUpdate } from '@/app/appUpdate';
import { Button, cx } from '@/ui/primitives';
import { usePhotoHealth } from './store';

/**
 * "This device cannot open your pictures right now": shown for as long as the device cannot read its stored pictures (see store.ts), and
 * not dismissable, because every picture is broken until it is fixed. It says plainly that nothing is lost and what to do; "Check again"
 * runs a check now, and the bar goes away by itself (with a quiet "Your pictures are back.") when the pictures can be read.
 * Sits where the "new version" bar sits, and above it when both are showing.
 */
export function PhotoHealthBanner() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const signedIn = useSession((s) => !!s.user);
  const stuck = usePhotoHealth((s) => s.state === 'stuck');
  const checking = usePhotoHealth((s) => s.checking);
  const refreshing = usePhotoHealth((s) => s.refreshing);
  const check = usePhotoHealth((s) => s.check);
  // The "new version" bar owns the bottom edge when it shows (same condition as UpdateBanner): this one stands above it.
  const updateShowing = useAppUpdate((s) => s.ready && (s.snoozedUntil === 0 || s.autoUpdating));
  const m = useMotionMode();
  const calm = m.off;

  const show = stuck && !pathname.startsWith('/p/');
  const shell = signedIn && !isCaseEditorPath(pathname) && SHELL_PATH.test(pathname);
  // The phone's tab bar (72px) and the round support bubble (56px + 16px gap) sit on a signed-in app page: stack over both. Written out in
  // full so the style scanner finds each class.
  // Inside a case, phones and tablets have the Back / Next bar at the bottom (about 64px): stand above it, never on it (this bar cannot be closed).
  const editor = signedIn && isCaseEditorPath(pathname);
  const bottom = editor
    ? updateShowing
      ? 'bottom-[calc(64px+env(safe-area-inset-bottom)+12px+9rem)] lg:bottom-[calc(1.5rem+7rem)]'
      : 'bottom-[calc(64px+env(safe-area-inset-bottom)+12px)] lg:bottom-6'
    : shell
    ? updateShowing
      ? 'bottom-[calc(72px+env(safe-area-inset-bottom)+16px+56px+8px+9rem)] md:bottom-[calc(1.5rem+7rem)]'
      : 'bottom-[calc(72px+env(safe-area-inset-bottom)+16px+56px+8px)] md:bottom-6'
    : updateShowing
      ? 'bottom-[calc(env(safe-area-inset-bottom)+16px+9rem)] md:bottom-[calc(1.5rem+7rem)]'
      : 'bottom-[calc(env(safe-area-inset-bottom)+16px)] md:bottom-6';

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="photo-health"
          data-photo-health-banner
          className={cx('pointer-events-none fixed inset-x-0 z-[var(--z-nav)] flex justify-center px-4', bottom)}
          initial={{ opacity: 0, y: m.y(16) }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: m.y(8), transition: { duration: m.d(0.12) } }}
          transition={{ duration: m.d(0.2), ease: [0.2, 0.8, 0.2, 1] }}
        >
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-auto flex w-full max-w-md flex-col gap-3 rounded-2xl border border-warn/40 bg-warn-soft p-3 ps-4 shadow-lg sm:max-w-xl"
          >
            <div className="flex min-w-0 items-start gap-3">
              <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-surface text-warn" aria-hidden>
                {refreshing ? <Loader2 className={cx('size-4', !calm && 'animate-spin')} /> : <ImageOff className="size-4" />}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold leading-snug text-ink">{t(refreshing ? 'photoHealth.banner.refreshing' : 'photoHealth.banner.title')}</p>
                {!refreshing && <p className="mt-1 text-[13px] leading-snug text-ink-2">{t('photoHealth.banner.body')}</p>}
              </div>
            </div>
            {!refreshing && (
              <div className="flex">
                <Button
                  variant="secondary"
                  className="min-h-11 w-full sm:w-auto"
                  loading={checking}
                  aria-busy={checking}
                  icon={<RefreshCw className="size-4" aria-hidden />}
                  onClick={() => void check('manual')}
                >
                  {t(checking ? 'photoHealth.banner.checking' : 'photoHealth.banner.check')}
                </Button>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
