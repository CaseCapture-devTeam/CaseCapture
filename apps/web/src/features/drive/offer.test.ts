import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { KV } from './bookkeeping';
import {
  EMPTY_OFFER,
  HOME_OFFER_MIN_CASES,
  OFFER_KEY,
  OFFER_MAX_DISMISSALS,
  OFFER_SNOOZE_DAYS,
  afterDismissal,
  afterMirror,
  afterSettingsVisit,
  afterWelcome,
  canOffer,
  normaliseOffer,
  offerPause,
  readOffer,
  recordDismissal,
  recordMirror,
  recordSettingsVisit,
  recordWelcome,
  shouldShowExportOffer,
  shouldShowHomeOffer,
  shouldShowMirrorOffer,
  shouldShowWelcomeOffer,
  type OfferContext,
  type OfferState,
} from './offer';
import { isDeviceOnlyKey } from '@/storage/backup';

const DAY = 86_400_000;
const NOW = 1_000 * DAY;
const base: OfferContext = { available: true, ready: true, status: 'disconnected', state: EMPTY_OFFER, now: NOW };
const dismissed = (n: number, daysAgo: number): OfferState => ({ ...EMPTY_OFFER, dismissals: n, lastDismissedAt: NOW - daysAgo * DAY });

describe('the shared rules of the repeating offers (export results and Home)', () => {
  it('allow an offer where Drive is available and not connected, for a dentist who has never said "Not now"', () => {
    expect(canOffer(base)).toBe(true);
    expect(shouldShowExportOffer(base)).toBe(true);
  });

  it('never when Drive is unavailable, not looked up yet, connected, or in any other state', () => {
    expect(canOffer({ ...base, available: false })).toBe(false);
    expect(canOffer({ ...base, ready: false })).toBe(false);
    for (const status of ['off', 'idle', 'restoring', 'backing_up', 'paused_offline', 'error_auth', 'error_full', 'error'] as const) expect(canOffer({ ...base, status }), status).toBe(false);
  });

  it('"Not now" keeps every offer away for 14 days, to the minute, then they may come back', () => {
    expect(OFFER_SNOOZE_DAYS).toBe(14);
    expect(canOffer({ ...base, state: dismissed(1, 1) })).toBe(false);
    expect(canOffer({ ...base, state: { ...EMPTY_OFFER, dismissals: 1, lastDismissedAt: NOW - 14 * DAY + 1 } })).toBe(false);
    expect(canOffer({ ...base, state: dismissed(1, 14) })).toBe(true);
    expect(canOffer({ ...base, state: dismissed(2, 40) })).toBe(true);
  });

  it('stop for good after the third "Not now", however long ago it was', () => {
    expect(OFFER_MAX_DISMISSALS).toBe(3);
    expect(offerPause(dismissed(2, 20), NOW)).toBeNull();
    expect(offerPause(dismissed(3, 20), NOW)).toBe('stopped');
    expect(canOffer({ ...base, state: dismissed(3, 400) })).toBe(false);
    expect(offerPause(dismissed(1, 2), NOW)).toBe('snoozed');
  });

  it('opening Settings > Data brings back offers that had stopped for good (the 14 days of the last "Not now" still count)', () => {
    const stopped = dismissed(3, 20);
    const back = afterSettingsVisit(stopped);
    expect(back.dismissals).toBe(0);
    expect(canOffer({ ...base, state: back })).toBe(true);
    expect(canOffer({ ...base, state: afterSettingsVisit(dismissed(3, 3)) })).toBe(false);
    // Nothing to undo: the very same record comes back.
    const fine = dismissed(2, 20);
    expect(afterSettingsVisit(fine)).toBe(fine);
  });

  it('counts each "Not now" and remembers when', () => {
    const one = afterDismissal(EMPTY_OFFER, NOW);
    expect(one).toEqual({ dismissals: 1, lastDismissedAt: NOW, welcomeAt: null, mirrorAt: null });
    expect(afterDismissal(one, NOW + 15 * DAY)).toMatchObject({ dismissals: 2, lastDismissedAt: NOW + 15 * DAY });
  });
});

