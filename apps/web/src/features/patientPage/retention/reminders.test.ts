import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATIENT_REMINDERS_DEFAULT, type PatientReminders, type PatientRhythmGroup } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { DUE_DAYS, dueReminders, inWindow, localDay, remindersTick, type DueInput } from './reminders';
import { PatientEngineLockedError } from './engine';
import { NotifyTooSoonError } from './api';
import { clearSentMemory, readSentMemory, writeSentMemory, SENT_MEMORY_KEY, type SentMemory } from './sentMemory';
import type { RetentionFacts } from './types';

const DAY = 86_400_000;
const at = (y: number, mo: number, d: number, h = 16, mi = 30): number => new Date(y, mo - 1, d, h, mi).getTime();
const NOW = at(2026, 11, 16); // Monday 16 November, 4:30 pm: inside the afternoon window (16:00 to 19:00)

const prefs = (over: Partial<PatientReminders> = {}): PatientReminders => ({ ...structuredClone(PATIENT_REMINDERS_DEFAULT), ...over });
const facts = (over: Partial<RetentionFacts> = {}, group: PatientRhythmGroup = 'ortho'): RetentionFacts => ({
  v: 1,
  specialty: group,
  group,
  clinic: 'Clinic',
  review: '',
  on: { confirm: true, checkin: true, late: true, finished: true, notify: true },
  visit: null,
  lastVisitAt: null,
  lateAfterWeeks: null,
  aftercare: null,
  finished: null,
  next: null,
  todayDo: { en: [], ar: [] },
  ...over,
});
const due = (f: RetentionFacts | null, over: Partial<DueInput> = {}) => dueReminders({ facts: f, prefs: prefs(), now: NOW, pageId: 'p1', memory: {}, ...over });

describe('the time window', () => {
  it('opens at the chosen hour and lasts three hours', () => {
    expect(inWindow(at(2026, 11, 16, 15, 59), 'afternoon')).toBe(false);
    expect(inWindow(at(2026, 11, 16, 16, 0), 'afternoon')).toBe(true);
    expect(inWindow(at(2026, 11, 16, 18, 59), 'afternoon')).toBe(true);
    expect(inWindow(at(2026, 11, 16, 19, 0), 'afternoon')).toBe(false);
    expect(inWindow(at(2026, 11, 16, 10, 0), 'morning')).toBe(true);
    expect(inWindow(at(2026, 11, 16, 19, 30), 'evening')).toBe(true);
    expect(inWindow(at(2026, 11, 16, 23, 0), 'evening')).toBe(false);
  });
  it('nothing is due outside it', () => {
    const f = facts({ visit: { date: '2026-11-17' } });
    expect(due(f, { now: at(2026, 11, 16, 9, 0) })).toEqual([]);
    expect(due(f, { now: at(2026, 11, 16, 10, 15), prefs: prefs({ time: 'morning' }) })).toHaveLength(1);
  });
});

describe('nothing without a switch or facts', () => {
  it('no facts, or the main switch off', () => {
    expect(due(null)).toEqual([]);
    expect(due(facts({ visit: { date: '2026-11-17' } }), { prefs: prefs({ on: false }) })).toEqual([]);
  });
});

describe('the day before a visit', () => {
  it('is due when the visit is tomorrow (device calendar), with a key per visit', () => {
    expect(due(facts({ visit: { date: '2026-11-17', time: '16:30' } }))).toEqual([{ kind: 'day_before', key: 'day_before:2026-11-17' }]);
  });
  it('is not due today, in two days, or when the switch is off', () => {
    expect(due(facts({ visit: { date: '2026-11-16' } }))).toEqual([]);
    expect(due(facts({ visit: { date: '2026-11-18' } }))).toEqual([]);
    expect(due(facts({ visit: { date: '2026-11-17' } }), { prefs: prefs({ msgs: { ...PATIENT_REMINDERS_DEFAULT.msgs, dayBefore: false } }) })).toEqual([]);
  });
  it('works across a month end', () => {
    expect(due(facts({ visit: { date: '2026-12-01' } }), { now: at(2026, 11, 30) })).toHaveLength(1);
  });
});

