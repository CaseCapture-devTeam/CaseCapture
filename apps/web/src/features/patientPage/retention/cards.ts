import type { PageMemory } from './memory';
import { visitRefOf } from './visitRef';
import type { RetentionFacts } from './types';

/**
 * WHICH CARDS ARE DUE TODAY. Pure: the facts the dentist's device baked into the page, the patient's phone clock, what the phone remembers and what it can do. The page's parent calls it when the page opens;
 * a card that is not due stays hidden. A patient never sees more than the visit-day card and ONE other call to act (care after surgery, else a gentle note, else the visit rating), so the top of the
 * page stays calm; the notification card and "your next step" are not calls to act and sit under the progress.
 */

export type CardName = 'today' | 'visit' | 'late' | 'care' | 'rate' | 'notify' | 'done' | 'next';
export type NotifySupport = 'ask' | 'guide' | 'on' | 'blocked' | 'none';

export interface CardEnv {
  /** The patient's phone clock (ms). */
  now: number;
  /** The patient's own `YYYY-MM-DD` today (local time). */
  today: string;
  /** The page could get the dentist's public key: cards that need an answer can work. */
  answers: boolean;
  /** What notifications can do on this phone. */
  notify: NotifySupport;
  memory: PageMemory;
}

export interface Decision {
  reveal: CardName[];
  /** The pane each revealed card starts in. */
  state: Partial<Record<CardName, string>>;
  /** `{weeks}` of the gentle note. */
  weeks: number | null;
  /** Care after surgery: the day since the treatment (1 = the day itself) and the tips set that goes with it (1, 3 or 7). */
  careDay: number | null;
  careTips: 1 | 3 | 7 | null;
}

const MS_DAY = 86_400_000;
const WEEK = 7 * MS_DAY;

/** `YYYY-MM-DD` of a moment in the phone's own calendar. */
export function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Whole calendar days from `from` to `to` (both `YYYY-MM-DD`). */
export function daysBetween(from: string, to: string): number {
  const f = from.split('-').map(Number) as [number, number, number];
  const t = to.split('-').map(Number) as [number, number, number];
  return Math.round((Date.UTC(t[0], t[1] - 1, t[2]) - Date.UTC(f[0], f[1] - 1, f[2])) / MS_DAY);
}

/** The tips that go with day N after a treatment: the first two days, days 3 to 5, days 6 to 7. */
export const careTipsFor = (day: number): 1 | 3 | 7 => (day <= 2 ? 1 : day <= 5 ? 3 : 7);

export function decideCards(facts: RetentionFacts, env: CardEnv): Decision {
  const reveal: CardName[] = [];
  const state: Decision['state'] = {};
  let weeks: number | null = null;
  let careDay: number | null = null;
  let careTips: Decision['careTips'] = null;
  const { memory } = env;
  const finished = facts.finished !== null;

  // The visit: the card of the visit day, and the next-visit card until the day has passed.
  const visitDate = facts.visit?.date ?? null;
  const visitIn = visitDate ? daysBetween(env.today, visitDate) : null;
  if (visitDate !== null && visitIn !== null && visitIn >= 0) {
    reveal.push('visit');
    state.visit = env.answers && facts.on.confirm ? (memory.confirm === visitDate ? 'yes' : 'ask') : 'plain';
    if (visitIn === 0) reveal.push('today');
  }

  // One more call to act, by importance.
  const sinceLast = facts.lastVisitAt !== null ? env.now - facts.lastVisitAt : null;
  const sinceDays = facts.lastVisitAt !== null ? daysBetween(dayOf(facts.lastVisitAt), env.today) : null;
  let other: CardName | null = null;
  if (facts.aftercare && facts.on.checkin && env.answers) {
    const day = daysBetween(dayOf(facts.aftercare.at), env.today) + 1;
    if (day >= 1 && day <= 7) {
      other = 'care';
      careDay = day;
      careTips = careTipsFor(day);
      const ref = `d${careTips}`;
      state.care = memory.feel && memory.feel.ref === ref ? memory.feel.v : 'ask';
    }
  }
  if (!other && facts.lateAfterWeeks !== null && sinceLast !== null && !finished && (visitIn === null || visitIn < 0) && memory.booked !== facts.lastVisitAt) {
    const w = Math.floor(sinceLast / WEEK);
    if (w >= facts.lateAfterWeeks) {
      other = 'late';
      weeks = w;
    }
  }
  if (!other && facts.on.confirm && env.answers && !finished && sinceDays !== null && sinceDays >= 0 && sinceDays <= 3 && visitRefOf(facts) !== memory.rating?.ref) other = 'rate';
  if (other) reveal.push(other);

  if (facts.next !== null && !finished) reveal.push('next');
  if (finished && facts.on.finished) reveal.push('done');
  if (facts.on.notify && env.notify !== 'none' && !(memory.notNow && env.now - memory.notNow < 30 * MS_DAY && env.notify === 'ask')) {
    reveal.push('notify');
    state.notify = env.notify;
  }
  return { reveal, state, weeks, careDay, careTips };
}
