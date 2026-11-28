import { beforeEach, describe, expect, it } from 'vitest';
import { acknowledge, FIRST_RUN_WINDOW_MS, GIFT_MAX_AGE_MS, giftsFromLedger, giftsFromLicence, giftsFromNotifications, initialAck, MAX_GIFT_LINES, newMedal, pushGiftSignal, unseenGifts, useGiftSignals, type Gift, type GiftAck, type GiftInputs } from './rewardSignals';
import { medalsFor } from './heroModel';

const NOW = Date.UTC(2026, 9, 2, 12);
const MIN = 60_000;
const iso = (ago: number) => new Date(NOW - ago).toISOString();
const NONE: GiftAck = { ids: [], at: NOW - 7 * 24 * 60 * MIN };

const inputs = (over: Partial<GiftInputs> = {}): GiftInputs => ({ notifications: [], ledger: null, signals: [], pricePerCase: 500, now: NOW, ...over });
const invite = (id: string, ago: number, credits = 2, role = 'inviter') => ({ id, type: 'referral_reward' as const, data: { role, credits, amount: credits * 500, trigger: 'first_export' }, createdAt: iso(ago) });
const level = (id: string, ago: number, giftCredits = 2) => ({ id, type: 'level_reached' as const, data: { level: 'silver', giftCredits }, createdAt: iso(ago) });
const bonusRow = (id: string, ago: number, amount: number, extra: Record<string, unknown> = {}) => ({ id, kind: 'bonus' as const, amount, paymentRequestId: null, levelId: null, createdAt: iso(ago), ...extra });

beforeEach(() => useGiftSignals.setState({ signals: [] }));

describe('gifts from notifications', () => {
  it('an invite reward and a level gift are gifts; payments and expiring notices are not; zero cases is not', () => {
    const g = giftsFromNotifications([
      invite('a', 1000),
      invite('b', 1000, 1, 'invitee'),
      level('c', 1000),
      level('z', 1000, 0),
      { id: 'p', type: 'payment_approved', data: { kind: 'topup', credited: 10_000 }, createdAt: iso(1000) },
      { id: 'e', type: 'subscription_expiring', data: {}, createdAt: iso(1000) },
    ]);
    expect(g.map((x) => [x.ids[0], x.cases, x.reason, x.levelId])).toEqual([
      ['n:a', 2, 'invite', undefined],
      ['n:b', 1, 'invited', undefined],
      ['n:c', 2, 'level', 'silver'],
    ]);
  });
});

describe('gifts from the wallet ledger', () => {
  it('a bonus row without a payment request is a gift (a level gift when it names the level); recharge bonuses, top-ups, charges and adjustments are not', () => {
    const g = giftsFromLedger(
      [
        bonusRow('1', 1000, 1000),
        bonusRow('2', 1000, 1000, { levelId: 'silver' }),
        bonusRow('3', 1000, 4000, { paymentRequestId: 'req' }),
        { id: '4', kind: 'topup', amount: 25_000, paymentRequestId: 'req', levelId: null, createdAt: iso(1000) },
        { id: '5', kind: 'charge', amount: -500, paymentRequestId: null, levelId: null, createdAt: iso(1000) },
        { id: '6', kind: 'adjustment', amount: 1000, paymentRequestId: null, levelId: null, createdAt: iso(1000) },
        bonusRow('7', 1000, 200), // less than one case
      ],
      500,
    );
    expect(g.map((x) => [x.ids[0], x.cases, x.reason, x.levelId])).toEqual([
      ['l:1', 2, 'gift', undefined],
      ['l:2', 2, 'level', 'silver'],
    ]);
  });
});

