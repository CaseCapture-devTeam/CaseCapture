import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShareDto } from '@casecapture/shared';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { PatientPageError } from '@/features/patientPage/api';
import type { ShareLocal } from '@/features/share/store';
import type { UpdateOutcome } from '@/features/share/update';
import { useSession } from '@/features/auth/session';
import {
  BACKOFF_BASE_MS,
  MAX_WAIT_MS,
  MIN_GAP_MS,
  QUIET_MS,
  REMIND_EVERY_MS,
  START_DELAY_MS,
  caseWasWritten,
  flushScheduled,
  noteChange,
  resetAutoUpdateForTests,
  schedule,
  startAutoUpdate,
  whenAutoIdle,
  type AutoDeps,
  type Marker,
} from './autoUpdate';
import { resetPageLocksForTests } from './pageLock';
import { useAutoTrouble } from './trouble';
import { useAutoStatus } from './autoStatus';

const T0 = Date.UTC(2026, 9, 18, 10, 0, 0);
const minutes = (n: number) => n * 60_000;

/** A stand-in for everything the updater touches: a case with a patient page, a shared link, and a log of what was sent. */
function kit(over: { case?: Partial<CaseRecord>; page?: Partial<NonNullable<CaseRecord['patientPage']>> | null; link?: Partial<ShareLocal> | null } = {}) {
  const state = {
    online: true,
    visible: true,
    behind: true,
    shareBehind: true,
    c: {
      id: 'c1',
      updatedAt: T0 - minutes(30),
      deletedAt: null,
      patientPage:
        over.page === null
          ? undefined
          : { id: 'AAAAAAAAAAAAAAAA', key: 'k', lang: 'en', photoIds: [], showName: false, say: {}, createdAt: T0 - minutes(60), updatedAt: T0 - minutes(20), hash: 'old', ...over.page },
      ...over.case,
    } as unknown as CaseRecord,
    link:
      over.link === null
        ? null
        : ({ shareId: 'S'.repeat(16), caseId: 'c1', key: 'x', hidePatient: true, scope: 'highlights', createdAt: T0 - minutes(60), diesAt: T0 + 7 * 86_400_000, sharedAt: T0 - minutes(20), sharedSig: 'old-sig', ...over.link } as ShareLocal),
    markers: new Map<string, Marker>(),
    patientSent: [] as string[],
    shareSent: [] as string[],
    toasts: [] as string[],
    reads: 0,
    photoReads: 0,
    patientError: null as unknown,
    shareOutcome: { kind: 'done', hasFacePhotos: false } as UpdateOutcome,
  };
  const deps: Partial<AutoDeps> = {
    now: () => Date.now(),
    online: () => state.online,
    visible: () => state.visible,
    patientPageOn: () => true,
    brandSig: () => 'brand',
    watchBrand: () => () => undefined,
    readCase: async () => {
      state.reads++;
      return state.c;
    },
    readPhotos: async () => {
      state.photoReads++;
      return [] as PhotoRecord[];
    },
    patientBehind: async () => state.behind,
    sendPatient: async (c) => {
      if (state.patientError) throw state.patientError;
      state.patientSent.push(c.id);
      // what the real update does: the page now matches the case
      state.behind = false;
      state.c = { ...state.c, patientPage: { ...state.c.patientPage!, updatedAt: Date.now(), hash: 'new' } } as CaseRecord;
      return 'done';
    },
    readShares: async () => (state.link ? [state.link] : []),
    sendShare: async (_c, local) => {
      state.shareSent.push(local.shareId);
      if (state.shareOutcome.kind === 'done') {
        // the real update remembers the new fingerprint with the link
        state.link = { ...local, sharedAt: Date.now(), sharedSig: 'sig-after' };
        return { kind: 'done', dto: {} as ShareDto, local: state.link, hasFacePhotos: false };
      }
      return state.shareOutcome;
    },
    caseIds: async () => [state.c.id],
    getMarker: async (id) => state.markers.get(id) ?? {},
    setMarker: async (id, m) => void state.markers.set(id, m),
    toast: (what) => void state.toasts.push(what),
  };
  return { state, deps };
}

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  resetPageLocksForTests();
  resetAutoUpdateForTests();
  useSession.setState({ online: true } as never);
});
afterEach(() => {
  resetAutoUpdateForTests();
  vi.useRealTimers();
});

