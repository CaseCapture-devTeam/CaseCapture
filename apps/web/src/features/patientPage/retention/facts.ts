import { rhythmGroupOf, type PatientReminders } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { getSpecialty } from '@/app/stores';
import { deriveJourney, toDateInput, visitDate, visitTime, type CareChoice, type JourneyView } from '@/features/cases/journey';
import type { Specialty } from '@/features/specialties/catalog';
import { AFTERCARE_KINDS, type AftercareKind, type RetentionFacts } from './types';
import { aftercareKindOf, stepKindOf } from './stepKinds';

/**
 * Work out `RetentionFacts` (see types.ts) from a case: on the dentist's device, from the case itself, with no clock of its own except the date a past visit is dropped by (`today`).
 * Two builds of an unchanged case give the same facts. A dentist who switched "Patient reminders" off gets none (`null`), and then the page is exactly the page it was before this feature.
 */

export interface FactsInput {
  c: Pick<CaseRecord, 'specialty' | 'beforeIds' | 'afterIds' | 'createdAt'>;
  /** The journey of the case (`deriveJourney`). */
  view: JourneyView;
  prefs: PatientReminders;
  clinic: string;
  /** Today, `YYYY-MM-DD` (a next visit before it is dropped). */
  today: string;
  /** The dentist is on Pro: only then are the Google and Facebook review buttons offered to the patient (no review gating: every patient who finishes sees them). */
  pro?: boolean;
  /** The case may use the patient engine (phone notifications, check-ins after a surgery, review buttons). False = those are left out of the page; the private rating is still asked. Default true. */
  engine?: boolean;
  /** A before and an after picture are on the page. */
  pair?: boolean;
  /** The page's own lines (one language): the step that is "now" and what follows it in its stage, in the words the patient reads. Left out = nothing is listed for the visit. */
  todayLines?: { lang: 'en' | 'ar'; lines: string[]; nowChip: string | null; nowText: string | null };
}

/** Whole calendar months from one moment to another on the device calendar (a month is a month, not 30.4 days). */
function calendarMonthsBetween(from: number, to: number): number {
  const a = new Date(from);
  const b = new Date(to);
  return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) - (b.getDate() < a.getDate() ? 1 : 0);
}

/** The dates (ms) of every step that was ticked done and has a date, with its stage's steps' words. */
function doneSteps(view: JourneyView): Array<{ at: number; chip: string; text: string; care?: CareChoice }> {
  const out: Array<{ at: number; chip: string; text: string; care?: CareChoice }> = [];
  for (const s of view.stages) for (const st of s.steps) if (st.status === 'done' && st.doneAt !== null) out.push({ at: st.doneAt, chip: st.key, text: st.text, ...(st.care ? { care: st.care } : {}) });
  return out;
}

/** The days (`YYYY-MM-DD`, oldest first) a step was ticked on: every one of them was a visit, and the patient is asked about each one. */
export function visitDaysOf(view: JourneyView): string[] {
  return [...new Set(doneSteps(view).map((d) => toDateInput(d.at)))].sort();
}

/** When the last step of a FINISHED plan was ticked (ms), or null when the plan is not finished (or has no step). */
export function finishedAtOf(view: JourneyView): number | null {
  if (!view.complete || view.stepsTotal <= 0) return null;
  const dated = doneSteps(view);
  return dated.length ? Math.max(...dated.map((d) => d.at)) : null;
}

export function buildFacts(i: FactsInput): RetentionFacts | null {
  const { prefs, view } = i;
  if (!prefs.on) return null;
  const group = rhythmGroupOf(i.c.specialty);
  const dated = doneSteps(view);
  const lastVisitAt = dated.length ? Math.max(...dated.map((d) => d.at)) : null;
  // The number of the visit the last tick belongs to = how many different days a step was ticked on. Two steps ticked on one day are ONE visit, so the patient is asked once.
  const visitNo = dated.length ? new Set(dated.map((d) => toDateInput(d.at))).size : null;

  // The latest ticked step that needs care at home.
  let aftercare: RetentionFacts['aftercare'] = null;
  for (const d of dated) {
    // What the dentist said wins ("None" = no care after this step); otherwise the step's words are read.
    const kind = d.care === 'none' ? null : (d.care ?? aftercareKindOf(d.chip, d.text));
    if (kind && (!aftercare || d.at > aftercare.at)) aftercare = { kind, at: d.at };
  }

  const date = visitDate(view.nextVisit);
  const visit = date && date >= i.today ? { date, ...(visitTime(view.nextVisit) ? { time: visitTime(view.nextVisit)! } : {}) } : null;

  let finished: RetentionFacts['finished'] = null;
  if (view.complete && view.stepsTotal > 0) {
    const days = new Set(dated.map((d) => toDateInput(d.at)));
    const first = Math.min(i.c.createdAt || Infinity, ...dated.map((d) => d.at));
    const last = lastVisitAt ?? 0;
    const months = last && Number.isFinite(first) ? Math.max(1, calendarMonthsBetween(first, last)) : 0;
    finished = { at: last, months, visits: days.size, steps: view.stepsTotal, pair: !!i.pair };
  }

  const nowChip = i.todayLines?.nowChip ?? null;
  const nowText = i.todayLines?.nowText ?? view.next?.text ?? null;
  const next = nowChip !== null || nowText !== null ? stepKindOf(nowChip, nowText) : null;
  const empty: string[] = [];
  const tl = i.todayLines;
  return {
    v: 1,
    specialty: i.c.specialty,
    group,
    clinic: i.clinic.slice(0, 80),
    review: i.pro ? prefs.review : '',
    reviewFb: i.pro ? (prefs.reviewFb ?? '') : '',
    visitNo,
    on: { confirm: prefs.msgs.confirm, checkin: prefs.msgs.checkin && i.engine !== false, late: prefs.msgs.late, finished: prefs.msgs.finished, notify: i.engine !== false },
    visit,
    lastVisitAt,
    lateAfterWeeks: prefs.rhythm[group].on && prefs.msgs.late ? prefs.rhythm[group].after : null,
    aftercare,
    finished,
    next,
    todayDo: { en: tl?.lang === 'en' ? tl.lines.slice(0, 3) : empty, ar: tl?.lang === 'ar' ? tl.lines.slice(0, 3) : empty },
  };
}

/** The facts of a case for the reminders engine (no page words: `todayDo` is empty, `next` comes from the journey). Null when reminders are off. */
export function factsOfCase(c: CaseRecord, prefs: PatientReminders, sp?: Pick<Specialty, 'steps'>): RetentionFacts | null {
  if (!prefs.on) return null;
  const view = deriveJourney(c, sp ?? getSpecialty(c.specialty));
  return buildFacts({ c, view, prefs, clinic: '', today: toDateInput(Date.now()), pair: c.beforeIds.length > 0 && c.afterIds.length > 0 });
}

/** The page's two languages' facts are one thing: merge what each language added (the visit's lines in its own words). */
export function mergeFacts(en: RetentionFacts | undefined, ar: RetentionFacts | undefined): RetentionFacts | undefined {
  if (!en || !ar) return en ?? ar;
  return { ...en, todayDo: { en: en.todayDo.en, ar: ar.todayDo.ar } };
}

export const isAftercareKind = (v: unknown): v is AftercareKind => (AFTERCARE_KINDS as readonly unknown[]).includes(v);
