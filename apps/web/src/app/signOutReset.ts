import { useNavMenu } from './navMenu';
import { useNewCase } from '@/features/cases/newCase';
import { useAddCases, useCheckout } from '@/features/billing/checkoutStore';
import { useInviteDialog } from '@/features/referral/inviteDialogStore';
import { useQuotaDialog } from '@/features/sync/quotaDialogState';
import { resetSupport } from '@/features/support/store';
import { useLightbox } from '@/ui/Lightbox';
import { dismissAllConfirms } from '@/ui/overlays';
import { useSession } from '@/features/auth/session';
import { resetLanding } from '@/features/auth/landing';

/**
 * Closes every menu, panel and pop-up that is opened from a module-level store. Those stores outlive the signed-in screen, so
 * without this a pop-up that was open when the dentist logged out (the side menu, the new-case dialog, the checkout, the
 * support chat, ...) would still say "open" and appear again, or be stuck, the next time someone signs in.
 * Toasts are left alone: "Logged out" must still show on the sign-in screen.
 */
export function resetOverlayStores(): void {
  useNavMenu.getState().hide();
  useNewCase.getState().hide();
  useCheckout.getState().close();
  useAddCases.getState().hide();
  useInviteDialog.getState().set(false);
  useQuotaDialog.getState().hide();
  useLightbox.getState().close();
  dismissAllConfirms();
  resetSupport();
}

/** Resets the pop-ups the moment the session leaves "signed in" (log out, expired, locked) or changes to another account. */
export function startSignOutReset(): () => void {
  return useSession.subscribe((s, prev) => {
    const leftSignedIn = prev.status === 'signedIn' && s.status !== 'signedIn';
    const otherAccount = !!prev.user && prev.user.id !== s.user?.id;
    if (leftSignedIn || otherAccount) resetOverlayStores();
    // Only a real sign-out (or another account) starts the "first landing" over; a brief lock while offline must not send staff to the console again.
    if (s.status === 'signedOut' || otherAccount) resetLanding();
  });
}
