import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { RefreshCw, X } from 'lucide-react';
import { useSession } from '@/features/auth/session';
import { isCaseEditorPath } from '@/features/support/SupportHost';
import { Button, IconButton, cx } from '@/ui/primitives';
import { refreshApp, setHomeActive, useAppUpdate } from './appUpdate';

/** The signed-in pages that have the phone tab bar and the support bubble (the app shell, outside the case editor). */
const SHELL_PATH = /^\/(?:cases(?:\/templates)?|settings(?:\/.*)?|subscription|how-it-works)?\/?$/;

/**
 * "A new version is ready · Refresh". Mounted once at the app root, so it shows on signed-in pages AND public pages (login, legal…).
 * It never reloads anything by itself except on the Home page, where (when it is safe) the app takes the new version by itself after
 * a one-second "Updating to the latest version…" notice (see appUpdate); everywhere else only the Refresh button does. Sits above the phone tab bar and the support bubble.
 */
export function UpdateBanner() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const signedIn = useSession((s) => !!s.user);
  const ready = useAppUpdate((s) => s.ready);
  const dismissed = useAppUpdate((s) => s.dismissed);
  const applying = useAppUpdate((s) => s.applying);
  const problem = useAppUpdate((s) => s.problem);
  const dismiss = useAppUpdate((s) => s.dismiss);
  const autoUpdating = useAppUpdate((s) => s.autoUpdating);
  const calm = useReducedMotion();

  // Home is the one page where the new version is taken by itself (when it is safe); tell the updater where the dentist is.
  const onHome = pathname === '/';
  useEffect(() => {
    setHomeActive(onHome);
    return () => setHomeActive(false);
  }, [onHome]);

  const show = ready && (!dismissed || autoUpdating);
  const inEditor = isCaseEditorPath(pathname);
  // On a signed-in app page a phone has the tab bar (72px) and the round support bubble (56px + 16px gap) above it: stack over both.
  const phoneBottom = signedIn && !inEditor && SHELL_PATH.test(pathname)
    ? 'bottom-[calc(72px+env(safe-area-inset-bottom)+16px+56px+8px)]'
    : 'bottom-[calc(env(safe-area-inset-bottom)+16px)]';

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="update"
          data-update-banner
          className={cx('pointer-events-none fixed inset-x-0 z-[var(--z-nav)] flex justify-center px-4 md:bottom-6', phoneBottom)}
          initial={{ opacity: 0, y: calm ? 0 : 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: calm ? 0 : 8, transition: { duration: calm ? 0 : 0.12 } }}
          transition={{ duration: calm ? 0 : 0.2, ease: [0.2, 0.8, 0.2, 1] }}
        >
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-auto relative flex w-full max-w-md flex-col gap-3 rounded-2xl border border-line-strong bg-surface p-3 ps-4 shadow-lg sm:flex-row sm:items-center"
          >
            <div className="flex min-w-0 flex-1 items-start gap-3 pe-11 sm:pe-0">
              <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-text" aria-hidden>
                <RefreshCw className={cx('size-4', autoUpdating && !calm && 'animate-spin')} />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold leading-snug text-ink">{t(autoUpdating ? 'appUpdate.auto' : 'appUpdate.ready')}</p>
                {problem && !autoUpdating && (
                  <p role="alert" className="mt-0.5 text-[13px] leading-snug text-danger">
                    {t(problem === 'offline' ? 'appUpdate.offline' : 'appUpdate.failed')}
                  </p>
                )}
                {inEditor && !problem && <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{t('appUpdate.saved')}</p>}
              </div>
            </div>
            {!autoUpdating && (
              <>
                <Button
                  variant="primary"
                  className="w-full min-h-11 sm:w-auto"
                  loading={applying}
                  aria-busy={applying}
                  onClick={() => void refreshApp()}
                >
                  {t(applying ? 'appUpdate.updating' : 'appUpdate.refresh')}
                </Button>
                <IconButton label={t('appUpdate.dismiss')} onClick={dismiss} className="absolute end-1 top-1 !size-11 sm:static sm:-me-1">
                  <X className="size-[18px]" />
                </IconButton>
              </>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
