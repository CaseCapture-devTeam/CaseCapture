import { describe, expect, it } from 'vitest';
import { fromNotifications, fromSubscription, readStamp, resolveQueuedPlan, type QueuedPlan } from './queuedPlan';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 2, 12);
const iso = (days: number) => new Date(NOW + days * DAY).toISOString();
const name = { en: 'Pro Plus', ar: 'برو بلس' };

const sub = (...startsInDays: number[]) => ({ scheduled: startsInDays.map((d, i) => ({ id: `s${i}`, planName: { en: `Plan ${d}`, ar: `خطة ${d}` }, startsAt: iso(d) })) }) as never;
const approved = (data: Record<string, unknown>) => ({ type: 'payment_approved' as const, data });
const scheduledNotice = (days: number, over: Record<string, unknown> = {}) => approved({ kind: 'plan', name, scheduled: true, startsAt: iso(days), endsAt: iso(days + 30), ...over });

describe('from the loaded subscription', () => {
  it('the queued plan with its name in both languages', () => {
    expect(fromSubscription(sub(4), NOW)).toEqual({ name: { en: 'Plan 4', ar: 'خطة 4' }, startsAt: iso(4) });
  });
  it('nothing queued', () => {
    expect(fromSubscription({ scheduled: [] }, NOW)).toBeNull();
  });
  it('one that already started is stale: not queued any more', () => {
    expect(fromSubscription(sub(-1), NOW)).toBeNull();
    expect(fromSubscription(sub(0), NOW)).toBeNull(); // starts exactly now: the licence card already shows it
  });
  it('the one that starts first wins, whatever the order', () => {
    expect(fromSubscription(sub(20, 4, 9), NOW)!.startsAt).toBe(iso(4));
    expect(fromSubscription(sub(-3, 7), NOW)!.startsAt).toBe(iso(7));
  });
});

describe('from a "payment approved, scheduled" notice (already delivered at app start)', () => {
  it('a plan approved to start later', () => {
    expect(fromNotifications([scheduledNotice(4)], NOW)).toEqual({ name, startsAt: iso(4) });
  });
  it('ignores packs, top-ups, plans that start at once, started ones, other notices and notices without a start date', () => {
    const list = [
      approved({ kind: 'pack', cases: 5, scheduled: true, startsAt: iso(4) }),
      approved({ kind: 'topup', amount: 1000, scheduled: true, startsAt: iso(4) }),
      scheduledNotice(4, { scheduled: false }),
      scheduledNotice(-2),
      scheduledNotice(4, { startsAt: undefined }),
      scheduledNotice(4, { startsAt: 'not a date' }),
      scheduledNotice(4, { name: undefined }),
      { type: 'level_reached' as const, data: { scheduled: true, startsAt: iso(4), name } },
    ];
    expect(fromNotifications(list, NOW)).toBeNull();
  });
  it('a plain string name is kept; the earliest start wins', () => {
    expect(fromNotifications([scheduledNotice(9, { name: 'Late' }), scheduledNotice(3, { name: 'Early' })], NOW)).toEqual({ name: 'Early', startsAt: iso(3) });
  });
});