const settle = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await whenAutoIdle();
  await vi.advanceTimersByTimeAsync(0);
};

describe('the quiet pause', () => {
  it('a burst of changes is ONE update, 15 seconds after the last one', async () => {
    const { state, deps } = kit({ link: null });
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    for (let i = 0; i < 5; i++) {
      noteChange('c1');
      await settle(5_000);
    }
    // 25 s after the first tick, but only 5 s after the last: nothing yet
    expect(state.patientSent).toEqual([]);
    await settle(QUIET_MS - 5_000 + 1);
    expect(state.patientSent).toEqual(['c1']);
    await settle(minutes(10));
    expect(state.patientSent).toEqual(['c1']);
  });

  it('a long run of changes is never held back for ever: it goes out 45 seconds after the first unsent change', async () => {
    const { state, deps } = kit({ link: null });
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    // a change every 10 s: the quiet pause (15 s) never gets its turn
    for (let i = 0; i < 4; i++) {
      noteChange('c1');
      await settle(10_000);
    }
    expect(state.patientSent).toEqual([]); // 40 s after the first change
    noteChange('c1');
    await settle(MAX_WAIT_MS - 40_000 - 100);
    expect(state.patientSent).toEqual([]); // 44.9 s
    await settle(200);
    expect(state.patientSent).toEqual(['c1']); // 45.1 s
  });

  it('a write that leaves what the pages show unchanged does not move the timer (the app’s own background writes)', async () => {
    const { state, deps } = kit({ link: null });
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    await caseWasWritten('c1'); // the first look at this case: a change
    await settle(10_000);
    // a Drive stamp, a charge memory, a sync note: the case moved (updatedAt) but nothing the pages show did
    for (let i = 0; i < 4; i++) {
      state.c = { ...state.c, updatedAt: Date.now(), driveSyncedAt: Date.now(), dirty: true } as unknown as CaseRecord;
      await caseWasWritten('c1');
      await settle(1_000);
    }
    expect(state.patientSent).toEqual([]); // 14 s after the real change
    await settle(1_100); // 15.1 s: the stamps pushed nothing back
    expect(state.patientSent).toEqual(['c1']);
  });

  it('a real change moves the timer again', async () => {
    const { state, deps } = kit({ link: null });
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    await caseWasWritten('c1');
    await settle(10_000);
    state.c = { ...state.c, patient: { name: 'new' } } as unknown as CaseRecord;
    await caseWasWritten('c1');
    await settle(10_000); // 20 s after the first, 10 s after the second
    expect(state.patientSent).toEqual([]);
    await settle(5_100);
    expect(state.patientSent).toEqual(['c1']);
  });

  it('after a send, the page’s own bookkeeping write is no change: no second look', async () => {
    const { state, deps } = kit({ link: null });
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    await caseWasWritten('c1');
    await settle(QUIET_MS + 1);
    expect(state.patientSent).toEqual(['c1']);
    const reads = state.reads;
    // (what the send itself wrote: the page's new fingerprint and time)
    await caseWasWritten('c1');
    await settle(minutes(2));
    expect(state.patientSent).toEqual(['c1']);
    // only the cheap look at the write, no run of the updater
    expect(state.reads).toBe(reads + 1);
  });

  it('says so quietly when the page was updated, and says nothing when the app is in the background', async () => {
    const a = kit({ link: null });
    startAutoUpdate((w) => a.state.toasts.push(w), { ...a.deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(a.state.toasts).toEqual(['patient']);

    resetAutoUpdateForTests();
    const b = kit({ link: null });
    b.state.visible = false;
    startAutoUpdate(() => undefined, { ...b.deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(b.state.patientSent).toEqual(['c1']);
    expect(b.state.toasts).toEqual([]);
  });
});

describe('flushScheduled (the app is about to reload for an update)', () => {
  it('looks at once at every case whose look was only waiting for its minute, and then nothing is left waiting', async () => {
    const { state, deps } = kit({ link: null });
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(10_000);
    expect(state.patientSent).toEqual([]);
    await flushScheduled();
    expect(state.patientSent).toEqual(['c1']);
    await settle(QUIET_MS * 2);
    expect(state.patientSent).toEqual(['c1']);
  });

  it('does nothing when nothing is waiting, or before the updater has started', async () => {
    await expect(flushScheduled()).resolves.toBeUndefined();
    const { state, deps } = kit({ link: null });
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    await flushScheduled();
    expect(state.patientSent).toEqual([]);
  });
});

describe('only when something changed', () => {
  it('the fingerprint is unchanged: no upload, and the case is not looked at again until it changes', async () => {
    const { state, deps } = kit({ link: null });
    state.behind = false;
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(state.patientSent).toEqual([]);
    expect(state.photoReads).toBe(1);
    // the same case again (a Drive stamp, a re-save with nothing new): the remembered look answers without reading the pictures
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(state.patientSent).toEqual([]);
    expect(state.photoReads).toBe(1);
    // a real change moves the case, so it is looked at (and found behind) again
    state.c = { ...state.c, updatedAt: Date.now() } as CaseRecord;
    state.behind = true;
    noteChange('c1');
    await settle(minutes(3));
    expect(state.patientSent).toEqual(['c1']);
  });

  it('a case with no page and no link is left alone, and so is a switched-off, stopped or unsent page', async () => {
    for (const page of [null, { auto: false as const }, { stoppedAt: T0 - 1000 }, { hash: '' }]) {
      resetAutoUpdateForTests();
      const { state, deps } = kit({ page, link: null });
      startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
      noteChange('c1');
      await settle(minutes(4));
      expect(state.patientSent, JSON.stringify(page)).toEqual([]);
    }
  });

  it('a trashed case and a page past its 90 days are left alone', async () => {
    const trashed = kit({ case: { deletedAt: T0 - 5 }, link: null });
    startAutoUpdate(() => undefined, { ...trashed.deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(minutes(4));
    expect(trashed.state.patientSent).toEqual([]);

    resetAutoUpdateForTests();
    const old = kit({ page: { updatedAt: T0 - 100 * 86_400_000 }, link: null });
    startAutoUpdate(() => undefined, { ...old.deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(minutes(4));
    expect(old.state.patientSent).toEqual([]);
  });

  it('a change of the clinic details looks at every case again (the patient page shows them)', async () => {
    const { state, deps } = kit({ link: null });
    state.behind = false;
    let fire: () => void = () => undefined;
    let brand = 'Smile Clinic';
    startAutoUpdate(() => undefined, { ...deps, brandSig: () => brand, caseIds: async () => ['c1'], watchBrand: (cb) => ((fire = cb), () => undefined) });
    await settle(START_DELAY_MS + 1);
    expect(state.patientSent).toEqual([]);
    state.behind = true;
    brand = 'New logo';
    fire();
    await settle(QUIET_MS + 10_000);
    expect(state.patientSent).toEqual(['c1']);
  });
});

describe('offline', () => {
  it('waits while offline and sends once the connection is back', async () => {
    const { state, deps } = kit({ link: null });
    state.online = false;
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(minutes(5));
    expect(state.patientSent).toEqual([]);
    state.online = true;
    useSession.setState({ online: false } as never);
    useSession.setState({ online: true } as never);
    await settle(10_000);
    expect(state.patientSent).toEqual(['c1']);
  });

  it('the app opening with a page behind updates it, after the calm start', async () => {
    const { state, deps } = kit({ link: null });
    startAutoUpdate(() => undefined, deps);
    await settle(START_DELAY_MS - 1000);
    expect(state.patientSent).toEqual([]);
    await settle(2000);
    expect(state.patientSent).toEqual(['c1']);
  });
});

describe('one upload at a time, and not too often', () => {
  it('at most one upload per page per 30 seconds', async () => {
    const { state, deps } = kit({ link: null });
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(state.patientSent).toHaveLength(1);
    const first = Date.now();
    // changed again straight away
    state.behind = true;
    state.c = { ...state.c, updatedAt: Date.now() } as CaseRecord;
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(state.patientSent).toHaveLength(1); // changed again, but 15 s after the last one: too soon
    await settle(MIN_GAP_MS - (Date.now() - first) + 1000);
    expect(state.patientSent).toHaveLength(2);
  });

  it('two tabs: while another tab holds the page, this one steps aside and tries again later (one upload)', async () => {
    const { state, deps } = kit({ link: null });
    const held: string[] = [];
    // A stand-in for the Web Locks API shared by two "tabs": the first request holds the lock, the second (ifAvailable) is told no.
    let taken = false;
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: async (name: string, opts: unknown, cb?: (lock: object | null) => Promise<unknown>) => {
          const fn = (typeof opts === 'function' ? opts : cb) as (lock: object | null) => Promise<unknown>;
          if (taken) return fn(null);
          taken = true;
          held.push(name);
          try {
            return await fn({});
          } finally {
            taken = false;
          }
        },
      },
    });
    try {
      let release: () => void = () => undefined;
      const slow = new Promise<void>((r) => (release = r));
      const first = deps.sendPatient!;
      deps.sendPatient = async (c) => {
        await slow;
        return first(c);
      };
      startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
      // "tab one" is mid-upload; a second updater in the same page asks for the same page's turn
      noteChange('c1');
      await vi.advanceTimersByTimeAsync(QUIET_MS + 50);
      expect(held).toEqual(['cc-page:patient:c1']);
      const { tryPageLock } = await import('./pageLock');
      expect(await tryPageLock('patient:c1', async () => 'ran')).toBe('busy');
      release();
      await settle(10);
      expect(state.patientSent).toEqual(['c1']);
      expect(await tryPageLock('patient:c1', async () => 'ran')).toBe('ran');
    } finally {
      delete (navigator as unknown as { locks?: unknown }).locks;
    }
  });

  it('a case that is looked at while it is being sent is looked at again afterwards, not sent twice', async () => {
    const { state, deps } = kit({ link: null });
    let release: () => void = () => undefined;
    const slow = new Promise<void>((r) => (release = r));
    const first = deps.sendPatient!;
    deps.sendPatient = async (c) => {
      await slow;
      return first(c);
    };
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await vi.advanceTimersByTimeAsync(QUIET_MS + 1);
    schedule('c1', 0);
    await vi.advanceTimersByTimeAsync(5);
    release();
    await settle(minutes(5));
    expect(state.patientSent).toEqual(['c1']);
  });
});

describe('trouble', () => {
  it('backs off after an error, sends when it works again, and asks the dentist after three failures in a row', async () => {
    const { state, deps } = kit({ link: null });
    state.patientError = new Error('network');
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(useAutoTrouble.getState().patient.has('c1')).toBe(false);
    // the next try comes after the back-off, not a minute later
    await settle(BACKOFF_BASE_MS * 2 + 1000);
    await settle(BACKOFF_BASE_MS * 4 + 1000);
    expect(useAutoTrouble.getState().patient.has('c1')).toBe(true);
    // it works again: sent, and the trouble is gone
    state.patientError = null;
    await settle(minutes(40));
    expect(state.patientSent).toEqual(['c1']);
    expect(useAutoTrouble.getState().patient.has('c1')).toBe(false);
  });

  it('never makes a page or changes a link: a page that is not this one’s to send puts it in trouble, once', async () => {
    const { state, deps } = kit({ link: null });
    state.patientError = new PatientPageError('gone');
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(useAutoTrouble.getState().patient.has('c1')).toBe(true);
    await settle(minutes(20));
    expect(state.patientSent).toEqual([]);
  });
});

describe('the shared case', () => {
  it('is sent again when the case changed, after the same minute', async () => {
    const { state, deps } = kit({ page: null });
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS - 1000);
    expect(state.shareSent).toEqual([]);
    await settle(2000);
    expect(state.shareSent).toEqual(['S'.repeat(16)]);
    expect(state.toasts).toEqual(['share']);
  });

  it('does nothing while the link is up to date, or after the dentist switched it off for the case', async () => {
    const off = kit({ page: null, case: { shareAuto: false } });
    startAutoUpdate(() => undefined, { ...off.deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(minutes(4));
    expect(off.state.shareSent).toEqual([]);

    resetAutoUpdateForTests();
    const same = kit({ page: null, link: { sharedSig: undefined, sharedAt: T0 } });
    startAutoUpdate(() => undefined, { ...same.deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(minutes(4));
    // (an old link with no fingerprint is judged by time: the case was last saved before it was shared)
    expect(same.state.shareSent).toEqual([]);
  });

  it('a link that has ended is not updated', async () => {
    const { state, deps } = kit({ page: null, link: { diesAt: T0 - 1000 } });
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(minutes(4));
    expect(state.shareSent).toEqual([]);
  });

  it('a page that cannot be sent by itself (too big) asks the dentist (the bar), and is not retried by itself', async () => {
    const { state, deps } = kit({ page: null });
    state.shareOutcome = { kind: 'too_large' };
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(useAutoTrouble.getState().share.has('c1')).toBe(true);
    await settle(minutes(20));
    expect(state.shareSent).toEqual(['S'.repeat(16)]);
  });

  describe('the Pro identity card', () => {
    /** A link made before the card existed: up to date by the case's own clock (no fingerprint), no `card` on it. */
    const old = () => kit({ page: null, link: { sharedSig: undefined, sharedAt: T0 - minutes(20) } });
    const remembersCard = (state: ReturnType<typeof kit>['state']): Partial<AutoDeps> => ({
      sendShare: async (_c, local) => {
        state.shareSent.push(local.shareId);
        state.link = { ...local, sharedAt: Date.now(), card: true };
        return { kind: 'done', dto: {} as ShareDto, local: state.link, hasFacePhotos: false };
      },
    });

    it('a Pro link whose page lacks the card is brought up to date by itself the next time the app runs, though the case did not change, and then left alone', async () => {
      const { state, deps } = old();
      startAutoUpdate(() => undefined, { ...deps, ...remembersCard(state), cardWanted: () => true });
      await settle(START_DELAY_MS + 2_000);
      expect(state.shareSent).toEqual(['S'.repeat(16)]);
      expect(state.link!.card).toBe(true);
      // once per link: the next looks find it in step
      await settle(minutes(30));
      noteChange('c1');
      await settle(minutes(5));
      expect(state.shareSent).toEqual(['S'.repeat(16)]);
    });

    it('nothing is sent for a dentist whose plan gives no card, or for a link that already has it', async () => {
      const basic = old();
      startAutoUpdate(() => undefined, { ...basic.deps, ...remembersCard(basic.state), cardWanted: () => false });
      await settle(START_DELAY_MS + minutes(5));
      expect(basic.state.shareSent).toEqual([]);

      resetAutoUpdateForTests();
      const done = kit({ page: null, link: { sharedSig: undefined, sharedAt: T0 - minutes(20), card: true } });
      startAutoUpdate(() => undefined, { ...done.deps, ...remembersCard(done.state), cardWanted: () => true });
      await settle(START_DELAY_MS + minutes(5));
      expect(done.state.shareSent).toEqual([]);
    });

    it('a dentist who switched the automatic update off for the case is not updated behind their back (the dialog offers the button)', async () => {
      const { state, deps } = kit({ page: null, case: { shareAuto: false }, link: { sharedSig: undefined, sharedAt: T0 - minutes(20) } });
      startAutoUpdate(() => undefined, { ...deps, ...remembersCard(state), cardWanted: () => true });
      await settle(START_DELAY_MS + minutes(5));
      expect(state.shareSent).toEqual([]);
    });
  });

  it('the patient page and the shared case both follow one change', async () => {
    const { state, deps } = kit();
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(state.patientSent).toEqual(['c1']);
    expect(state.shareSent).toEqual(['S'.repeat(16)]);
  });
});

describe('the patient reminders', () => {
  it('are looked at a little after the app opens, every half hour, when the app comes back and when the connection returns, and only while the patient page is on', async () => {
    const { deps } = kit();
    let on = true;
    const remind = vi.fn(async () => 0);
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [], patientPageOn: () => on, remind });
    expect(remind).not.toHaveBeenCalled();
    await settle(START_DELAY_MS + 10_000 + 1);
    expect(remind).toHaveBeenCalledTimes(1);
    await settle(REMIND_EVERY_MS);
    expect(remind).toHaveBeenCalledTimes(2);
    // the app comes back on screen
    document.dispatchEvent(new Event('visibilitychange'));
    expect(remind).toHaveBeenCalledTimes(3);
    // the connection returns
    window.dispatchEvent(new Event('online'));
    expect(remind).toHaveBeenCalledTimes(4);
    // the account switched the patient page off: nothing is asked
    on = false;
    await settle(REMIND_EVERY_MS);
    window.dispatchEvent(new Event('online'));
    expect(remind).toHaveBeenCalledTimes(4);
  });

  it('a failing engine never breaks the updater', async () => {
    const { deps } = kit();
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [], remind: async () => Promise.reject(new Error('boom')) });
    await expect(settle(START_DELAY_MS + 10_001)).resolves.toBeUndefined();
  });
});

describe('what the dialogs are told (autoStatus)', () => {
  const st = () => useAutoStatus.getState();

  it('a change starts a countdown to the send, "sending" while it is on its way, then "sent" with the time', async () => {
    const { state, deps } = kit({ link: null });
    let release: () => void = () => undefined;
    const slow = new Promise<void>((r) => (release = r));
    const first = deps.sendPatient!;
    deps.sendPatient = async (c) => {
      await slow;
      return first(c);
    };
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    await caseWasWritten('c1');
    expect(st().due.c1).toBe(Date.now() + QUIET_MS);
    await settle(5_000);
    expect(st().due.c1).toBe(T0 + QUIET_MS); // the countdown is to a fixed moment
    await vi.advanceTimersByTimeAsync(QUIET_MS - 5_000 + 1);
    expect(st().due.c1).toBeUndefined();
    expect(st().kinds['patient:c1']).toEqual({ s: 'sending' });
    release();
    await settle(10);
    expect(state.patientSent).toEqual(['c1']);
    expect(st().kinds['patient:c1']).toEqual({ s: 'sent', at: expect.any(Number) });
  });

  it('a page waiting for the minimum gap shows its countdown too', async () => {
    const { state, deps } = kit({ link: null });
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(state.patientSent).toHaveLength(1);
    state.behind = true;
    state.c = { ...state.c, patient: { name: 'again' } } as unknown as CaseRecord;
    await caseWasWritten('c1');
    await settle(QUIET_MS + 1);
    // 15 s after the second change, 30 s after the first send was NOT yet reached: the page says when it will go
    expect(st().due.c1).toBeGreaterThan(Date.now());
    expect(st().due.c1).toBeLessThanOrEqual(Date.now() + MIN_GAP_MS);
  });

  it('offline: told as waiting for the connection; back online: the countdown and the send', async () => {
    const { state, deps } = kit({ link: null });
    state.online = false;
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(st().offline.c1).toBe(true);
    expect(st().due.c1).toBeUndefined();
    state.online = true;
    useSession.setState({ online: false } as never);
    useSession.setState({ online: true } as never);
    expect(st().offline.c1).toBeUndefined();
    await settle(10_000);
    expect(state.patientSent).toEqual(['c1']);
  });

  it('a shared case that is too big and a page that is not this device’s are told with their reason', async () => {
    const a = kit({ page: null });
    a.state.shareOutcome = { kind: 'too_large' };
    startAutoUpdate(() => undefined, { ...a.deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(st().kinds['share:c1']).toEqual({ s: 'blocked', why: 'too_large' });

    resetAutoUpdateForTests();
    const b = kit({ link: null });
    b.state.patientError = new PatientPageError('elsewhere');
    startAutoUpdate(() => undefined, { ...b.deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(st().kinds['patient:c1']).toEqual({ s: 'blocked', why: 'elsewhere' });
  });

  it('a case waiting for patient agreement is left behind, not marked as sent', async () => {
    const { deps } = kit({ link: null });
    deps.sendPatient = async () => 'consent';
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(st().kinds['patient:c1']).toEqual({ s: 'blocked', why: 'consent' });
  });

  it('a shared link waiting for patient agreement says so, not that the pictures failed', async () => {
    const a = kit({ page: null });
    a.state.shareOutcome = { kind: 'aborted' };
    startAutoUpdate(() => undefined, { ...a.deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(st().kinds['share:c1']).toEqual({ s: 'blocked', why: 'consent' });
  });

  it('a failed send says "could not send just now" and counts down to the next try', async () => {
    const { state, deps } = kit({ link: null });
    state.patientError = new Error('network');
    startAutoUpdate(() => undefined, { ...deps, caseIds: async () => [] });
    noteChange('c1');
    await settle(QUIET_MS + 1);
    expect(st().kinds['patient:c1']).toEqual({ s: 'blocked', why: 'failed' });
    expect(st().due.c1).toBeGreaterThan(Date.now());
  });

  it('opening the app does not promise a send it may not make (the first looks are silent)', async () => {
    const { state, deps } = kit({ link: null });
    state.behind = false;
    startAutoUpdate(() => undefined, deps);
    await settle(1_000);
    expect(st().due.c1).toBeUndefined();
  });
});
