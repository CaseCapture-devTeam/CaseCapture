import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isSafeHttpsUrl, type AnnouncementDto } from '@casecapture/shared';
import { useSession } from '@/features/auth/session';
import { hasPaidPlan, openPlansOrRenew, openTopupCheckout } from '@/features/billing/checkoutStore';
import { InviteDialog } from '@/features/referral/InviteDialog';
import { useInviteData } from '@/features/referral/useInviteData';
import { isCaseEditorPath } from '@/features/support/SupportHost';
import { Dialog } from '@/ui/overlays';
import { pickBanner, pickPopup, pickText, type Cta } from './logic';
import { useAnnouncements } from './store';
import { AnnouncementBanner, PopupBody, PopupButtons } from './views';

/** A message must be on screen this long (page visible) before it counts as "seen". */
export const SEEN_AFTER_MS = 1000;
/** A pop-up waits this long after it becomes allowed, so it never jumps in front of what the dentist just opened. */
export const POPUP_DELAY_MS = 900;

/** True while some other dialog (a menu drawer, checkout, a confirmation...) is open on the page. */
function useAnotherDialogOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const check = () => setOpen(!!document.querySelector('[role="dialog"], [role="alertdialog"]'));
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return open;
}

/** Reports "seen" after the message has been visible for `SEEN_AFTER_MS` (the timer pauses while the tab is hidden). */
function useSeen(id: string | null) {
  useEffect(() => {
    if (!id) return;
    let timer: number | null = null;
    const stop = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    };
    const start = () => {
      stop();
      if (document.visibilityState === 'hidden') return;
      timer = window.setTimeout(() => {
        timer = null;
        useAnnouncements.getState().report(id, 'seen');
      }, SEEN_AFTER_MS);
    };
    start();
    document.addEventListener('visibilitychange', start);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', start);
    };
  }, [id]);
}

/**
 * The owner's messages inside the app. Mounted once in the app shell.
 *  - A BANNER sits above the page (newest first, one at a time) with a close button when the owner allows it. Never inside the
 *    case editor, where the dentist needs every pixel.
 *  - A POP-UP is shown once ever, never more than one per app session, never while the dentist is in the case editor (it waits until
 *    they leave) and never on top of another dialog (it waits until that one is closed).
 * Seen (visible for a second), clicked and dismissed are reported to the server through the store's queue.
 */
export function AnnouncementsHost() {
  const loc = useLocation();
  const inEditor = isCaseEditorPath(loc.pathname);
  const userId = useSession((s) => s.user?.id ?? null);
  const items = useAnnouncements((s) => s.items);
  const dismissedIds = useAnnouncements((s) => s.dismissed);
  const shownIds = useAnnouncements((s) => s.popupShown);
  const popupThisSession = useAnnouncements((s) => s.popupThisSession);
  const ready = useAnnouncements((s) => s.ready);
  const { i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const navigate = useNavigate();
  const { data: inviteData, visible: canInvite, refresh: refreshInvite } = useInviteData();
  const [inviteOpen, setInviteOpen] = useState(false);

  // This dentist's saved messages; back online = send what is waiting.
  useEffect(() => {
    if (!userId) return;
    void useAnnouncements.getState().load(userId);
    const onOnline = () => void useAnnouncements.getState().flush();
    window.addEventListener('online', onOnline);
    const timer = window.setInterval(() => void useAnnouncements.getState().flush(), 60_000);
    return () => {
      window.removeEventListener('online', onOnline);
      window.clearInterval(timer);
    };
  }, [userId]);

  const dismissed = useMemo(() => new Set(dismissedIds), [dismissedIds]);
  const shown = useMemo(() => new Set(shownIds), [shownIds]);
  const banner = ready && !inEditor ? pickBanner(items, dismissed) : null;
  useSeen(banner?.id ?? null);

  const runCta = (a: AnnouncementDto, cta: Cta) => {
    useAnnouncements.getState().report(a.id, 'clicked');
    switch (cta.kind) {
      case 'recharge':
        openTopupCheckout();
        break;
      case 'plans':
        // A dentist on a plan gets the renew pop-up right here; a free-trial dentist gets it when only one plan is on offer, else the Plans page.
        void openPlansOrRenew(hasPaidPlan(useSession.getState().licence), () => navigate('/subscription'));
        break;
      case 'invite':
        void refreshInvite();
        setInviteOpen(true);
        break;
      case 'link':
        // Only plain https addresses are ever opened (the same rule the owner's form and the server apply).
        if (cta.url && isSafeHttpsUrl(cta.url)) window.open(cta.url, '_blank', 'noopener,noreferrer');
        break;
    }
  };

  return (
    <>
      {banner && (
        <AnnouncementBanner
          key={banner.id}
          a={banner}
          lang={lang}
          canInvite={canInvite}
          onCta={(cta) => runCta(banner, cta)}
          onDismiss={() => useAnnouncements.getState().dismiss(banner.id)}
        />
      )}
      {ready && <PopupSlot allowed={!inEditor && !popupThisSession} items={items} shown={shown} dismissed={dismissed} lang={lang} canInvite={canInvite} onCta={runCta} />}
      {inviteData && <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} data={inviteData} />}
    </>
  );
}

function PopupSlot({
  allowed,
  items,
  shown,
  dismissed,
  lang,
  canInvite,
  onCta,
}: {
  allowed: boolean;
  items: readonly AnnouncementDto[];
  shown: ReadonlySet<string>;
  dismissed: ReadonlySet<string>;
  lang: string;
  canInvite: boolean;
  onCta: (a: AnnouncementDto, cta: Cta) => void;
}) {
  const otherDialog = useAnotherDialogOpen();
  // The pop-up on screen (kept even after it is marked as shown, until the dentist closes it).
  const [openMessage, setOpenMessage] = useState<AnnouncementDto | null>(null);
  const candidate = pickPopup(items, shown, dismissed);
  const eligible = allowed && !otherDialog && !openMessage && candidate !== null;
  const candidateId = candidate?.id ?? null;

  useEffect(() => {
    if (!eligible || !candidate) return;
    const timer = window.setTimeout(() => {
      useAnnouncements.getState().markPopupShown(candidate.id);
      setOpenMessage(candidate);
    }, POPUP_DELAY_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eligible, candidateId]);

  useSeen(openMessage?.id ?? null);

  const close = (a: AnnouncementDto) => {
    // Closing a message the owner marked "can be dismissed" is final; otherwise it is only hidden (a pop-up is never shown twice anyway).
    if (a.dismissible) useAnnouncements.getState().dismiss(a.id);
    setOpenMessage(null);
  };

  if (!openMessage) return null;
  const a = openMessage;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && close(a)}
      size="sm"
      title={pickText(a.title, lang)}
      footer={
        <PopupButtons
          a={a}
          lang={lang}
          canInvite={canInvite}
          onClose={() => close(a)}
          onCta={(cta) => {
            onCta(a, cta);
            close(a);
          }}
        />
      }
    >
      <PopupBody a={a} lang={lang} />
    </Dialog>
  );
}