describe('the Home card', () => {
  const home = { ...base, caseCount: 3, exportedCount: 0 };
  it('needs at least 3 cases, or one exported case', () => {
    expect(HOME_OFFER_MIN_CASES).toBe(3);
    expect(shouldShowHomeOffer(home)).toBe(true);
    expect(shouldShowHomeOffer({ ...home, caseCount: 2 })).toBe(false);
    expect(shouldShowHomeOffer({ ...home, caseCount: 1, exportedCount: 1 })).toBe(true);
    expect(shouldShowHomeOffer({ ...home, caseCount: 0, exportedCount: 0 })).toBe(false);
  });

  it('follows the shared rules: nothing when unavailable, connected or snoozed', () => {
    expect(shouldShowHomeOffer({ ...home, available: false })).toBe(false);
    expect(shouldShowHomeOffer({ ...home, status: 'idle' })).toBe(false);
    expect(shouldShowHomeOffer({ ...home, state: dismissed(1, 3) })).toBe(false);
    expect(shouldShowHomeOffer({ ...home, state: dismissed(1, 15) })).toBe(true);
    expect(shouldShowHomeOffer({ ...home, state: dismissed(3, 100) })).toBe(false);
  });
});

describe('the one-time welcome offer', () => {
  const welcome = { available: true, ready: true, status: 'disconnected' as const, state: EMPTY_OFFER };
  it('shows once, only where Drive is available and not connected', () => {
    expect(shouldShowWelcomeOffer(welcome)).toBe(true);
    expect(shouldShowWelcomeOffer({ ...welcome, state: { ...EMPTY_OFFER, welcomeAt: 5 } })).toBe(false);
    expect(shouldShowWelcomeOffer({ ...welcome, available: false })).toBe(false);
    expect(shouldShowWelcomeOffer({ ...welcome, ready: false })).toBe(false);
    expect(shouldShowWelcomeOffer({ ...welcome, status: 'idle' })).toBe(false);
  });

  it('"Not now" there counts like any other "Not now" (so an export a minute later does not ask again); connecting does not', () => {
    expect(afterWelcome(EMPTY_OFFER, NOW, true)).toEqual({ dismissals: 1, lastDismissedAt: NOW, welcomeAt: NOW, mirrorAt: null });
    expect(afterWelcome(EMPTY_OFFER, NOW, false)).toEqual({ dismissals: 0, lastDismissedAt: null, welcomeAt: NOW, mirrorAt: null });
    expect(canOffer({ ...base, state: afterWelcome(EMPTY_OFFER, NOW, true) })).toBe(false);
  });
});

describe('a stored record', () => {
  it('is cleaned up when damaged', () => {
    expect(normaliseOffer(undefined)).toEqual(EMPTY_OFFER);
    expect(normaliseOffer('x')).toEqual(EMPTY_OFFER);
    expect(normaliseOffer({ dismissals: -4, lastDismissedAt: 'soon', welcomeAt: NaN })).toEqual(EMPTY_OFFER);
    expect(normaliseOffer({ dismissals: 2.9, lastDismissedAt: 7, welcomeAt: 9, mirrorAt: null })).toEqual({ dismissals: 2, lastDismissedAt: 7, welcomeAt: 9, mirrorAt: null });
  });

  it('never goes into a backup file or the Drive library', () => {
    expect(isDeviceOnlyKey(OFFER_KEY)).toBe(true);
  });
});

