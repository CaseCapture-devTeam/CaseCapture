import { describe, expect, it } from 'vitest';
import { PATIENT_REMINDERS_DEFAULT, rhythmGroupOf } from '@casecapture/shared';
import { careTipsFor, dayOf, daysBetween, decideCards, type CardEnv } from './cards';
import type { RetentionFacts } from './types';

const DAY = 86_400_000;
const NOW = new Date(2026, 9, 20, 11, 0, 0).getTime();
const TODAY = '2026-10-20';

const facts = (over: Partial<RetentionFacts> = {}): RetentionFacts => ({
  v: 1,
  specialty: 'ortho',
  group: 'ortho',
  clinic: 'Smile',
  review: '',
  on: { confirm: true, checkin: true, late: true, finished: true, notify: true },
  visit: null,
  lastVisitAt: null,
  lateAfterWeeks: 5,
  aftercare: null,
  finished: null,
  next: 'elastics',
  todayDo: { en: ['Change the wire'], ar: ['تغيير السلك'] },
  ...over,
});
const env = (over: Partial<CardEnv> = {}): CardEnv => ({ now: NOW, today: TODAY, answers: true, notify: 'ask', memory: {}, ...over });
const names = (f: RetentionFacts, e: CardEnv = env()) => decideCards(f, e).reveal;

describe('the calendar helpers', () => {
  it('count whole calendar days, across a month end', () => {
    expect(daysBetween('2026-10-20', '2026-10-20')).toBe(0);
    expect(daysBetween('2026-10-30', '2026-11-02')).toBe(3);
    expect(daysBetween('2026-11-02', '2026-10-30')).toBe(-3);
    expect(dayOf(NOW)).toBe(TODAY);
  });
  it('pick the care tips of the day: the first two days, days 3 to 5, days 6 to 7', () => {
    expect([1, 2, 3, 5, 6, 7].map(careTipsFor)).toEqual([1, 1, 3, 3, 7, 7]);
  });
  it('the rhythm group follows the specialty', () => {
    expect(['ortho', 'aligner', 'endo', 'implant', 'surgery', 'perio', 'cosmetic', 'general'].map(rhythmGroupOf)).toEqual(['ortho', 'ortho', 'endo', 'implant', 'implant', 'perio', 'general', 'general']);
    expect(PATIENT_REMINDERS_DEFAULT.rhythm.ortho).toEqual({ every: 4, after: 5, on: true });
  });
});

describe("Today's visit and the next-visit card", () => {
  it('show the visit card until the day has passed, and the visit-day card only ON the day', () => {
    expect(names(facts({ visit: { date: '2026-11-17', time: '16:30' } }))).toEqual(expect.arrayContaining(['visit']));
    expect(names(facts({ visit: { date: '2026-11-17', time: '16:30' } }))).not.toContain('today');
    expect(names(facts({ visit: { date: TODAY, time: '16:30' } }))).toEqual(expect.arrayContaining(['visit', 'today']));
    expect(names(facts({ visit: { date: '2026-10-19' } }))).not.toContain('visit');
    expect(names(facts({ visit: null }))).not.toContain('visit');
  });

  it('start in the ask pane, remember a confirmed visit, and fall back to the plain card when the dentist has no key', () => {
    expect(decideCards(facts({ visit: { date: '2026-11-17' } }), env()).state.visit).toBe('ask');
    expect(decideCards(facts({ visit: { date: '2026-11-17' } }), env({ memory: { confirm: '2026-11-17' } })).state.visit).toBe('yes');
    expect(decideCards(facts({ visit: { date: '2026-11-17' } }), env({ memory: { confirm: '2026-11-10' } })).state.visit).toBe('ask');
    expect(decideCards(facts({ visit: { date: '2026-11-17' } }), env({ answers: false })).state.visit).toBe('plain');
    expect(decideCards(facts({ visit: { date: '2026-11-17' }, on: { confirm: false, checkin: true, late: true, finished: true, notify: true } }), env()).state.visit).toBe('plain');
  });
});

describe('the gentle note about a delay', () => {
  const last = (weeksAgo: number) => NOW - weeksAgo * 7 * DAY - 2 * 3_600_000;

  it('appears after the specialty\'s weeks of silence, with the number of weeks, never before', () => {
    expect(names(facts({ lastVisitAt: last(4) }))).not.toContain('late');
    const d = decideCards(facts({ lastVisitAt: last(5) }), env());
    expect(d.reveal).toContain('late');
    expect(d.weeks).toBe(5);
    expect(decideCards(facts({ lastVisitAt: last(8) }), env()).weeks).toBe(8);
  });

  it('stays away when a visit is booked, when the patient said "I already booked", when it is off, and when the treatment is finished', () => {
    expect(names(facts({ lastVisitAt: last(6), visit: { date: '2026-11-17' } }))).not.toContain('late');
    expect(names(facts({ lastVisitAt: last(6) }), env({ memory: { booked: last(6) } }))).not.toContain('late');
    expect(names(facts({ lastVisitAt: last(6), lateAfterWeeks: null }))).not.toContain('late');
    expect(names(facts({ lastVisitAt: last(6), finished: { at: last(6), months: 12, visits: 9, steps: 8, pair: true } }))).not.toContain('late');
    // a visit that has passed does not hold the note back
    expect(names(facts({ lastVisitAt: last(6), visit: { date: '2026-10-01' } }))).toContain('late');
  });
});

