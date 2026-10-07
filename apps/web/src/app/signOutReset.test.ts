import { afterEach, describe, expect, it, vi } from 'vitest';

// The real "virtual:pwa-register" only exists in a built app (the pulse reaches the update checker through the user state).
vi.mock('virtual:pwa-register', () => ({ registerSW: () => () => undefined }));

import { useSession } from '@/features/auth/session';
import { useNavMenu } from './navMenu';
import { useNewCase } from '@/features/cases/newCase';
import { useAddCases, useCheckout } from '@/features/billing/checkoutStore';
import { useInviteDialog } from '@/features/referral/inviteDialogStore';
import { useQuotaDialog } from '@/features/sync/quotaDialogState';
import { useSupport } from '@/features/support/store';
import { useLightbox } from '@/ui/Lightbox';
import { confirmDialog } from '@/ui/overlays';
import { markLanded, resetLanding, shouldLandInConsole } from '@/features/auth/landing';
import { resetOverlayStores, startSignOutReset } from './signOutReset';
import { resetUserState } from './userState';

function openEverything() {
  useNavMenu.getState().show('end');
  useNewCase.getState().show();
  useCheckout.getState().open({ kind: 'topup', topupAmount: 0 });
  useAddCases.getState().show();
  useInviteDialog.getState().set(true);
  useQuotaDialog.getState().show('limit_reached');
  useLightbox.getState().open([{ src: 'a.png' }], 0);
  useSupport.setState({ open: true });
}
function expectEverythingClosed() {
  expect(useNavMenu.getState().open).toBe(false);
  expect(useNewCase.getState().open).toBe(false);
  expect(useCheckout.getState().target).toBeNull();
  expect(useAddCases.getState().open).toBe(false);
  expect(useInviteDialog.getState().open).toBe(false);
  expect(useQuotaDialog.getState().reason).toBeNull();
  expect(useLightbox.getState().index).toBe(-1);
  expect(useSupport.getState().open).toBe(false);
}

let stop: (() => void) | null = null;
afterEach(() => {
  stop?.();
  stop = null;
  resetOverlayStores();
  useSession.setState({ status: 'signedOut', user: null });
  resetLanding();
});

describe('sign-out reset of pop-up stores', () => {
  it('resetOverlayStores closes the menu, new case, checkout, add cases, invite, quota, lightbox and support panel', () => {
    openEverything();
    resetOverlayStores();
    expectEverythingClosed();
  });

  it('answers every waiting confirm question with "no" instead of leaving it hanging', async () => {
    const a = confirmDialog({ title: 'A' });
    const b = confirmDialog({ title: 'B' });
    resetOverlayStores();
    await expect(Promise.all([a, b])).resolves.toEqual([false, false]);
  });

  it('closes everything the moment the session leaves "signed in" (log out)', () => {
    useSession.setState({ status: 'signedIn', user: { id: 'u1' } as never });
    stop = startSignOutReset();
    openEverything();
    useSession.setState({ status: 'signedOut', user: null });
    expectEverythingClosed();
  });

  it('closes everything when the session locks or expires, and when another account takes over', () => {
    useSession.setState({ status: 'signedIn', user: { id: 'u1' } as never });
    stop = startSignOutReset();
    openEverything();
    useSession.setState({ status: 'locked' });
    expectEverythingClosed();

    useSession.setState({ status: 'signedIn', user: { id: 'u1' } as never });
    openEverything();
    useSession.setState({ user: { id: 'u2' } as never });
    expectEverythingClosed();
  });

  it('starts the staff "first landing" over on sign-out or another account, but not when the session only locks', () => {
    useSession.setState({ status: 'signedIn', user: { id: 'u1', role: 'owner' } as never });
    stop = startSignOutReset();
    markLanded();
    useSession.setState({ status: 'locked' });
    expect(shouldLandInConsole('owner', '/')).toBe(false);
    useSession.setState({ status: 'signedIn' });
    useSession.setState({ status: 'signedOut', user: null });
    expect(shouldLandInConsole('owner', '/')).toBe(true);

    markLanded();
    useSession.setState({ status: 'signedIn', user: { id: 'u1', role: 'owner' } as never });
    useSession.setState({ user: { id: 'u2', role: 'owner' } as never });
    expect(shouldLandInConsole('owner', '/')).toBe(true);
  });

  it('does not close anything while the session just refreshes (same account, still signed in)', () => {
    useSession.setState({ status: 'signedIn', user: { id: 'u1' } as never });
    stop = startSignOutReset();
    useNavMenu.getState().show('end');
    useSession.setState({ licence: null, online: true });
    expect(useNavMenu.getState().open).toBe(true);
  });

  it('leaving the signed-in screen (resetUserState) closes them too', () => {
    openEverything();
    resetUserState();
    expectEverythingClosed();
  });
});
