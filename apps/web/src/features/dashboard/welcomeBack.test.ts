import { describe, expect, it } from 'vitest';
import { EMPTY_OFFER } from '@/features/drive/offer';
import { MAX_PLACEHOLDERS, UNKNOWN_TOTAL_PLACEHOLDERS, placeholderCount, restoreIsActive, welcomeBackCollapsed, welcomeBackState, welcomeBackWaiting, type WelcomeBackInput } from './welcomeBack';

/** A device with no cases, online, signed in to an account that has nothing anywhere else and does not use Drive: a truly new dentist. */
const NEW_DENTIST: WelcomeBackInput = {
  localCount: 0,
  casesElsewhere: 0,
  accountUsesDrive: false,
  driveAvailable: true,
  driveReady: true,
  driveStatus: 'disconnected',
  restore: null,
  restoreOffer: null,
  restoreWanted: false,
  restoreFromEmpty: false,
  online: true,
};
const make = (o: Partial<WelcomeBackInput> = {}): WelcomeBackInput => ({ ...NEW_DENTIST, ...o });

describe('welcomeBackState', () => {
  describe('none', () => {
    it('a truly new dentist keeps the first-case card', () => {
      expect(welcomeBackState(make())).toBe('none');
      expect(welcomeBackState(make({ casesElsewhere: null }))).toBe('none');
    });
    it('while the local list is loading', () => {
      expect(welcomeBackState(make({ localCount: null, accountUsesDrive: true }))).toBe('none');
      expect(welcomeBackState(make({ localCount: null, restoreWanted: true }))).toBe('none');
    });
    it('a device that already has cases and no restore shows the normal Home', () => {
      expect(welcomeBackState(make({ localCount: 5, accountUsesDrive: true, casesElsewhere: 40 }))).toBe('none');
      expect(welcomeBackState(make({ localCount: 5, driveStatus: 'idle' }))).toBe('none');
    });
    it('Drive connected here, nothing running, no cases: nothing special (the Drive pill carries any problem)', () => {
      for (const driveStatus of ['idle', 'backing_up', 'paused_offline', 'error_auth', 'error_full', 'error'] as const) {
        expect(welcomeBackState(make({ driveStatus, accountUsesDrive: true, casesElsewhere: 7 })), driveStatus).toBe('none');
      }
    });
    it('a quiet pick-up of newer cases on a device full of cases is not "bringing" (it did not begin on an empty device)', () => {
      expect(welcomeBackState(make({ localCount: 30, driveStatus: 'restoring', restore: { done: 1, total: 2 } }))).toBe('none');
    });
    it('the restore is not talked about when Drive is not available for this dentist', () => {
      expect(welcomeBackState(make({ driveAvailable: false, driveStatus: 'restoring', restore: { done: 0, total: 4 } }))).toBe('none');
    });
  });

  describe('connect', () => {
    const connect = make({ accountUsesDrive: true, casesElsewhere: 12 });
    it('no cases here, the account uses Drive, Drive is available and not connected here', () => {
      expect(welcomeBackState(connect)).toBe('connect');
    });
    it('does not need the count (known offline from the stored user, or not answered yet)', () => {
      expect(welcomeBackState({ ...connect, casesElsewhere: null })).toBe('connect');
      expect(welcomeBackState({ ...connect, casesElsewhere: null, online: false })).toBe('connect');
      expect(welcomeBackState({ ...connect, casesElsewhere: 0 })).toBe('connect');
    });
    it('not before the saved connection has been looked up, nor when Drive is not available', () => {
      expect(welcomeBackState({ ...connect, driveReady: false })).toBe('none');
      // Unavailable Drive with cases elsewhere: the "elsewhere" card explains instead.
      expect(welcomeBackState({ ...connect, driveAvailable: false })).toBe('elsewhere');
      expect(welcomeBackState({ ...connect, driveAvailable: false, casesElsewhere: null })).toBe('none');
    });
  });

  describe('bringing', () => {
    it('Drive is restoring and the device has no cases: with the count, and before the count is known', () => {
      expect(welcomeBackState(make({ driveStatus: 'restoring', restore: { done: 3, total: 40 } }))).toBe('bringing');
      expect(welcomeBackState(make({ driveStatus: 'restoring', restore: null }))).toBe('bringing');
      expect(welcomeBackState(make({ driveStatus: 'idle', restore: { done: 0, total: 9 } }))).toBe('bringing');
    });
    it('the short moment right after returning from Google, before the engine reports anything', () => {
      expect(welcomeBackState(make({ driveStatus: 'disconnected', restoreWanted: true, accountUsesDrive: true }))).toBe('bringing');
      expect(welcomeBackState(make({ driveStatus: 'idle', restoreWanted: true }))).toBe('bringing');
    });
    it('stays while some cases have already arrived, until the restore ends', () => {
      const mid = make({ localCount: 6, driveStatus: 'restoring', restore: { done: 6, total: 40 }, restoreFromEmpty: true });
      expect(welcomeBackState(mid)).toBe('bringing');
      expect(welcomeBackState({ ...mid, restoreWanted: true, restoreFromEmpty: false })).toBe('bringing');
      // The restore ended: the normal Home.
      expect(welcomeBackState({ ...mid, driveStatus: 'idle', restore: null, restoreFromEmpty: false })).toBe('none');
    });
    it('"We found N cases" waiting on an empty device counts; on a device with cases it does not', () => {
      expect(welcomeBackState(make({ driveStatus: 'idle', restoreOffer: 25 }))).toBe('bringing');
      expect(welcomeBackState(make({ localCount: 3, driveStatus: 'idle', restoreOffer: 25 }))).toBe('none');
    });
    it('wins over "connect" and "elsewhere"', () => {
      expect(welcomeBackState(make({ accountUsesDrive: true, restoreWanted: true, casesElsewhere: 5 }))).toBe('bringing');
    });
  });

  describe('elsewhere', () => {
    it('no cases here, the server counted cases on another device, and the account does not use Drive', () => {
      expect(welcomeBackState(make({ casesElsewhere: 3 }))).toBe('elsewhere');
      expect(welcomeBackState(make({ casesElsewhere: 3, driveStatus: 'off', driveAvailable: false }))).toBe('elsewhere');
    });
    it('also when the account uses Drive but Drive is not available for this dentist', () => {
      expect(welcomeBackState(make({ casesElsewhere: 3, accountUsesDrive: true, driveAvailable: false }))).toBe('elsewhere');
    });
    it('not for a count of zero, a count that has not arrived (offline), or a device with cases', () => {
      expect(welcomeBackState(make({ casesElsewhere: 0 }))).toBe('none');
      expect(welcomeBackState(make({ casesElsewhere: null, online: false }))).toBe('none');
      expect(welcomeBackState(make({ casesElsewhere: 3, localCount: 1 }))).toBe('none');
    });
  });
});