describe('care after surgery', () => {
  const at = (daysAgo: number) => NOW - daysAgo * DAY;

  it('shows on the days 1 to 7 after a tooth removal, an implant or a root canal, with the day and the tips of that day', () => {
    const f = (daysAgo: number) => facts({ aftercare: { kind: 'extraction', at: at(daysAgo) } });
    expect(names(f(-1))).not.toContain('care');
    const d1 = decideCards(f(0), env());
    expect(d1.reveal).toContain('care');
    expect(d1.careDay).toBe(1);
    expect(d1.careTips).toBe(1);
    expect(decideCards(f(3), env()).careDay).toBe(4);
    expect(decideCards(f(3), env()).careTips).toBe(3);
    expect(decideCards(f(6), env()).careTips).toBe(7);
    expect(names(f(7))).not.toContain('care');
  });

  it('opens already answered when the phone remembers the answer for this set of tips', () => {
    const f = facts({ aftercare: { kind: 'implant', at: at(0) } });
    expect(decideCards(f, env({ memory: { feel: { ref: 'd1', v: 'pain' } } })).state.care).toBe('pain');
    expect(decideCards(f, env({ memory: { feel: { ref: 'd3', v: 'pain' } } })).state.care).toBe('ask');
  });

  it('is off with the switch and without the dentist\'s key (nothing to answer with)', () => {
    expect(names(facts({ aftercare: { kind: 'rct', at: at(0) }, on: { confirm: true, checkin: false, late: true, finished: true, notify: true } }))).not.toContain('care');
    expect(names(facts({ aftercare: { kind: 'rct', at: at(0) } }), env({ answers: false }))).not.toContain('care');
  });

  it('takes the place of the gentle note and of the rating: the top of the page asks for one thing at a time', () => {
    const f = facts({ aftercare: { kind: 'extraction', at: at(0) }, lastVisitAt: at(0) });
    const list = names(f);
    expect(list).toContain('care');
    expect(list).not.toContain('rate');
    expect(list).not.toContain('late');
  });
});

describe('the visit rating', () => {
  const f = (agoDays: number) => facts({ lastVisitAt: NOW - agoDays * DAY });

  it('is asked in the three days after a visit, once', () => {
    expect(names(f(0))).toContain('rate');
    expect(names(f(3))).toContain('rate');
    expect(names(f(4))).not.toContain('rate');
    expect(names(f(1), env({ memory: { rating: { ref: String(NOW - DAY), v: 5 } } }))).not.toContain('rate');
    expect(names(f(1), env({ memory: { rating: { ref: '1', v: 5 } } }))).toContain('rate');
  });
  it('needs the answers to work and its switch', () => {
    expect(names(f(1), env({ answers: false }))).not.toContain('rate');
    expect(names(facts({ lastVisitAt: NOW - DAY, on: { confirm: false, checkin: true, late: true, finished: true, notify: true } }))).not.toContain('rate');
  });
});

describe('finished, next step and notifications', () => {
  const done = { at: NOW - 3 * DAY, months: 14, visits: 9, steps: 8, pair: true };

  it('celebrates a finished treatment (when the dentist wants it) and drops "your next step"', () => {
    const list = names(facts({ finished: done, next: null }));
    expect(list).toContain('done');
    expect(list).not.toContain('next');
    expect(names(facts({ finished: done, on: { confirm: true, checkin: true, late: true, finished: false, notify: true } }))).not.toContain('done');
    expect(names(facts({ next: 'wire' }))).toContain('next');
  });

  it('offers notifications in the pane that fits the phone, drops the card when it cannot work, and keeps "Not now" away for 30 days', () => {
    for (const s of ['ask', 'guide', 'on', 'blocked'] as const) expect(decideCards(facts(), env({ notify: s })).state.notify).toBe(s);
    expect(names(facts(), env({ notify: 'none' }))).not.toContain('notify');
    expect(names(facts({ on: { confirm: true, checkin: true, late: true, finished: true, notify: false } }))).not.toContain('notify');
    expect(names(facts(), env({ memory: { notNow: NOW - 5 * DAY } }))).not.toContain('notify');
    expect(names(facts(), env({ memory: { notNow: NOW - 40 * DAY } }))).toContain('notify');
    // someone who said "Not now" can still turn it off later when it is on
    expect(names(facts(), env({ notify: 'on', memory: { notNow: NOW - 5 * DAY } }))).toContain('notify');
  });
});

describe('the private rating is asked after EVERY visit, once per visit', () => {
  const visit = (n: number, ago = 1) => facts({ lastVisitAt: NOW - ago * DAY, visitNo: n });
  it('asks after visit 1, stays quiet once it was answered, and asks again after visit 2 (a new day with a ticked step)', () => {
    expect(names(visit(1))).toContain('rate');
    expect(names(visit(1), env({ memory: { rating: { ref: 'v1', v: 4 } } }))).not.toContain('rate');
    expect(names(visit(2), env({ memory: { rating: { ref: 'v1', v: 4 } } }))).toContain('rate');
    expect(names(visit(2), env({ memory: { rating: { ref: 'v2', v: 2 } } }))).not.toContain('rate');
    expect(names(visit(3), env({ memory: { rating: { ref: 'v2', v: 2 } } }))).toContain('rate');
  });
  it('an older page (no visit number) still asks once per last tick, as it always did', () => {
    const old = facts({ lastVisitAt: NOW - DAY });
    expect(names(old)).toContain('rate');
    expect(names(old, env({ memory: { rating: { ref: String(NOW - DAY), v: 5 } } }))).not.toContain('rate');
  });
  it('does not ask once the treatment is finished: the finished patient gets the celebration instead', () => {
    expect(names(facts({ lastVisitAt: NOW - DAY, visitNo: 3, finished: { at: NOW - DAY, months: 8, visits: 3, steps: 3, pair: true } }))).not.toContain('rate');
  });
});