describe('the check-in after surgery', () => {
  const day = (n: number) => facts({ aftercare: { kind: 'extraction', at: at(2026, 11, 16 - n, 11, 0) } });
  it('is due on day 1, 3 and 7 and only then', () => {
    for (const n of [1, 3, 7]) expect(due(day(n)), `day ${n}`).toEqual([{ kind: 'aftercare', key: `aftercare:${localDay(at(2026, 11, 16 - n))}:d${n}` }]);
    for (const n of [0, 2, 4, 5, 6, 8]) expect(due(day(n)), `day ${n}`).toEqual([]);
  });
  it('follows its switch', () => {
    expect(due(day(1), { prefs: prefs({ msgs: { ...PATIENT_REMINDERS_DEFAULT.msgs, checkin: false } }) })).toEqual([]);
  });
});

describe('a gentle note when a visit is late', () => {
  const last = (weeks: number) => NOW - weeks * 7 * DAY;
  const late = (weeks: number, over: Partial<RetentionFacts> = {}, group: PatientRhythmGroup = 'ortho') => facts({ lateAfterWeeks: 5, lastVisitAt: last(weeks), ...over }, group);

  it('is not due before the silence is long enough', () => {
    expect(due(late(4.9))).toEqual([]);
  });
  it('is due after N weeks, again at 2N and 3N, and never a fourth time', () => {
    const f = late(5.1);
    expect(due(f)).toEqual([{ kind: 'late', key: `late:${f.lastVisitAt}:1` }]);
    expect(due(late(10.2))[0]!.key.endsWith(':2')).toBe(true);
    expect(due(late(15.2))[0]!.key.endsWith(':3')).toBe(true);
    // The third was sent: nothing more, however long the silence goes on.
    const sent3: SentMemory = { p1: { sent: { [`late:${late(40).lastVisitAt}:3`]: NOW - 30 * DAY } } };
    expect(due(late(40), { memory: sent3 })).toEqual([]);
  });
  it('does not send an earlier repetition after a later one was sent', () => {
    const f = late(11);
    const memory: SentMemory = { p1: { sent: { [`late:${f.lastVisitAt}:2`]: NOW - 10 * DAY } } };
    expect(due(f, { memory })).toEqual([]);
  });
  it('is not due when a visit is booked, when the specialty switch is off, or when the note is off', () => {
    expect(due(late(6, { visit: { date: '2026-12-01' } }))).toEqual([]);
    expect(due(late(6), { prefs: prefs({ rhythm: { ...PATIENT_REMINDERS_DEFAULT.rhythm, ortho: { every: 4, after: 5, on: false } } }) })).toEqual([]);
    expect(due(late(6), { prefs: prefs({ msgs: { ...PATIENT_REMINDERS_DEFAULT.msgs, late: false } }) })).toEqual([]);
    expect(due(late(6, { lateAfterWeeks: null }))).toEqual([]);
    expect(due(late(6, { lastVisitAt: null }))).toEqual([]);
  });
  it.each([
    ['ortho', 5],
    ['endo', 2],
    ['implant', 4],
    ['perio', 14],
  ] as const)('uses the rhythm of %s (after %i weeks)', (group, after) => {
    expect(due(facts({ lateAfterWeeks: after, lastVisitAt: NOW - (after + 0.2) * 7 * DAY }, group))).toHaveLength(1);
    expect(due(facts({ lateAfterWeeks: after, lastVisitAt: NOW - (after - 0.5) * 7 * DAY }, group))).toEqual([]);
  });
  it('general dentistry is off by default, but works once the dentist switches it on', () => {
    const f = facts({ lateAfterWeeks: 30, lastVisitAt: NOW - 31 * 7 * DAY }, 'general');
    expect(due(f)).toEqual([]);
    expect(due(f, { prefs: prefs({ rhythm: { ...PATIENT_REMINDERS_DEFAULT.rhythm, general: { every: 26, after: 30, on: true } } }) })).toHaveLength(1);
  });
});