describe('welcomeBackWaiting (the quiet skeleton instead of the first-case card)', () => {
  const wait = (o: Partial<WelcomeBackInput> & { graceOver?: boolean } = {}) => welcomeBackWaiting({ ...NEW_DENTIST, graceOver: false, ...o });

  it('while the local list is loading', () => {
    expect(wait({ localCount: null })).toBe(true);
    expect(wait({ localCount: null, casesElsewhere: 4, graceOver: true })).toBe(true);
  });
  it('online, empty device, no server answer yet, and only a moment passed: waits', () => {
    expect(wait({ casesElsewhere: null })).toBe(true);
  });
  it('after the grace period, or once the server answered, or offline: decides (a new dentist then sees the first-case card)', () => {
    expect(wait({ casesElsewhere: null, graceOver: true })).toBe(false);
    expect(wait({ casesElsewhere: 0 })).toBe(false);
    expect(wait({ casesElsewhere: null, online: false })).toBe(false);
  });
  it('never waits when a card already has something to say, or the device has cases', () => {
    expect(wait({ casesElsewhere: null, accountUsesDrive: true })).toBe(false); // connect, known without the count
    expect(wait({ casesElsewhere: null, restoreWanted: true })).toBe(false); // bringing
    expect(wait({ casesElsewhere: null, localCount: 2 })).toBe(false);
  });
  it('an account that uses Drive waits for the saved connection to be looked up, but only if Drive is available', () => {
    expect(wait({ casesElsewhere: 0, accountUsesDrive: true, driveReady: false })).toBe(true);
    expect(wait({ casesElsewhere: 0, accountUsesDrive: true, driveReady: false, driveAvailable: false })).toBe(false);
    expect(wait({ casesElsewhere: 0, accountUsesDrive: false, driveReady: false })).toBe(false);
  });
});

