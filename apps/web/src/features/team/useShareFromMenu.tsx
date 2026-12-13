import { Suspense, lazy, useCallback, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { CaseRecord } from '@/domain/types';
import { useGlobalFeatures } from '@/features/appconfig/store';

// The sharing dialog is its own chunk, fetched when "Share with colleagues" is first chosen.
const InviteDialog = lazy(() => import('./InviteDialog').then((m) => ({ default: m.InviteDialog })));

/**
 * "Share with colleagues" from a case's "…" menu in a list of cases (the library, the home page's recent cases). The lists hold whole cases, so the
 * one to share is just remembered; the sharing dialog reads the saved case itself and follows it when sharing turns the case into a shared one.
 * `dialog` goes ONCE at page level (not on every card). Once opened it stays mounted, closed, so focus goes back to the "…" that opened it.
 * Draws nothing while the owner's team switch is off.
 */
export function useShareFromMenu(): { share: (c: CaseRecord) => void; dialog: ReactNode } {
  const on = useGlobalFeatures().teams;
  const [target, setTarget] = useState<CaseRecord | null>(null);
  const [open, setOpen] = useState(false);
  const share = useCallback((c: CaseRecord) => {
    setTarget(c);
    setOpen(true);
  }, []);
  return {
    share,
    dialog: on && target ? (
      <Suspense fallback={null}>
        <InviteDialog open={open} onOpenChange={setOpen} c={target} />
      </Suspense>
    ) : null,
  };
}

/** The "Team page" menu item: its name, and (when colleagues did something since the lead looked) a small count that a screen reader hears as words. */
export function TeamPageMenuLabel({ unread }: { unread: number }) {
  const { t } = useTranslation();
  return (
    <>
      {t('team.chip.page')}
      {unread > 0 && (
        <>
          <span className="sr-only">{` ${t('team.chip.news', { count: unread })}`}</span>
          <span aria-hidden className="ms-auto grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11.5px] font-semibold leading-5 text-on-accent tnum" data-testid="team-page-menu-badge">
            {unread > 99 ? '99+' : unread}
          </span>
        </>
      )}
    </>
  );
}
