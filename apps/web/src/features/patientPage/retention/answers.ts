import { useEffect } from 'react';
import { create } from 'zustand';
import type { PatientAnswer, PatientAnswerKind, PatientAnswerRow } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { db } from '@/storage/db';
import { currentGlobalFeatures } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { fetchAnswers, markAnswersHandled } from './api';
import { openAnswer } from './answerBox';
import { visitNumberOfRef } from './visitRef';

/**
 * THE DENTIST'S LIST OF WHAT PATIENTS TAPPED. The server keeps only locked answers; this device opens them (`openAnswer`), finds the case each one belongs to by the page id, and turns them into rows
 * for the top of the Cases page. A row whose case is not on this device, or that this device cannot open, is skipped quietly: another device of the same account shows it.
 */

export type AnswerGroup = 'call' | 'pain' | 'visit' | 'rating' | 'other';

export interface AnswerView {
  /** The id of the newest stored row this view stands for. */
  id: string;
  /** Every stored row it stands for (older answers it replaced, the "sent to Google" mark): they are marked done together. */
  ids: string[];
  pageId: string;
  caseId: string;
  /** First name and the last name's initial: "Nour A." (empty when the case has no name). */
  patient: string;
  /** The first name only (for the message). */
  firstName: string;
  specialtyId: string;
  /** The case's type as the dentist set it ("Class II", "Single implant"), or ''. Only for the breakdowns of the feedback page. */
  caseType: string;
  kind: PatientAnswerKind;
  value: string;
  /** The visit date (`YYYY-MM-DD`) or the aftercare day (`d1`, `d3`, `d7`) the answer is about. */
  ref?: string;
  group: AnswerGroup;
  createdAt: number;
  handled: boolean;
  /** When the "Done" mark was made (ms), or null while it is open. A mark made here and not yet confirmed carries this device's time. */
  handledAt: number | null;
  /** 1 to 5, for a rating. */
  rating?: number;
  /** The patient's private note with a rating. */
  note?: string;
  /** The patient ticked "the doctor may show my words on their public page, without my name" with this note. */
  share?: boolean;
  /** The early warning: a private rating of 1 to 3 stars, or some pain. The dentist should look soon (the Home "Patient ratings" card lists it). A "please call me" is the `call` group. */
  low: boolean;
  /** The number of the visit a rating is about (`v3` -> 3), or null (an older rating, or not a rating). */
  visit: number | null;
  /** The patient was sent to the Google review page (a `review` answer with the same ref came in). */
  sentToReview: boolean;
  /** The patient's WhatsApp number as typed in the case (stays on the device). */
  patientPhone?: string;
}

/** What one opened answer needs to become a view. */
export interface AnswerEntry {
  row: Pick<PatientAnswerRow, 'id' | 'pageId' | 'createdAt' | 'handledAt'>;
  answer: PatientAnswer;
  c: Pick<CaseRecord, 'id' | 'specialty' | 'patient'> & Partial<Pick<CaseRecord, 'casetype'>>;
}

/** "Nour Ahmed" -> "Nour A.", "Nour" -> "Nour", "" -> "". */
export function patientLabel(name: string): { label: string; first: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { label: '', first: '' };
  const first = parts[0]!;
  if (parts.length === 1) return { label: first, first };
  const initial = [...parts[parts.length - 1]!][0] ?? '';
  return { label: `${first} ${initial}.`, first };
}

export function groupOf(kind: PatientAnswerKind, value: string): AnswerGroup {
  if (kind === 'feel') return value === 'call' ? 'call' : value === 'pain' ? 'pain' : 'other';
  if (kind === 'confirm' || kind === 'other_time' || kind === 'late') return 'visit';
  return kind === 'rating' || kind === 'review' ? 'rating' : 'other';
}

/** A private rating of 1 to 3 stars, or "some pain": what the dentist is warned about early. */
export function isLowView(kind: PatientAnswerKind, value: string): boolean {
  if (kind === 'rating') return Number(value) >= 1 && Number(value) <= 3;
  return kind === 'feel' && value === 'pain';
}

const slot = (pageId: string, kind: string, ref: string | undefined): string => `${pageId}|${kind}|${ref ?? ''}`;

/**
 * Entries -> views. A changed answer replaces the older one (the newest row per page + kind + ref stays; the older rows are folded into `ids`). A `review` row is not a row of its own: it adds
 * "sent to Google reviews" to the rating of the same page and ref. `override` holds done-marks the dentist made that the server has not confirmed yet.
 */