describe('restoreIsActive', () => {
  const base = { driveAvailable: true, driveStatus: 'idle' as const, restore: null, restoreWanted: false, restoreOffer: null, localCount: 0 };
  it('is true for each of the signals and false for none', () => {
    expect(restoreIsActive(base)).toBe(false);
    expect(restoreIsActive({ ...base, driveStatus: 'restoring' })).toBe(true);
    expect(restoreIsActive({ ...base, restore: { done: 0, total: 1 } })).toBe(true);
    expect(restoreIsActive({ ...base, restoreWanted: true })).toBe(true);
    expect(restoreIsActive({ ...base, restoreOffer: 5 })).toBe(true);
    expect(restoreIsActive({ ...base, restoreOffer: 5, localCount: 2 })).toBe(false);
    expect(restoreIsActive({ ...base, driveAvailable: false, restoreWanted: true })).toBe(false);
  });
});

describe('welcomeBackCollapsed ("Not now" leaves one quiet line)', () => {
  it('only after a "Not now" recorded since the card was first shown', () => {
    expect(welcomeBackCollapsed(undefined)).toBe(false);
    expect(welcomeBackCollapsed(null)).toBe(false);
    expect(welcomeBackCollapsed(EMPTY_OFFER)).toBe(false);
    // Shown (mirrorAt), never dismissed.
    expect(welcomeBackCollapsed({ mirrorAt: 100, lastDismissedAt: null })).toBe(false);
    // A disconnect by hand marks the device as asked without any "Not now".
    expect(welcomeBackCollapsed({ mirrorAt: 100, lastDismissedAt: null })).toBe(false);
    expect(welcomeBackCollapsed({ mirrorAt: 100, lastDismissedAt: 100 })).toBe(true);
    expect(welcomeBackCollapsed({ mirrorAt: 100, lastDismissedAt: 5000 })).toBe(true);
    // An older "Not now" (before the card was ever shown) does not collapse it.
    expect(welcomeBackCollapsed({ mirrorAt: 5000, lastDismissedAt: 100 })).toBe(false);
    expect(welcomeBackCollapsed({ mirrorAt: null, lastDismissedAt: 100 })).toBe(false);
  });
});

describe('placeholderCount (grey cards under the bringing card)', () => {
  it('is what is still to come, at most 8, and shrinks as cases arrive', () => {
    expect(placeholderCount({ done: 0, total: 40 })).toBe(MAX_PLACEHOLDERS);
    expect(placeholderCount({ done: 35, total: 40 })).toBe(5);
    expect(placeholderCount({ done: 39, total: 40 })).toBe(1);
    expect(placeholderCount({ done: 40, total: 40 })).toBe(0);
    expect(placeholderCount({ done: 3, total: 4 })).toBe(1);
  });
  it('shows a few while the total is not known yet', () => {
    expect(placeholderCount(null)).toBe(UNKNOWN_TOTAL_PLACEHOLDERS);
  });
});
