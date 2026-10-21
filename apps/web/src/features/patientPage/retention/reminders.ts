import { isRealTime } from '@casecapture/shared';
import { PATIENT_AFTERCARE_PER_WEEK, PATIENT_NOTIFY_INTERVAL_MS, PATIENT_REMINDER_HOUR, type PatientNotifyKind, type PatientNotifyResponse, type PatientReminders } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { db } from '@/storage/db';
import { isLive } from '@/features/patientPage/model';
import { engineNow, usePatientEngine, PatientEngineLockedError } from './engine';
import { factsOfCase } from './facts';
import { NotifyTooSoonError, notifyPage } from './api';
import { readSentMemory, writeSentMemory, type PageSent, type SentMemory } from './sentMemory';
import type { RetentionFacts } from './types';

/**
 * THE REMINDERS ENGINE. Everything is decided on the DENTIST's device (the server never knows what a patient's case holds): "is a reminder due for this page right now?" and, when it is, one
 * call to the server that buzzes the patient's phone with the neutral words "News about your treatment". What the patient then sees is on the page itself.
 *
 * The rules (a page gets at most ONE reminder per 7 days, and only inside the part of the day the dentist chose; the check-ins after a surgery are the one exception: up to 3 of them in a week, on top):
 *  - day_before : the visit is tomorrow (device calendar);
 *  - aftercare  : day 1, 3 or 7 after the last step that needs care at home;
 *  - finished   : the treatment was finished in the last 2 days;
 *  - late       : a step was ticked at least `after` weeks ago and no visit is booked; again at 2x and 3x `after` (3 times at most);
 *  - recall     : six months after the treatment was finished (for 2 days).
 */

export type ReminderKind = 'day_before' | 'aftercare' | 'late' | 'finished' | 'recall';
const isAftercareKey = (key: string): boolean => key.startsWith('aftercare:');

export interface Due {
  key: string;
  kind: ReminderKind;
}

export interface DueInput {
  facts: RetentionFacts | null;
  prefs: PatientReminders;
  /** Now, in ms. */
  now: number;
  /** The page the facts belong to (the key of its entry in `memory`). */
  pageId: string;
  memory: SentMemory;
}

const DAY = 86_400_000;
/** A reminder goes out from the chosen hour until this many hours later. */
export const WINDOW_HOURS = 3;
/** The "late" note is sent at most this many times for one silence. */
export const LATE_MAX_REPEATS = 3;
/** The "finished" celebration (and the six-month call-back) is due for this many days. */
export const DUE_DAYS = 2;
export const RECALL_MONTHS = 6;

const pad = (n: number): string => String(n).padStart(2, '0');
/** The device's calendar day of a time: `YYYY-MM-DD`. */
export function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** A `YYYY-MM-DD` as a day number (two days can then be subtracted with no clock or time zone in the way). */
function dayNumber(day: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  return Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY);
}
/** Whole calendar days from `fromMs` to `toMs` (device calendar). */
const daysBetween = (fromMs: number, toMs: number): number => dayNumber(localDay(toMs))! - dayNumber(localDay(fromMs))!;

/** Is `now` inside the part of the day the dentist chose (the chosen hour and the next two)? */
export function inWindow(now: number, time: PatientReminders['time']): boolean {
  const hour = new Date(now).getHours();
  const start = PATIENT_REMINDER_HOUR[time];
  return hour >= start && hour < start + WINDOW_HOURS;
}

/** The reminders that are due for one page now: at most one (the most important), as a list. */
export function dueReminders(input: DueInput): Due[] {
  const { facts, prefs, now } = input;
  if (!prefs.on || !facts) return [];
  if (!inWindow(now, prefs.time)) return [];
  const page: PageSent = input.memory[input.pageId] ?? { sent: {} };
  // One reminder per patient per week, except the check-ins after a surgery (day 1, 3, 7): they have their own allowance of three a week (the server keeps the same rule).
  const recent = Object.entries(page.sent).filter(([, at]) => now - at < PATIENT_NOTIFY_INTERVAL_MS);
  const weekUsed = recent.some(([k]) => !isAftercareKey(k));
  const aftercareLeft = recent.filter(([k]) => isAftercareKey(k)).length < PATIENT_AFTERCARE_PER_WEEK;
  if (weekUsed && !aftercareLeft) return [];
  const fresh = (key: string): boolean => !(key in page.sent);
  const today = dayNumber(localDay(now))!;
  const out: Due[] = [];

  if (!weekUsed && prefs.msgs.dayBefore && facts.visit) {
    const visit = dayNumber(facts.visit.date);
    const key = `day_before:${facts.visit.date}`;
    if (visit !== null && visit - 1 === today && fresh(key)) out.push({ kind: 'day_before', key });
  }

  if (aftercareLeft && prefs.msgs.checkin && facts.aftercare && isRealTime(facts.aftercare.at)) {
    const day = daysBetween(facts.aftercare.at, now);
    const key = `aftercare:${localDay(facts.aftercare.at)}:d${day}`;
    if ((day === 1 || day === 3 || day === 7) && fresh(key)) out.push({ kind: 'aftercare', key });
  }

  if (!weekUsed && prefs.msgs.finished && facts.finished && isRealTime(facts.finished.at)) {
    const age = now - facts.finished.at;
    const key = `finished:${facts.finished.at}`;
    if (age >= 0 && age < DUE_DAYS * DAY && fresh(key)) out.push({ kind: 'finished', key });
    const mark = new Date(facts.finished.at);
    mark.setMonth(mark.getMonth() + RECALL_MONTHS);
    const since = now - mark.getTime();
    const recallKey = `recall:${facts.finished.at}`;
    if (since >= 0 && since < DUE_DAYS * DAY && fresh(recallKey)) out.push({ kind: 'recall', key: recallKey });
  }

  if (!weekUsed && prefs.msgs.late && facts.lateAfterWeeks !== null && prefs.rhythm[facts.group].on && facts.lastVisitAt !== null && isRealTime(facts.lastVisitAt) && facts.visit === null) {
    const after = facts.lateAfterWeeks;
    const rep = after >= 1 ? Math.min(LATE_MAX_REPEATS, Math.floor(daysBetween(facts.lastVisitAt, now) / 7 / after)) : 0;
    if (rep >= 1) {
      const prefix = `late:${facts.lastVisitAt}:`;
      const already = Object.keys(page.sent).some((k) => k.startsWith(prefix) && Number(k.slice(prefix.length)) >= rep);
      if (!already) out.push({ kind: 'late', key: `${prefix}${rep}` });
    }
  }

  // The most important first: a visit tomorrow, the check-in, the celebration, a gentle note, the six-month call-back.
  const rank: Record<ReminderKind, number> = { day_before: 0, aftercare: 1, finished: 2, late: 3, recall: 4 };
  out.sort((a, b) => rank[a.kind] - rank[b.kind]);
  return out.slice(0, 1);
}