describe('finished treatment and the six-month call-back', () => {
  const fin = (at0: number) => facts({ finished: { at: at0, months: 8, visits: 20, steps: 12, pair: true } });
  it('celebrates within two days of the last step', () => {
    expect(due(fin(NOW - 6 * 3600_000))).toEqual([{ kind: 'finished', key: `finished:${NOW - 6 * 3600_000}` }]);
    expect(due(fin(NOW - (DUE_DAYS * DAY - 1000)))).toHaveLength(1);
    expect(due(fin(NOW - (DUE_DAYS * DAY + 1000)))).toEqual([]);
  });
  it('calls the patient back six months later, for two days', () => {
    const done = at(2026, 5, 16, 12, 0);
    expect(due(fin(done))[0]?.kind).toBe('recall');
    expect(due(fin(done + DAY))).toEqual([]); // 5 months and 29 days: not yet
    expect(due(fin(at(2026, 5, 10)), {})).toEqual([]); // a month past the mark: the two days are over
  });
  it('follows the finished switch', () => {
    expect(due(fin(NOW - 3600_000), { prefs: prefs({ msgs: { ...PATIENT_REMINDERS_DEFAULT.msgs, finished: false } }) })).toEqual([]);
  });
});

describe('once a week, and never the same one twice', () => {
  const f = facts({ visit: { date: '2026-11-17' } });
  it('a page that was told within 7 days gets nothing', () => {
    expect(due(f, { memory: { p1: { sent: { x: NOW - 6 * DAY } } } })).toEqual([]);
    expect(due(f, { memory: { p1: { sent: { x: NOW - 8 * DAY } } } })).toHaveLength(1);
  });
  it('another page\'s memory does not count', () => {
    expect(due(f, { memory: { other: { sent: { x: NOW - DAY } } } })).toHaveLength(1);
  });
  it('a reminder that was sent is not due again', () => {
    expect(due(f, { memory: { p1: { sent: { 'day_before:2026-11-17': NOW - 8 * DAY } } } })).toEqual([]);
  });
  it('only the most important reminder comes back: a visit tomorrow before a check-in', () => {
    const both = facts({ visit: { date: '2026-11-17' }, aftercare: { kind: 'implant', at: at(2026, 11, 15, 11, 0) } });
    expect(due(both).map((d) => d.kind)).toEqual(['day_before']);
  });
});

describe('the check-ins after surgery are not held back by the weekly rule', () => {
  const key = (n: number) => `aftercare:${localDay(at(2026, 11, 16 - n))}:d${n}`;
  const onDay = (n: number) => facts({ aftercare: { kind: 'implant', at: at(2026, 11, 16 - n, 11, 0) } });
  it('day 3 and day 7 go out although the day-1 check-in was sent two days ago', () => {
    expect(due(onDay(3), { memory: { p1: { sent: { [key(1)]: NOW - 2 * DAY } } } })).toEqual([{ kind: 'aftercare', key: key(3) }]);
    expect(due(onDay(7), { memory: { p1: { sent: { [key(1)]: NOW - 6 * DAY, [key(3)]: NOW - 4 * DAY } } } })).toEqual([{ kind: 'aftercare', key: key(7) }]);
  });
  it('but never more than three in a week, and the same one is never sent twice', () => {
    const three = { 'aftercare:x:d1': NOW - 5 * DAY, 'aftercare:x:d3': NOW - 3 * DAY, 'aftercare:x:d4': NOW - DAY };
    expect(due(onDay(7), { memory: { p1: { sent: three } } })).toEqual([]);
    expect(due(onDay(3), { memory: { p1: { sent: { [key(3)]: NOW - 6 * 3_600_000 } } } })).toEqual([]);
  });
  it('a check-in does not let another kind of reminder through, and an earlier note of another kind does not stop a check-in', () => {
    const visit = facts({ visit: { date: '2026-11-17' }, aftercare: { kind: 'implant', at: at(2026, 11, 13, 11, 0) } });
    // a check-in was sent two days ago: the visit reminder is still ONE a week of its own, so it is not blocked by it
    expect(due(visit, { memory: { p1: { sent: { [key(1)]: NOW - 2 * DAY } } } })).toEqual([{ kind: 'day_before', key: 'day_before:2026-11-17' }]);
    // but a visit reminder sent 3 days ago blocks the next visit/finished/late note, not the check-in
    const mem = { p1: { sent: { 'day_before:2026-11-13': NOW - 3 * DAY } } };
    expect(due(visit, { memory: mem }).map((d) => d.kind)).toEqual(['aftercare']);
    expect(due(facts({ visit: { date: '2026-11-17' } }), { memory: mem })).toEqual([]);
  });
});

