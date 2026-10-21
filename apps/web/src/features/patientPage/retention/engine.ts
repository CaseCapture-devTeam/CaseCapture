import { useMemo } from 'react';
import { create } from 'zustand';
import { PATIENT_ENGINE_ERROR, PATIENT_ENGINE_FREE_DEFAULT, type PatientEngineClaimResponse, type PatientEngineStatus, type PatientReminders } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { authedCall, isApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { factsOfCase } from './facts';
import { finishedThisMonth } from './finishedCount';

/**
 * THE PATIENT ENGINE ON THIS DEVICE: reminders to late patients, check-ins after a surgery, the patient's phone notifications, the Google / Facebook review buttons, the full Patient feedback details and the rating on the
 * public portfolio. Free for a few cases (the owner's number, default 3), then Pro. The server keeps the truth (`patient_pages.engine_at`, one row per case, so every device of the account agrees) and refuses a send
 * beyond the free cases; this file keeps what the server last said so the screens can show "2 of 3 free cases used" and the page builder can leave the engine's cards out of a case that has no free place left.
 * Collecting a patient's private rating is never part of it.
 */

export type EngineLoad = 'idle' | 'loading' | 'ready' | 'error';

/** What the screens need, worked out from what the server last said and from the licence (Pro). */
export interface EngineView {
  /** The server has answered at least once (until then the numbers are the defaults). */
  loaded: boolean;
  /** On a Pro plan: no limit. */
  pro: boolean;
  /** The owner's number of free cases. */
  free: number;
  /** The cases (patient pages) that used the engine. */
  used: number;
  /** Free cases still open (0 for Pro does not matter; Pro has no limit). */
  left: number;
  /** This page already used the engine. */
  enrolled: (pageId: string | null | undefined) => boolean;
  /** May this page (or a page not made yet: null) use the engine now? */
  allows: (pageId: string | null | undefined) => boolean;
}

export interface EngineSnapshot {
  status: EngineLoad;
  serverPro: boolean;
  free: number;
  pageIds: readonly string[];
}

/** The pure part: the view of a snapshot for a dentist whose licence says Pro or not. */
export function engineView(s: EngineSnapshot, licencePro: boolean): EngineView {
  const pro = licencePro || s.serverPro;
  const set = new Set(s.pageIds);
  const used = set.size;
  const left = Math.max(0, s.free - used);
  const enrolled = (id: string | null | undefined) => !!id && set.has(id);
  return { loaded: s.status === 'ready', pro, free: s.free, used, left, enrolled, allows: (id) => pro || enrolled(id) || used < s.free };
}

interface EngineState extends EngineSnapshot {
  load: (minGapMs?: number) => Promise<void>;
  /** This page used the engine: tell the server. 'locked' = no free case is left (the answer is also kept). */
  claim: (pageId: string) => Promise<'ok' | 'locked' | 'error'>;
  /** The server told us this page used it (a reminder was sent): remember it at once. */
  note: (pageId: string) => void;
  reset: () => void;
}

let lastLoadAt = 0;
let inflight: Promise<void> | null = null;
let generation = 0;

const initial = (): EngineSnapshot => ({ status: 'idle', serverPro: false, free: PATIENT_ENGINE_FREE_DEFAULT, pageIds: [] });

export const usePatientEngine = create<EngineState>((set, get) => ({
  ...initial(),
  async load(minGapMs = 0) {
    if (inflight) return inflight;
    if (!useSession.getState().online) return;
    if (minGapMs > 0 && lastLoadAt > 0 && Date.now() - lastLoadAt < minGapMs) return;
    const mine = generation;
    if (get().status !== 'ready') set({ status: 'loading' });
    inflight = authedCall<PatientEngineStatus>('GET', '/patient-pages/engine/status')
      .then((s) => {
        if (mine !== generation) return;
        lastLoadAt = Date.now();
        set({ status: 'ready', serverPro: s.pro === true, free: Number.isInteger(s.free) && s.free >= 0 ? s.free : PATIENT_ENGINE_FREE_DEFAULT, pageIds: Array.isArray(s.pageIds) ? s.pageIds : [] });
      })
      .catch(() => {
        if (mine === generation) set({ status: get().status === 'ready' ? 'ready' : 'error' });
      })
      .finally(() => {
        if (mine === generation) inflight = null;
      });
    return inflight;
  },
  async claim(pageId) {
    try {
      const res = await authedCall<PatientEngineClaimResponse>('POST', `/patient-pages/${encodeURIComponent(pageId)}/engine`);
      lastLoadAt = Date.now();
      set({ status: 'ready', serverPro: res.pro === true, free: res.free, pageIds: res.pageIds });
      return 'ok';
    } catch (e) {
      if (isApiError(e) && e.code === PATIENT_ENGINE_ERROR.locked) {
        lastLoadAt = 0;
        await get().load();
        return 'locked';
      }
      return 'error';
    }
  },
  note(pageId) {
    if (!get().pageIds.includes(pageId) && !get().serverPro) set({ pageIds: [pageId, ...get().pageIds] });
  },
  reset() {
    generation++;
    inflight = null;
    lastLoadAt = 0;
    set(initial());
  },
}));

/** Is the licence a Pro plan (the same test as everywhere else)? */
export const licenceIsPro = (): boolean => /^pro/i.test(useSession.getState().licence?.plan?.id ?? '');

/** The engine as it stands now, for code outside a component. */
export const engineNow = (): EngineView => engineView(usePatientEngine.getState(), licenceIsPro());

/** The engine as a React view (re-renders when the server's answer or the licence changes). */
export function useEngine(): EngineView {
  const status = usePatientEngine((s) => s.status);
  const serverPro = usePatientEngine((s) => s.serverPro);
  const free = usePatientEngine((s) => s.free);
  const pageIds = usePatientEngine((s) => s.pageIds);
  const pro = useSession((s) => /^pro/i.test(s.licence?.plan?.id ?? ''));
  return useMemo(() => engineView({ status, serverPro, free, pageIds }, pro), [status, serverPro, free, pageIds, pro]);
}

/** Ask the server where the dentist stands, quietly (at most once in `minGapMs`). */
export function refreshEngine(minGapMs = 30_000): void {
  void usePatientEngine.getState().load(minGapMs);
}

/** The server said "no free case left" for this page: look again so every screen shows the locked state. */
export class PatientEngineLockedError extends Error {
  readonly code = PATIENT_ENGINE_ERROR.locked;
  constructor() {
    super(PATIENT_ENGINE_ERROR.locked);
    this.name = 'PatientEngineLockedError';
  }
}

// ---------------------------------------------------------------- what a locked case misses (the dentist's own numbers)

/** A case whose patient page is live (not switched off). */
const livePage = (c: CaseRecord): boolean => !c.deletedAt && !!c.patientPage && c.patientPage.stoppedAt === undefined;

export interface MissedByLock {
  /** Patients (of cases that cannot use the engine) who have been silent for longer than the dentist's own "late after N weeks": Pro would remind them. */
  silent: number;
  /** The longest of those waits, in weeks (the "N" of "5+ weeks"), or null. */
  weeks: number | null;
  /** Patients of locked cases who finished this month: Pro would invite them to review the clinic. */
  finished: number;
  /** The cases that cannot use the engine now. */
  lockedCases: number;
}

/**
 * What the engine would have done for the cases that cannot use it, from the dentist's own data on this device: how many patients have been silent past the "late" rhythm of their specialty, and how many finished
 * this month. Pure; `allows` says which pages may use the engine.
 */
export function missedByLock(cases: readonly CaseRecord[], allows: (pageId: string) => boolean, prefs: PatientReminders, now: number = Date.now()): MissedByLock {
  const locked = cases.filter((c) => livePage(c) && !allows(c.patientPage!.id));
  let silent = 0;
  let weeks: number | null = null;
  const asked: PatientReminders = { ...prefs, on: true, msgs: { ...prefs.msgs, late: true } };
  for (const c of locked) {
    try {
      const f = factsOfCase(c, asked);
      if (!f || f.lateAfterWeeks === null || f.lastVisitAt === null || f.visit !== null || f.finished) continue;
      const waited = Math.floor((now - f.lastVisitAt) / (7 * 86_400_000));
      if (waited >= f.lateAfterWeeks) {
        silent++;
        weeks = Math.max(weeks ?? 0, f.lateAfterWeeks);
      }
    } catch {
      /* a case that cannot be read is not counted */
    }
  }
  return { silent, weeks, finished: finishedThisMonth(locked, now), lockedCases: locked.length };
}