describe('unseenGifts', () => {
  it('shows a new gift from each source', () => {
    expect(unseenGifts(inputs({ notifications: [invite('a', 5 * MIN)] }), NONE)).toMatchObject({ total: 2, ids: ['n:a'] });
    expect(unseenGifts(inputs({ ledger: [bonusRow('1', 5 * MIN, 1500)] }), NONE)).toMatchObject({ total: 3, ids: ['l:1'] });
    const sig: Gift = { ids: ['campaign:eid'], cases: 3, reason: 'campaign', label: 'Eid gift', at: NOW - MIN };
    expect(unseenGifts(inputs({ signals: [sig] }), NONE).items).toEqual([sig]);
  });

  it('a notification and its ledger row are one gift, in either order, and the notification keeps the reason', () => {
    const r = unseenGifts(inputs({ notifications: [invite('a', 5 * MIN)], ledger: [bonusRow('1', 5 * MIN - 20_000, 1000)] }), NONE);
    expect(r.total).toBe(2);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ reason: 'invite', ids: ['n:a', 'l:1'] });
    // Acknowledging it marks both ids, so neither source brings it back.
    const ack = acknowledge(NONE, r);
    expect(unseenGifts(inputs({ notifications: [invite('a', 5 * MIN)], ledger: null }), ack).total).toBe(0);
    expect(unseenGifts(inputs({ notifications: [], ledger: [bonusRow('1', 5 * MIN - 20_000, 1000)] }), ack).total).toBe(0);
  });

  it('two different gifts of the same size are not merged when they are far apart in time, or when each has its own match', () => {
    const far = unseenGifts(inputs({ notifications: [invite('a', 5 * MIN)], ledger: [bonusRow('1', 3 * 60 * MIN, 1000)] }), NONE);
    expect(far.items).toHaveLength(2);
    expect(far.total).toBe(4);
    const two = unseenGifts(inputs({ notifications: [invite('a', 5 * MIN), invite('b', 6 * MIN)], ledger: [bonusRow('1', 5 * MIN, 1000), bonusRow('2', 6 * MIN, 1000)] }), NONE);
    expect(two.items).toHaveLength(2);
    expect(two.total).toBe(4);
  });

  it('a pushed signal that a notification already describes is not counted twice', () => {
    const sig: Gift = { ids: ['x'], cases: 2, reason: 'invite', at: NOW - 5 * MIN };
    const r = unseenGifts(inputs({ signals: [sig], notifications: [invite('a', 5 * MIN)] }), NONE);
    expect(r.items).toHaveLength(1);
    expect(r.ids.sort()).toEqual(['n:a', 'x']);
  });

  it('acknowledged gifts, and gifts older than the acknowledged time, are not new', () => {
    const list = [invite('a', 5 * MIN), invite('b', 10 * MIN)];
    expect(unseenGifts(inputs({ notifications: list }), { ids: ['n:a', 'n:b'], at: NOW - 60 * MIN }).items).toEqual([]);
    expect(unseenGifts(inputs({ notifications: list }), { ids: [], at: NOW - 7 * MIN }).items.map((g) => g.ids[0])).toEqual(['n:a']);
    expect(unseenGifts(inputs({ notifications: list }), { ids: ['n:a'], at: NOW - 7 * 24 * 60 * MIN }).items.map((g) => g.ids[0])).toEqual(['n:b']);
    // Older than the acknowledged time: gone even without its id.
    expect(unseenGifts(inputs({ notifications: [invite('c', 2 * 24 * 60 * MIN)] }), { ids: [], at: NOW - 24 * 60 * MIN }).total).toBe(0);
  });

  it('stacks several gifts newest first with the total, shows three lines and counts the rest', () => {
    const r = unseenGifts(
      inputs({ notifications: [invite('a', 50 * MIN), level('b', 40 * MIN), invite('c', 30 * MIN, 1, 'invitee'), invite('d', 20 * MIN, 3), invite('e', 10 * MIN)] }),
      NONE,
    );
    expect(r.total).toBe(2 + 2 + 1 + 3 + 2);
    expect(r.items.map((g) => g.ids[0])).toEqual(['n:e', 'n:d', 'n:c', 'n:b', 'n:a']);
    expect(r.lines).toHaveLength(MAX_GIFT_LINES);
    expect(r.more).toBe(2);
    expect(r.ids).toHaveLength(5);
  });

  it('never announces a gift older than 30 days, and a clock a little ahead of the server is fine', () => {
    expect(unseenGifts(inputs({ notifications: [invite('old', GIFT_MAX_AGE_MS + MIN)] }), { ids: [], at: 0 }).total).toBe(0);
    expect(unseenGifts(inputs({ notifications: [invite('ok', GIFT_MAX_AGE_MS - MIN)] }), { ids: [], at: 0 }).total).toBe(2);
  });

  it('the first time on a device only the last day counts', () => {
    const ack = initialAck(NOW);
    expect(ack.at).toBe(NOW - FIRST_RUN_WINDOW_MS);
    expect(unseenGifts(inputs({ notifications: [invite('new', 3 * 60 * MIN), invite('old', 3 * 24 * 60 * MIN)] }), ack).items.map((g) => g.ids[0])).toEqual(['n:new']);
  });

  it('nothing at all gives an empty answer', () => {
    expect(unseenGifts(inputs(), NONE)).toEqual({ total: 0, items: [], lines: [], more: 0, ids: [], latestAt: 0 });
  });
});

