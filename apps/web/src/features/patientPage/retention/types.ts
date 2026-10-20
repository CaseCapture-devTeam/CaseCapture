import type { PatientRhythmGroup } from '@casecapture/shared';

/**
 * WHAT THE PATIENT PAGE KNOWS ABOUT "BRINGING THE PATIENT BACK". Worked out on the DENTIST's device (`facts.ts`), baked into the encrypted page (a `<meta name="cc-retention">` the page's parent reads
 * after it has decrypted it) and read again by the reminders engine (`reminders.ts`). It holds no name, no tooth, no photo and no date a patient could not already read on the page; the server never sees it.
 *
 * Nothing in here depends on "now": two builds of an unchanged case give the same facts (the page's fingerprint must stay equal). The patient's phone decides what is due TODAY (`cards.ts`).
 */
export interface RetentionFacts {
  v: 1;
  /** The case's specialty id and the rhythm group it belongs to. */
  specialty: string;
  group: PatientRhythmGroup;
  /** The clinic's name, only for the patient's phone (the notification title and the Home Screen name). */
  clinic: string;
  /** The dentist's ACCOUNT public key (SPKI, base64url) the page locks answers with; null = this device has no account lock (the page then shows no card that needs an answer). */
  owner: string | null;
  /** The clinic's Google review link (https), or ''. */
  review: string;
  /** The messages the dentist switched on (Settings -> Patient reminders). `notify` = the "Notify me" card is offered. */
  on: { confirm: boolean; checkin: boolean; late: boolean; finished: boolean; notify: boolean };
  /** The next visit, as the dentist typed it: a date (`YYYY-MM-DD`) and an optional time (`HH:MM`). Null = none (or already past when the page was built). */
  visit: { date: string; time?: string } | null;
  /** When the last step of the case was ticked done (ms); null when none was. */
  lastVisitAt: number | null;
  /** After how many weeks of silence the page says its gentle note (the specialty's rhythm `after`); null = the note is off for this specialty (or by the switch). */
  lateAfterWeeks: number | null;
  /** The latest step that needs care at home, and when it was ticked (ms). */
  aftercare: { kind: AftercareKind; at: number } | null;
  /** The treatment is finished (every step of the plan is done). `months` since the first record, `visits` = the days a step was ticked on, `steps` the number of steps; `pair` = a before and an after picture are on the page. */
  finished: { at: number; months: number; visits: number; steps: number; pair: boolean } | null;
  /** The step that is happening now (or next), as an id of the patient words table (`words.ts`: elastics, wire, retainer, ...; `generic` when none fits). */
  next: string | null;
  /** What happens at the next visit, in the patient's words, per language (at most 3 lines): the steps planned now. */
  todayDo: { en: string[]; ar: string[] };
}

export type AftercareKind = 'extraction' | 'implant' | 'rct';
export const AFTERCARE_KINDS: readonly AftercareKind[] = ['extraction', 'implant', 'rct'];
