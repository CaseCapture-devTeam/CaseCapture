import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'motion/react';
import { useMotionMode } from '@/features/motion/motion';
import { MessageCircle } from 'lucide-react';
import { useSession } from '@/features/auth/session';
import { isCaseEditorPath } from '@/features/cases/paths';
import { unreadBadge } from './logic';
import { SupportPanel } from './SupportPanel';
import { openSupport, resetSupport, startSupportBackground, useSupport } from './store';

// The rule lives next to the Cases page (`/cases/templates` is a tab there, not a case); re-exported so every importer stays as it was.
export { isCaseEditorPath };

/**
 * Everything the support chat needs on a signed-in page: the floating bubble (with its unread count), the panel, and the
 * once-a-minute unread check. The bubble is hidden on the case editor at every size (the editor top bar has its own Help button).
 */
export function SupportHost() {
  const location = useLocation();
  const navigate = useNavigate();
  // Not inside a case (its own bar is at the bottom) and not on the "How it works" story: there the round button sat over "Skip" on a phone.
  const hideBubble = isCaseEditorPath(location.pathname) || location.pathname.startsWith('/how-it-works');
  const { t } = useTranslation();
  const userId = useSession((s) => s.user?.id ?? null);
  const enabled = useSupport((s) => s.enabled);
  const open = useSupport((s) => s.open);
  const unread = useSupport((s) => s.unread);
  const m = useMotionMode();

  useEffect(() => {
    if (!userId) return;
    const stop = startSupportBackground(userId);
    return () => {
      stop();
      resetSupport();
    };
  }, [userId]);

  // The address `/?support=1` (where a tap on the notification of a support reply leads, see `pushLink`) opens the chat, then the address is tidied to plain `/` so a
  // reload or "Back" does not open it again. Nothing opens while the chat is switched off.
  const asked = new URLSearchParams(location.search).get('support') === '1';
  useEffect(() => {
    if (!userId || !asked) return;
    if (enabled) openSupport();
    const rest = new URLSearchParams(location.search);
    rest.delete('support');
    const search = rest.toString();
    void navigate({ pathname: location.pathname, search: search ? `?${search}` : '', hash: location.hash }, { replace: true });
  }, [userId, asked, enabled, location.pathname, location.search, location.hash, navigate]);

  if (!userId) return null;
  return (
    <>
      <AnimatePresence>
        {enabled && !hideBubble && !open && (
          <motion.button
            key="bubble"
            type="button"
            data-support-bubble
            onClick={openSupport}
            aria-label={unread > 0 ? t('support.openUnread', { count: unread }) : t('support.open')}
            title={t('support.open')}
            className="fixed bottom-[calc(72px+env(safe-area-inset-bottom)+16px)] end-4 z-[var(--z-nav)] grid size-[56px] place-items-center rounded-full bg-accent text-on-accent shadow-lg transition-colors duration-150 hover:bg-accent-hover md:bottom-6 md:end-6"
            initial={{ opacity: 0, scale: m.s(0.85) }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: m.s(0.85), transition: { duration: m.d(0.12) } }}
            transition={{ duration: m.d(0.18), ease: [0.2, 0.8, 0.2, 1] }}
          >
            <MessageCircle className="size-6" aria-hidden />
            {unread > 0 && (
              <span className="absolute -end-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-xs font-bold leading-none text-white ring-2 ring-bg tnum" aria-hidden>
                {unreadBadge(unread)}
              </span>
            )}
          </motion.button>
        )}
      </AnimatePresence>
      <SupportPanel />
    </>
  );
}