describe('acknowledge', () => {
  it('remembers the ids and the newest time, never moves the time back, and keeps the list bounded', () => {
    const r = unseenGifts(inputs({ notifications: [invite('a', 5 * MIN)] }), NONE);
    const ack = acknowledge(NONE, r);
    expect(ack).toEqual({ ids: ['n:a'], at: NOW - 5 * MIN });
    expect(acknowledge({ ids: [], at: NOW }, r).at).toBe(NOW);
    let big = NONE;
    for (let i = 0; i < 100; i++) big = acknowledge(big, { ...r, ids: [`g${i}`] });
    expect(big.ids).toHaveLength(60);
    expect(big.ids.at(-1)).toBe('g99');
  });
});

describe('pushGiftSignal', () => {
  it('registers a gift once per id, for any feature to use', () => {
    const g: Gift = { ids: ['campaign:eid'], cases: 3, reason: 'campaign', at: NOW };
    pushGiftSignal(g);
    pushGiftSignal({ ...g, cases: 9 });
    expect(useGiftSignals.getState().signals).toEqual([g]);
  });
});

describe('newMedal', () => {
  it('is the medal reached since the last look; nothing on the very first look, or when nothing new was reached', () => {
    expect(newMedal(medalsFor(25), 10)).toBe(25);
    expect(newMedal(medalsFor(25), 25)).toBeNull();
    expect(newMedal(medalsFor(25), 100)).toBeNull();
    expect(newMedal(medalsFor(25), null)).toBeNull();
    expect(newMedal(medalsFor(0), 0)).toBeNull();
    expect(newMedal(null, 0)).toBeNull();
    expect(newMedal(medalsFor(100), 10)).toBe(100);
  });
});

