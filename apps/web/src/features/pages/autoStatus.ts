import { create } from 'zustand';
import { useEffect, useState } from 'react';

/**
 * WHAT THE UPDATER IS DOING RIGHT NOW, for the dialogs to say out loud: "Sending in 12 s…", "Sending…", "Sent 8:06 PM ✓", or why it cannot ("Needs your OK for a face photo…"). The updater
 * (`autoUpdate.ts`) writes here as it works; the patient-page dialog and the shared-case card read it, so what they say is the truth of the moment and never a guess like "in about a minute".
 * Nothing here is stored: it is the state of this open app.
 */

export type AutoBlock = 'consent' | 'too_large' | 'ended' | 'elsewhere' | 'limit' | 'photos' | 'failed';

export type KindStatus = { s: 'sending' } | { s: 'sent'; at: number } | { s: 'blocked'; why: AutoBlock };

interface StatusState {
  /** case id -> when the updater will look at it next because something changed (ms). */
  due: Record<string, number>;
  /** case ids that wait for the connection. */
  offline: Record<string, true>;
  /** `<kind>:<case id>` -> what happened to that page last. */
  kinds: Record<string, KindStatus>;
  setDue: (caseId: string, at: number | null) => void;
  setOffline: (caseId: string, on: boolean) => void;
  setKind: (kind: 'patient' | 'share', caseId: string, status: KindStatus | null) => void;
  clear: () => void;
}

export const useAutoStatus = create<StatusState>((set) => ({
  due: {},
  offline: {},
  kinds: {},
  setDue: (caseId, at) =>
    set((s) => {
      if ((s.due[caseId] ?? null) === at) return s;
      const due = { ...s.due };
      if (at === null) delete due[caseId];
      else due[caseId] = at;
      return { due };
    }),
  setOffline: (caseId, on) =>
    set((s) => {
      if (!!s.offline[caseId] === on) return s;
      const offline = { ...s.offline };
      if (on) offline[caseId] = true;
      else delete offline[caseId];
      return { offline };
    }),
  setKind: (kind, caseId, status) =>
    set((s) => {
      const key = `${kind}:${caseId}`;
      const kinds = { ...s.kinds };
      if (status === null) delete kinds[key];
      else kinds[key] = status;
      return { kinds };
    }),
  clear: () => set({ due: {}, offline: {}, kinds: {} }),
}));

/** What a dialog says about one page. `secs` is the countdown (whole seconds, never below 1 while waiting). */
export type AutoPhase =
  | { phase: 'idle' }
  | { phase: 'waiting'; secs: number }
  | { phase: 'sending' }
  | { phase: 'sent'; at: number }
  | { phase: 'offline' }
  | { phase: 'blocked'; why: AutoBlock };

/** The phase for a page, from the store's raw state and the clock (pure, so it can be tested). */
export function phaseOf(s: Pick<StatusState, 'due' | 'offline' | 'kinds'>, kind: 'patient' | 'share', caseId: string, now: number): AutoPhase {
  const k = s.kinds[`${kind}:${caseId}`];
  if (k?.s === 'sending') return { phase: 'sending' };
  const due = s.due[caseId];
  if (k?.s === 'blocked' && due === undefined) return { phase: 'blocked', why: k.why };
  if (s.offline[caseId]) return { phase: 'offline' };
  if (due !== undefined) return { phase: 'waiting', secs: Math.max(1, Math.ceil((due - now) / 1000)) };
  if (k?.s === 'sent') return { phase: 'sent', at: k.at };
  if (k?.s === 'blocked') return { phase: 'blocked', why: k.why };
  return { phase: 'idle' };
}

/** The live phase of one page; while a countdown runs it re-draws every second. */
export function useAutoPhase(kind: 'patient' | 'share', caseId: string): AutoPhase {
  const due = useAutoStatus((s) => s.due[caseId]);
  const offline = useAutoStatus((s) => !!s.offline[caseId]);
  const status = useAutoStatus((s) => s.kinds[`${kind}:${caseId}`]);
  const [now, setNow] = useState(() => Date.now());
  const counting = due !== undefined && status?.s !== 'sending' && !offline;
  useEffect(() => {
    if (!counting) return undefined;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [counting, due]);
  return phaseOf({ due: due === undefined ? {} : { [caseId]: due }, offline: offline ? { [caseId]: true } : {}, kinds: status ? { [`${kind}:${caseId}`]: status } : {} }, kind, caseId, counting ? now : Date.now());
}