export function buildAnswerViews(entries: readonly AnswerEntry[], override: ReadonlyMap<string, boolean> = new Map()): AnswerView[] {
  const kept = new Map<string, AnswerEntry>();
  const folded = new Map<string, string[]>();
  for (const e of entries) {
    const k = slot(e.row.pageId, e.answer.kind, e.answer.ref);
    const cur = kept.get(k);
    if (!cur) {
      kept.set(k, e);
    } else if (e.row.createdAt > cur.row.createdAt) {
      folded.set(k, [...(folded.get(k) ?? []), cur.row.id]);
      kept.set(k, e);
    } else {
      folded.set(k, [...(folded.get(k) ?? []), e.row.id]);
    }
  }
  const out: AnswerView[] = [];
  for (const [k, e] of kept) {
    if (e.answer.kind === 'review') continue;
    const { label, first } = patientLabel(e.c.patient.name);
    const ids = [e.row.id, ...(folded.get(k) ?? [])];
    let sentToReview = false;
    if (e.answer.kind === 'rating') {
      const r = slot(e.row.pageId, 'review', e.answer.ref);
      const review = kept.get(r);
      if (review) {
        sentToReview = true;
        ids.push(review.row.id, ...(folded.get(r) ?? []));
      }
    }
    const handled = override.get(e.row.id) ?? e.row.handledAt !== null;
    const handledAt = handled ? (e.row.handledAt ?? Date.now()) : null;
    out.push({
      id: e.row.id,
      ids,
      pageId: e.row.pageId,
      caseId: e.c.id,
      patient: label,
      firstName: first,
      specialtyId: e.c.specialty,
      caseType: (e.c.casetype ?? '').trim(),
      kind: e.answer.kind,
      value: e.answer.value,
      ...(e.answer.ref !== undefined ? { ref: e.answer.ref } : {}),
      group: groupOf(e.answer.kind, e.answer.value),
      createdAt: e.row.createdAt,
      handled,
      handledAt,
      low: isLowView(e.answer.kind, e.answer.value),
      visit: e.answer.kind === 'rating' ? visitNumberOfRef(e.answer.ref) : null,
      ...(e.answer.kind === 'rating' ? { rating: Number(e.answer.value) } : {}),
      ...(e.answer.note ? { note: e.answer.note } : {}),
      ...(e.answer.note && e.answer.share === true ? { share: true } : {}),
      sentToReview,
      ...(e.c.patient.phone ? { patientPhone: e.c.patient.phone } : {}),
    });
  }
  return sortAnswers(out);
}

/** "Please call me" first, then everything else, newest first. */
export function sortAnswers(rows: readonly AnswerView[]): AnswerView[] {
  return [...rows].sort((a, b) => Number(b.group === 'call') - Number(a.group === 'call') || b.createdAt - a.createdAt);
}

export type AnswerFilter = 'all' | 'call' | 'visits' | 'ratings';
const FILTER_GROUP: Record<Exclude<AnswerFilter, 'all'>, AnswerGroup> = { call: 'call', visits: 'visit', ratings: 'rating' };
export const matchesFilter = (r: AnswerView, f: AnswerFilter): boolean => f === 'all' || r.group === FILTER_GROUP[f];

/* ------------------------------------------------ loading ------------------------------------------------ */

const opened = new Map<string, PatientAnswer>();
const SEEN_KEY = 'cc.answers.seen';

function readSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}
function writeSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {
    /* only decides whether a loading skeleton shows */
  }
}

/** Open every stored answer this device can and pair it with its case. */
export async function loadEntries(rows: readonly PatientAnswerRow[]): Promise<AnswerEntry[]> {
  const cases = await db.cases.filter((c) => !!c.patientPage && !c.deletedAt).toArray();
  const byPage = new Map<string, CaseRecord>();
  for (const c of cases) if (c.patientPage) byPage.set(c.patientPage.id, c);
  const out: AnswerEntry[] = [];
  for (const row of rows) {
    const c = byPage.get(row.pageId);
    if (!c) continue;
    let answer = opened.get(row.id);
    if (!answer) {
      answer = (await openAnswer(row.box)) ?? undefined;
      if (!answer) continue;
      opened.set(row.id, answer);
    }
    out.push({ row: { id: row.id, pageId: row.pageId, createdAt: row.createdAt, handledAt: row.handledAt }, answer, c });
  }
  return out;
}