describe('the record on this device (the dentist\'s own database, fake clock)', () => {
  let userId: string;
  let n = 0;
  beforeEach(async () => {
    userId = `drive-offer-${++n}`;
    await openUserDb(userId);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(async () => {
    vi.useRealTimers();
    closeUserDb();
    await deleteUserDb(userId);
  });

  it('starts empty, counts dismissals, and reads the same after a restart', async () => {
    expect(await readOffer()).toEqual(EMPTY_OFFER);
    await recordDismissal();
    vi.setSystemTime(NOW + 15 * DAY);
    await recordDismissal();
    expect(await readOffer()).toEqual({ dismissals: 2, lastDismissedAt: NOW + 15 * DAY, welcomeAt: null, mirrorAt: null });
    expect((await db.kv.get(OFFER_KEY))?.value).toEqual({ dismissals: 2, lastDismissedAt: NOW + 15 * DAY, welcomeAt: null, mirrorAt: null });
  });

  it('remembers the welcome offer, with or without a "Not now"', async () => {
    await recordWelcome(true);
    expect(await readOffer()).toEqual({ dismissals: 1, lastDismissedAt: NOW, welcomeAt: NOW, mirrorAt: null });
  });

  it('a "Protect your cases" card hidden before this existed counts as one "Not now"', async () => {
    await db.kv.put({ key: KV.protectDismissedAt, value: NOW - 2 * DAY });
    expect(await readOffer()).toEqual({ dismissals: 1, lastDismissedAt: NOW - 2 * DAY, welcomeAt: null, mirrorAt: null });
    await recordDismissal();
    expect((await readOffer()).dismissals).toBe(2);
  });

  it('the Settings visit only writes when something stopped, and brings it back', async () => {
    await recordSettingsVisit();
    expect(await db.kv.get(OFFER_KEY)).toBeUndefined();
    for (let i = 0; i < 3; i++) await recordDismissal();
    expect((await readOffer()).dismissals).toBe(3);
    await recordSettingsVisit();
    expect((await readOffer()).dismissals).toBe(0);
  });
});

describe('"Your cases are in your Google Drive" (the mirror offer)', () => {
  const mirror = { ...base, accountUsesDrive: true };

  it('shows where the account backs up to Drive, Drive is available and not connected here, and this device was never asked: no case count needed', () => {
    expect(shouldShowMirrorOffer(mirror)).toBe(true);
  });

  it('never for an account that does not use Drive, when Drive is unavailable, not looked up, or already connected here', () => {
    expect(shouldShowMirrorOffer({ ...mirror, accountUsesDrive: false })).toBe(false);
    expect(shouldShowMirrorOffer({ ...mirror, available: false })).toBe(false);
    expect(shouldShowMirrorOffer({ ...mirror, ready: false })).toBe(false);
    expect(shouldShowMirrorOffer({ ...mirror, status: 'idle' })).toBe(false);
    expect(shouldShowMirrorOffer({ ...mirror, status: 'error_auth' })).toBe(false);
  });

  it('only once per device (mirrorAt), even after a "Not now"', () => {
    expect(shouldShowMirrorOffer({ ...mirror, state: { ...EMPTY_OFFER, mirrorAt: NOW - 100 * DAY } })).toBe(false);
  });

  it('follows the shared pause: a recent "Not now" elsewhere waits 14 days, three stop it for good', () => {
    expect(shouldShowMirrorOffer({ ...mirror, state: dismissed(1, 3) })).toBe(false);
    expect(shouldShowMirrorOffer({ ...mirror, state: dismissed(1, OFFER_SNOOZE_DAYS + 1) })).toBe(true);
    expect(shouldShowMirrorOffer({ ...mirror, state: dismissed(OFFER_MAX_DISMISSALS, 400) })).toBe(false);
  });

  it('showing it counts as the welcome offer too (never asked twice), and does not count as a "Not now"', () => {
    const shown = afterMirror(EMPTY_OFFER, NOW, false);
    expect(shown).toEqual({ dismissals: 0, lastDismissedAt: null, welcomeAt: NOW, mirrorAt: NOW });
    expect(shouldShowWelcomeOffer({ ...base, state: shown })).toBe(false);
    // The first time stamps stay.
    expect(afterMirror(shown, NOW + DAY, true)).toMatchObject({ welcomeAt: NOW, mirrorAt: NOW, dismissals: 1, lastDismissedAt: NOW + DAY });
  });

  it('the Home card needs no 3 cases for such an account, but still follows the shared pause', () => {
    const home = { ...base, caseCount: 0, exportedCount: 0 };
    expect(shouldShowHomeOffer(home)).toBe(false);
    expect(shouldShowHomeOffer({ ...home, accountUsesDrive: true })).toBe(true);
    expect(shouldShowHomeOffer({ ...home, accountUsesDrive: true, state: dismissed(1, 2) })).toBe(false);
  });

  it("is remembered in the dentist's own database, and a disconnect by hand marks the device as asked", async () => {
    const id = 'offer-mirror-test';
    await openUserDb(id);
    try {
      expect((await readOffer()).mirrorAt).toBeNull();
      await recordMirror(false);
      const after = await readOffer();
      expect(after.mirrorAt).not.toBeNull();
      expect(after.welcomeAt).not.toBeNull();
      expect(after.dismissals).toBe(0);
      expect(normaliseOffer({ dismissals: 0, lastDismissedAt: null, welcomeAt: 1, mirrorAt: 'x' }).mirrorAt).toBeNull();
    } finally {
      closeUserDb();
      await deleteUserDb(id);
    }
  });
});