/* ------------------------------------------------ the tick ------------------------------------------------ */

const caseOf = (pageId: string): CaseRecord => ({ id: `c-${pageId}`, patientPage: { id: pageId } } as unknown as CaseRecord);

function harness(over: Partial<Parameters<typeof remindersTick>[0]> = {}) {
  let mem: SentMemory = {};
  const notify = vi.fn(async () => ({ sent: 1 }));
  const deps = {
    now: () => NOW,
    online: () => true,
    prefs: () => prefs(),
    cases: async () => [caseOf('pageAAAAAAAAAAAA')],
    factsOf: () => facts({ visit: { date: '2026-11-17' } }),
    loadEngine: async () => undefined,
    notify,
    readMemory: () => mem,
    writeMemory: (m: SentMemory) => {
      mem = structuredClone(m);
    },
    ...over,
  };
  return { deps, notify, mem: () => mem, setMem: (m: SentMemory) => (mem = m) };
}

describe('remindersTick', () => {
  it('tells the page once and remembers it', async () => {
    const h = harness();
    expect(await remindersTick(h.deps)).toBe(1);
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.notify).toHaveBeenCalledWith('pageAAAAAAAAAAAA', 'reminder');
    expect(h.mem().pageAAAAAAAAAAAA!.sent).toEqual({ 'day_before:2026-11-17': NOW });
    // A second look the same day does nothing (and it is not even tried).
    expect(await remindersTick(h.deps)).toBe(0);
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  it('tells the server the KIND (aftercare for a check-in, reminder for anything else) and nothing about the patient', async () => {
    const h = harness({ factsOf: () => facts({ aftercare: { kind: 'implant', at: at(2026, 11, 13, 11, 0) } }) });
    expect(await remindersTick(h.deps)).toBe(1);
    expect(h.notify).toHaveBeenCalledWith('pageAAAAAAAAAAAA', 'aftercare');
  });

  it('does nothing when reminders are off, offline or outside the window', async () => {
    const off = harness({ prefs: () => prefs({ on: false }) });
    await remindersTick(off.deps);
    const offline = harness({ online: () => false });
    await remindersTick(offline.deps);
    const early = harness({ now: () => at(2026, 11, 16, 8, 0) });
    await remindersTick(early.deps);
    expect(off.notify).not.toHaveBeenCalled();
    expect(offline.notify).not.toHaveBeenCalled();
    expect(early.notify).not.toHaveBeenCalled();
  });

  it('does not call the server when nothing is due', async () => {
    const h = harness({ factsOf: () => facts() });
    expect(await remindersTick(h.deps)).toBe(0);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('answered "nobody turned notifications on": not remembered as sent, but tried only once that day', async () => {
    const h = harness({ notify: vi.fn(async () => ({ sent: 0 })) });
    expect(await remindersTick(h.deps)).toBe(0);
    expect(h.mem().pageAAAAAAAAAAAA!.sent).toEqual({});
    expect(h.mem().pageAAAAAAAAAAAA!.tried).toBe(localDay(NOW));
    await remindersTick(h.deps);
    expect(h.deps.notify).toHaveBeenCalledTimes(1);
  });

  it('answered "too soon": remembered as sent, so it is not tried again this week', async () => {
    const h = harness({ notify: vi.fn(async () => Promise.reject(new NotifyTooSoonError())) });
    expect(await remindersTick(h.deps)).toBe(0);
    expect(h.mem().pageAAAAAAAAAAAA!.sent).toEqual({ 'day_before:2026-11-17': NOW });
  });

  it('never throws: a failing server, failing facts, a failing case list', async () => {
    const broken = harness({ notify: vi.fn(async () => Promise.reject(new Error('boom'))) });
    await expect(remindersTick(broken.deps)).resolves.toBe(0);
    expect(broken.mem().pageAAAAAAAAAAAA!.sent).toEqual({});
    const badFacts = harness({ factsOf: () => { throw new Error('bad'); } });
    await expect(remindersTick(badFacts.deps)).resolves.toBe(0);
    const badCases = harness({ cases: async () => Promise.reject(new Error('db')) });
    await expect(remindersTick(badCases.deps)).resolves.toBe(0);
  });

  it('the patient engine: pages with a free place are reminded, a page with none is left alone (nothing asked of the server, nothing remembered), and a used page tells the count', async () => {
    const used: string[] = [];
    const h = harness({
      cases: async () => [caseOf('pageAAAAAAAAAAAA'), caseOf('pageBBBBBBBBBBBB')],
      engineAllows: (id: string) => id === 'pageAAAAAAAAAAAA',
      engineUsed: (id: string) => void used.push(id),
    });
    expect(await remindersTick(h.deps)).toBe(1);
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.notify).toHaveBeenCalledWith('pageAAAAAAAAAAAA', 'reminder');
    expect(h.mem().pageBBBBBBBBBBBB).toBeUndefined();
    expect(used).toEqual(['pageAAAAAAAAAAAA']);
  });

  it('a server that says the free cases are used (another device took the last one) changes nothing on this device and is not remembered as sent', async () => {
    const h = harness({ notify: vi.fn(async () => Promise.reject(new PatientEngineLockedError())) });
    expect(await remindersTick(h.deps)).toBe(0);
    expect(h.mem().pageAAAAAAAAAAAA!.sent).toEqual({});
  });

  it('forgets pages that are gone and handles several pages', async () => {
    const h = harness({ cases: async () => [caseOf('pageAAAAAAAAAAAA'), caseOf('pageBBBBBBBBBBBB')] });
    h.setMem({ goneGGGGGGGGGGG: { sent: { a: 1 } } });
    expect(await remindersTick(h.deps)).toBe(2);
    expect(Object.keys(h.mem()).sort()).toEqual(['pageAAAAAAAAAAAA', 'pageBBBBBBBBBBBB']);
  });
});

describe('the memory on the device', () => {
  beforeEach(() => clearSentMemory());
  afterEach(() => vi.restoreAllMocks());

  it('is kept in localStorage and read back, dropping what is damaged', () => {
    writeSentMemory({ p1: { sent: { a: 5 }, tried: '2026-11-16' } });
    expect(readSentMemory()).toEqual({ p1: { sent: { a: 5 }, tried: '2026-11-16' } });
    localStorage.setItem(SENT_MEMORY_KEY, JSON.stringify({ p1: { sent: { a: 'x', b: 2 } }, p2: 'no', p3: { sent: {}, tried: 'yesterday' } }));
    expect(readSentMemory()).toEqual({ p1: { sent: { b: 2 } }, p3: { sent: {} } });
    localStorage.setItem(SENT_MEMORY_KEY, '{not json');
    expect(readSentMemory()).toEqual({ p3: { sent: {} }, p1: { sent: { b: 2 } } });
  });

  it('works with storage missing', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    writeSentMemory({ p9: { sent: { k: 1 } } });
    expect(readSentMemory()).toEqual({ p9: { sent: { k: 1 } } });
  });
});

describe('dates: calendar weeks and bad times', () => {
  it('the gentle "late" note counts CALENDAR weeks since the last visit, not 7 x 24 hours (a clock change does not move it by a day)', () => {
    const f = (lastVisitAt: number) => facts({ lastVisitAt, lateAfterWeeks: 2 });
    // 14 calendar days later at the same time is a full two weeks, also over the clock change of 1 Nov (US) / 25 Oct (Europe) / 29 Oct (Cairo)
    expect(due(f(at(2026, 11, 2)), { now: at(2026, 11, 16) }).map((d) => d.kind)).toEqual(['late']);
    expect(due(f(at(2026, 10, 19)), { now: at(2026, 11, 2) }).map((d) => d.kind)).toEqual(['late']);
    // one day short of two weeks is not due
    expect(due(f(at(2026, 11, 3)), { now: at(2026, 11, 16) })).toEqual([]);
  });
  it('a time that is not real (0, NaN) makes nothing due and never throws', () => {
    for (const bad of [0, 1, Number.NaN]) {
      expect(() => due(facts({ aftercare: { at: bad, kind: 'extraction' } as never }))).not.toThrow();
      expect(due(facts({ aftercare: { at: bad, kind: 'extraction' } as never }))).toEqual([]);
      expect(due(facts({ finished: { at: bad, months: 3, visits: 4, steps: 5, pair: false } }))).toEqual([]);
      expect(due(facts({ lastVisitAt: bad, lateAfterWeeks: 2 }))).toEqual([]);
    }
  });
});