export type AnswersStatus = 'idle' | 'loading' | 'ready' | 'error';
interface AnswersState {
  status: AnswersStatus;
  entries: AnswerEntry[];
  rows: AnswerView[];
  /** Done-marks made here that the server has not confirmed yet. */
  override: Map<string, boolean>;
  /** The dentist has had answers on this device before (decides whether a skeleton or an error shows while there is nothing to show). */
  everHadAny: boolean;
  lastLoadedAt: number;
  /** Fetch again; with `minGapMs`, only when the last fetch is older than that. */
  refresh: (minGapMs?: number) => Promise<void>;
  /** Mark answers (all the stored rows of a view) done or not. Resolves false (and puts the row back) when the server could not be reached. */
  setHandled: (ids: readonly string[], handled: boolean) => Promise<boolean>;
  reset: () => void;
}

let inflight: Promise<void> | null = null;
/** Counts the sign-outs: a look that was still on its way when the account left must not put its answers on the next account's screen. */
let generation = 0;
const fresh = (): Pick<AnswersState, 'status' | 'entries' | 'rows' | 'override' | 'lastLoadedAt'> => ({ status: 'idle', entries: [], rows: [], override: new Map(), lastLoadedAt: 0 });

export const useAnswers = create<AnswersState>((set, get) => ({
  ...fresh(),
  everHadAny: readSeen(),
  async refresh(minGapMs = 0) {
    if (inflight) return inflight;
    // Nothing to ask when the patient page is switched off for the account, or the device is offline (the next look catches up).
    if (!currentGlobalFeatures().patientPage || !useSession.getState().online) return;
    if (minGapMs > 0 && get().lastLoadedAt > 0 && Date.now() - get().lastLoadedAt < minGapMs) return;
    if (get().status !== 'ready') set({ status: 'loading' });
    const mine = generation;
    inflight = (async () => {
      try {
        const res = await fetchAnswers();
        const entries = await loadEntries(res.answers);
        if (mine !== generation) return;
        const { override } = get();
        const rows = buildAnswerViews(entries, override);
        if (rows.length > 0) writeSeen();
        set({ status: 'ready', entries, rows, lastLoadedAt: Date.now(), everHadAny: get().everHadAny || rows.length > 0 });
      } catch {
        if (mine === generation) set({ status: get().status === 'ready' ? 'ready' : 'error' });
      } finally {
        if (mine === generation) inflight = null;
      }
    })();
    return inflight;
  },
  async setHandled(ids, handled) {
    const mark = (on: boolean | null) => {
      const override = new Map(get().override);
      for (const id of ids) {
        if (on === null) override.delete(id);
        else override.set(id, on);
      }
      set({ override, rows: buildAnswerViews(get().entries, override) });
    };
    mark(handled);
    try {
      await markAnswersHandled(ids, handled);
      // The server holds it now: the entries carry it from here on.
      const entries = get().entries.map((e) => (ids.includes(e.row.id) ? { ...e, row: { ...e.row, handledAt: handled ? Date.now() : null } } : e));
      const override = new Map(get().override);
      for (const id of ids) override.delete(id);
      set({ entries, override, rows: buildAnswerViews(entries, override) });
      return true;
    } catch {
      mark(null);
      return false;
    }
  },
  reset() {
    generation++;
    inflight = null;
    opened.clear();
    set({ ...fresh(), everHadAny: false });
  },
}));

/** For code outside a component (the push bridge): look again, quietly. */
export function refreshAnswers(minGapMs = 0): void {
  void useAnswers
    .getState()
    .refresh(minGapMs)
    .catch(() => undefined);
}

export const ANSWERS_POLL_MS = 120_000;
export const ANSWERS_FOCUS_GAP_MS = 60_000;

/**
 * The answers for the Cases page: fetched when the page opens, when the window gets the focus back (at most once a minute), every two minutes while it is open, and (through `refreshAnswers`,
 * called by the push bridge) when a "patient answered" push arrives.
 */
export function usePatientAnswers(): AnswersState {
  const state = useAnswers();
  useEffect(() => {
    refreshAnswers();
    const onFocus = () => refreshAnswers(ANSWERS_FOCUS_GAP_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') onFocus();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(() => refreshAnswers(), ANSWERS_POLL_MS);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, []);
  return state;
}