/* ------------------------------------------------ the tick ------------------------------------------------ */

/** Everything the tick touches outside itself, so the tests can stand in for the app. */
export interface TickDeps {
  now: () => number;
  online: () => boolean;
  prefs: () => PatientReminders;
  /** The cases that hold a live patient page on this device. */
  cases: () => Promise<CaseRecord[]>;
  factsOf: (c: CaseRecord, prefs: PatientReminders) => RetentionFacts | null;
  notify: (pageId: string, kind: PatientNotifyKind) => Promise<PatientNotifyResponse>;
  /** Ask the server where the dentist stands with the free cases (quietly, at most now and then), so `engineAllows` knows. */
  loadEngine: () => Promise<void>;
  /** May this page use the patient engine (Pro, a page that already used it, or a free case left)? A page that may not is left alone: nothing is asked of the server and nothing is remembered. */
  engineAllows: (pageId: string) => boolean;
  /** The page used the engine (the server sent its news): remember it for the free-cases count. */
  engineUsed: (pageId: string) => void;
  readMemory: () => SentMemory;
  writeMemory: (m: SentMemory) => void;
}

async function realDeps(): Promise<TickDeps> {
  const { useSettings } = await import('@/app/stores');
  return {
    now: () => Date.now(),
    online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
    prefs: () => useSettings.getState().patientReminders,
    cases: async () => {
      const now = Date.now();
      return db.cases.filter((c) => !!c.patientPage && !c.deletedAt && isLive(c.patientPage, now)).toArray();
    },
    factsOf: (c, prefs) => factsOfCase(c, prefs),
    notify: notifyPage,
    loadEngine: () => usePatientEngine.getState().load(5 * 60_000),
    engineAllows: (pageId) => engineNow().allows(pageId),
    engineUsed: (pageId) => usePatientEngine.getState().note(pageId),
    readMemory: readSentMemory,
    writeMemory: writeSentMemory,
  };
}

/**
 * Look at every case that has a live patient page on this device and, for each page with a reminder due, tell the server to buzz the patient's phone. Never throws. A page is tried at most once a
 * day; what was sent is remembered when the server answered that phones were told (`sent > 0`) or that a reminder already went out this week (`notify_too_soon`). Returns the number of pages told.
 */
export async function remindersTick(override: Partial<TickDeps> = {}): Promise<number> {
  try {
    const d: TickDeps = { ...(await realDeps()), ...override };
    const prefs = d.prefs();
    if (!prefs.on || !d.online()) return 0;
    const now = d.now();
    if (!inWindow(now, prefs.time)) return 0;
    const cases = await d.cases();
    await d.loadEngine().catch(() => undefined);
    const memory = d.readMemory();
    const today = localDay(now);
    const livePages = new Set<string>();
    let told = 0;
    let changed = false;
    for (const c of cases) {
      const page = c.patientPage;
      if (!page) continue;
      livePages.add(page.id);
      const entry: PageSent = memory[page.id] ?? { sent: {} };
      if (entry.tried === today) continue;
      // Reminders are the patient engine: free for a few cases, Pro after that.
      if (!d.engineAllows(page.id)) continue;
      let due: Due | undefined;
      try {
        due = dueReminders({ facts: d.factsOf(c, prefs), prefs, now, pageId: page.id, memory })[0];
      } catch {
        due = undefined;
      }
      if (!due) continue;
      // One try per page per day, whatever the answer.
      memory[page.id] = { ...entry, tried: today };
      changed = true;
      try {
        const res = await d.notify(page.id, due.kind === 'aftercare' ? 'aftercare' : 'reminder');
        if (res.sent > 0) {
          memory[page.id] = { sent: { ...entry.sent, [due.key]: now }, tried: today };
          told++;
          d.engineUsed(page.id);
        }
      } catch (e) {
        if (e instanceof NotifyTooSoonError) memory[page.id] = { sent: { ...entry.sent, [due.key]: now }, tried: today };
        // The server says the free cases are used (another device took the last one): look again, so every screen shows the locked state.
        if (e instanceof PatientEngineLockedError) void usePatientEngine.getState().load();
      }
    }
    // Pages that are gone (stopped, ended, deleted) leave the memory.
    for (const id of Object.keys(memory)) {
      if (!livePages.has(id)) {
        delete memory[id];
        changed = true;
      }
    }
    if (changed) d.writeMemory(memory);
    return told;
  } catch {
    return 0;
  }
}
