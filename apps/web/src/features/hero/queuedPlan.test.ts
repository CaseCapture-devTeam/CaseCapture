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
    expect(r.write).toEqual({ action: 'set', value: r.plan });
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
    expect(r.write).toEqual({ action: 'set', value: { name, startsAt: iso(4) } });
    // While the stamp is still being read nothing is written (it might already be there).
    expect(resolve({ notifications: [scheduledNotice(4)], stamp: undefined }).write).toBeNull();
    // Already remembered: no write.
    expect(resolve({ notifications: [scheduledNotice(4)], stamp: stamp(4) }).write).toBeNull();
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
  it('anything else is nothing', () => {
    for (const junk of [null, undefined, 3, 'x', [], {}, { name }, { startsAt: iso(4) }, { name: '', startsAt: iso(4) }, { name: 7, startsAt: iso(4) }, { name, startsAt: 5 }]) {
      expect(readStamp(junk), JSON.stringify(junk)).toBeNull();
    }
  });
});