describe('gifts from the licence card (rewards.recent)', () => {
  const recent = (id: string, kind: 'level' | 'streak' | 'weekly' | 'invite' | 'campaign', ago: number, cases = 1, levelId?: string) => ({ id, kind, cases, at: NOW - ago, ...(levelId ? { levelId } : {}) });

  it('every kind of gift becomes one with the ledger row’s id (l:<id>), its kind as the reason and the level for a level gift', () => {
    const g = giftsFromLicence([recent('a', 'streak', MIN), recent('b', 'weekly', MIN, 2), recent('c', 'level', MIN, 2, 'silver'), recent('d', 'invite', MIN), recent('e', 'campaign', MIN), recent('z', 'weekly', MIN, 0)]);
    expect(g.map((x) => [x.ids[0], x.cases, x.reason, x.levelId])).toEqual([
      ['l:a', 1, 'streak', undefined],
      ['l:b', 2, 'weekly', undefined],
      ['l:c', 2, 'level', 'silver'],
      ['l:d', 1, 'colleague', undefined], // the card cannot tell an invite from a shared case: a neutral line
      ['l:e', 1, 'campaign', undefined],
    ]);
  });

  it('a streak or weekly gift (no notification for it) is announced from the card alone', () => {
    const r = unseenGifts(inputs({ licence: [recent('a', 'streak', 5 * MIN), recent('b', 'weekly', 2 * MIN, 2)] }), NONE);
    expect(r.total).toBe(3);
    expect(r.items.map((x) => x.reason)).toEqual(['weekly', 'streak']);
  });

  it('the same gift from the card and from the wallet ledger shows once, and keeps the card’s kind (the ledger does not know it)', () => {
    const ledger = [bonusRow('a', 5 * MIN, 500)];
    const r = unseenGifts(inputs({ licence: [recent('a', 'streak', 5 * MIN)], ledger, pricePerCase: 500 }), NONE);
    expect(r.items).toHaveLength(1);
    expect(r.total).toBe(1);
    expect(r.items[0]).toMatchObject({ reason: 'streak' });
    expect(r.ids).toEqual(expect.arrayContaining(['l:a']));
  });

  it('a level gift from the notification and from the card is one gift (the notification’s reason and level win)', () => {
    const r = unseenGifts(inputs({ notifications: [level('n1', 5 * MIN)], licence: [recent('a', 'level', 5 * MIN, 2, 'silver')] }), NONE);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ reason: 'level', levelId: 'silver', cases: 2 });
    expect(r.items[0]!.ids.sort()).toEqual(['l:a', 'n:n1']);
  });

  it('a share gift: the bell notice (role sharer) wins over the card, so the line says "For sharing a case" and never "For inviting"', () => {
    const sharer = { id: 's1', type: 'referral_reward' as const, data: { role: 'sharer', credits: 1, amount: 2000, trigger: 'first_export' }, createdAt: iso(5 * MIN) };
    const r = unseenGifts(inputs({ notifications: [sharer], licence: [recent('a', 'invite', 5 * MIN)] }), NONE);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ reason: 'shared', cases: 1 });
    // before the notice reaches the device, the card alone gives the neutral line
    expect(unseenGifts(inputs({ licence: [recent('a', 'invite', 5 * MIN)] }), NONE).items[0]).toMatchObject({ reason: 'colleague' });
  });

  it('"Got it" works once: acknowledging by any of the ids keeps the same gift from coming back from another source', () => {
    const first = unseenGifts(inputs({ licence: [recent('a', 'weekly', 5 * MIN)] }), NONE);
    const ack = acknowledge(NONE, first);
    expect(unseenGifts(inputs({ licence: [recent('a', 'weekly', 5 * MIN)] }), ack).total).toBe(0);
    // The ledger loads later and reports the same row: still nothing new.
    expect(unseenGifts(inputs({ licence: [recent('a', 'weekly', 5 * MIN)], ledger: [bonusRow('a', 5 * MIN, 500)] }), ack).total).toBe(0);
    // A different, newer gift is new.
    expect(unseenGifts(inputs({ licence: [recent('a', 'weekly', 5 * MIN), recent('b', 'streak', MIN)] }), ack).items.map((x) => x.reason)).toEqual(['streak']);
  });

  it('older than 30 days, or older than the acknowledged time, is not announced; two gifts of the same size at the same moment stay two', () => {
    expect(unseenGifts(inputs({ licence: [recent('a', 'streak', GIFT_MAX_AGE_MS + MIN)] }), { ids: [], at: 0 }).total).toBe(0);
    const two = unseenGifts(inputs({ licence: [recent('a', 'streak', MIN), recent('b', 'weekly', MIN)] }), NONE);
    expect(two.items).toHaveLength(2);
    expect(two.total).toBe(2);
    // With the ledger reporting both rows too, they still match one to one.
    const both = unseenGifts(inputs({ licence: [recent('a', 'streak', MIN), recent('b', 'weekly', MIN)], ledger: [bonusRow('a', MIN, 500), bonusRow('b', MIN, 500)] }), NONE);
    expect(both.items).toHaveLength(2);
  });

  it('a missing list (an older server) changes nothing', () => {
    expect(unseenGifts(inputs({ licence: null }), NONE).total).toBe(0);
    expect(unseenGifts(inputs({ licence: undefined, notifications: [invite('a', MIN)] }), NONE).total).toBe(2);
  });
});