describe('which one to believe, and what to remember on the device', () => {
  const stamp = (days: number): QueuedPlan => ({ name, startsAt: iso(days) });
  const resolve = (over: Partial<Parameters<typeof resolveQueuedPlan>[0]> = {}) => resolveQueuedPlan({ subscription: null, notifications: [], stamp: null, now: NOW, ...over });

  it('the loaded subscription is the authority, and refreshes the stamp when it differs', () => {
    const r = resolve({ subscription: sub(4), notifications: [scheduledNotice(8)], stamp: stamp(2) });
    expect(r.plan).toEqual({ name: { en: 'Plan 4', ar: 'خطة 4' }, startsAt: iso(4) });
    // What is kept is the plan and the moment the device learnt it (the notices are compared with that moment).
    expect(r.write).toEqual({ action: 'set', value: { ...r.plan, savedAt: iso(0) } });
  });

  it('the subscription says the same as the stamp: nothing to write', () => {
    const r = resolve({ subscription: sub(4), stamp: { name: { en: 'Plan 4', ar: 'خطة 4' }, startsAt: iso(4) } });
    expect(r.plan).not.toBeNull();
    expect(r.write).toBeNull();
  });

  it('the subscription says nothing is queued: believed over a notice and a stamp, and the old stamp is cleared', () => {
    const r = resolve({ subscription: { scheduled: [] } as never, notifications: [scheduledNotice(4)], stamp: stamp(4) });
    expect(r.plan).toBeNull();
    expect(r.write).toEqual({ action: 'clear' });
    // Nothing to clear when there is no stamp (or it is still being read).
    expect(resolve({ subscription: { scheduled: [] } as never, stamp: null }).write).toBeNull();
    expect(resolve({ subscription: { scheduled: [] } as never, stamp: undefined }).write).toBeNull();
  });

  it('Home without the Plans page: no subscription, but a delivered notice is enough, and it is remembered', () => {
    const r = resolve({ notifications: [scheduledNotice(4)], stamp: null });
    expect(r.plan).toEqual({ name, startsAt: iso(4) });
    expect(r.write).toEqual({ action: 'set', value: { name, startsAt: iso(4), savedAt: iso(0) } });
    // While the stamp is still being read nothing is written (it might already be there).
    expect(resolve({ notifications: [scheduledNotice(4)], stamp: undefined }).write).toBeNull();
    // Already remembered: no write.
    expect(resolve({ notifications: [scheduledNotice(4)], stamp: stamp(4) }).write).toBeNull();
  });

  describe('a notice against a stamp that came later than it (the queue moved after the notice was written)', () => {
    /** A stamp the device wrote `savedDaysAgo` days ago. */
    const savedStamp = (startsInDays: number, savedDaysAgo: number): QueuedPlan => ({ name, startsAt: iso(startsInDays), savedAt: iso(-savedDaysAgo) });
    /** A notice the server created `createdDaysAgo` days ago (a fraction is fine). */
    const notice = (startsInDays: number, createdDaysAgo: number, over: Record<string, unknown> = {}) => ({ ...scheduledNotice(startsInDays, over), createdAt: iso(-createdDaysAgo) });

    it('an old notice does not overwrite a newer stamp: the date the subscription gave is kept, and nothing is written', () => {
      // The renewal was queued for day 4; the plan was later extended, the subscription said day 30 and the device kept that.
      const r = resolve({ notifications: [notice(4, 3)], stamp: savedStamp(30, 1) });
      expect(r.plan).toEqual({ name, startsAt: iso(30), savedAt: iso(-1) });
      expect(r.write).toBeNull();
    });

    it('it stays that way in every later session, and when the old date has passed (no "Next:" lost, Renew not back)', () => {
      const later = NOW + 6 * DAY; // day 4 is behind us; the stamp (day 30) is still ahead
      const r = resolveQueuedPlan({ subscription: null, notifications: [notice(4, 3)], stamp: savedStamp(30, 1), now: later });
      expect(r.plan).not.toBeNull();
      expect(r.plan!.startsAt).toBe(iso(30));
      expect(r.write).toBeNull();
    });

    it('a notice that came after the stamp counts: an earlier start replaces the stamp (and is kept with the moment it was learnt)', () => {
      const r = resolve({ notifications: [notice(4, 0.04)], stamp: savedStamp(20, 3) });
      expect(r.plan).toEqual({ name, startsAt: iso(4) });
      expect(r.write).toEqual({ action: 'set', value: { name, startsAt: iso(4), savedAt: iso(0) } });
    });

    it('a notice that came after the stamp but starts later does not push the date back: the queue still starts with the stamp', () => {
      const r = resolve({ notifications: [notice(20, 0.04)], stamp: savedStamp(4, 3) });
      expect(r.plan!.startsAt).toBe(iso(4));
      expect(r.write).toBeNull();
    });

    it('a notice that cannot be dated cannot be shown to be newer: the stamp is kept', () => {
      const r = resolve({ notifications: [scheduledNotice(4)], stamp: savedStamp(30, 1) });
      expect(r.plan!.startsAt).toBe(iso(30));
      expect(r.write).toBeNull();
      expect(resolve({ notifications: [notice(4, 3, {})].map((n) => ({ ...n, createdAt: 'not a date' })), stamp: savedStamp(30, 1) }).plan!.startsAt).toBe(iso(30));
    });

    it('a stamp without a moment (written before this existed) is replaced by a notice, as it always was', () => {
      const r = resolve({ notifications: [notice(4, 3)], stamp: stamp(30) });
      expect(r.plan!.startsAt).toBe(iso(4));
      expect(r.write).toEqual({ action: 'set', value: { name, startsAt: iso(4), savedAt: iso(0) } });
    });

    it('a stamp whose start date has passed says nothing any more: a notice for a later plan is still believed, however old', () => {
      const r = resolve({ notifications: [notice(20, 5)], stamp: savedStamp(-1, 3) });
      expect(r.plan!.startsAt).toBe(iso(20));
    });

    it('the loaded subscription still wins over everything, and the stamp it writes carries the moment', () => {
      const r = resolve({ subscription: sub(9), notifications: [notice(4, 3)], stamp: savedStamp(30, 1) });
      expect(r.plan!.startsAt).toBe(iso(9));
      expect(r.write).toEqual({ action: 'set', value: { ...r.plan, savedAt: iso(0) } });
      // The same plan as the stamp: nothing to write, the moment is not renewed.
      expect(resolve({ subscription: sub(30), stamp: { ...fromSubscription(sub(30), NOW)!, savedAt: iso(-1) } }).write).toBeNull();
    });
  });

  it('a new session with nothing loaded yet: the stamp from the last one, while its start date is ahead', () => {
    expect(resolve({ stamp: stamp(4) })).toEqual({ plan: stamp(4), write: null });
  });

  it('a stamp whose start date has passed is harmless: nothing is queued any more', () => {
    expect(resolve({ stamp: stamp(-1) })).toEqual({ plan: null, write: null });
    expect(resolve({ stamp: stamp(0) }).plan).toBeNull();
  });

  it('nothing known at all: nothing queued', () => {
    expect(resolve()).toEqual({ plan: null, write: null });
    expect(resolve({ stamp: undefined })).toEqual({ plan: null, write: null });
  });
});

describe('reading the stamp back', () => {
  it('a plan with a name and a start date', () => {
    expect(readStamp({ name, startsAt: iso(4) })).toEqual({ name, startsAt: iso(4) });
    expect(readStamp({ name: 'Pro', startsAt: iso(4) })).toEqual({ name: 'Pro', startsAt: iso(4) });
  });
  it('the moment it was written is kept when it is a date, and dropped when it is not', () => {
    expect(readStamp({ name, startsAt: iso(4), savedAt: iso(-1) })).toEqual({ name, startsAt: iso(4), savedAt: iso(-1) });
    expect(readStamp({ name, startsAt: iso(4), savedAt: 'yesterday' })).toEqual({ name, startsAt: iso(4) });
    expect(readStamp({ name, startsAt: iso(4), savedAt: 5 })).toEqual({ name, startsAt: iso(4) });
  });
  it('anything else is nothing', () => {
    for (const junk of [null, undefined, 3, 'x', [], {}, { name }, { startsAt: iso(4) }, { name: '', startsAt: iso(4) }, { name: 7, startsAt: iso(4) }, { name, startsAt: 5 }]) {
      expect(readStamp(junk), JSON.stringify(junk)).toBeNull();
    }
  });
});
