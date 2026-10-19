import { create } from 'zustand';

/**
 * Cases whose page could not keep itself up to date (it needs the dentist: a face photo to confirm, a page too big, a link that ended, or the connection failed again and again).
 * While a case is in here its "Update the page?" bar shows even though the page is set to update by itself, so the dentist is never left with a page that is quietly behind.
 */
interface TroubleState {
  patient: ReadonlySet<string>;
  share: ReadonlySet<string>;
  set: (kind: 'patient' | 'share', caseId: string, on: boolean) => void;
  clear: () => void;
}

export const useAutoTrouble = create<TroubleState>((set) => ({
  patient: new Set(),
  share: new Set(),
  set: (kind, caseId, on) =>
    set((s) => {
      const cur = s[kind];
      if (cur.has(caseId) === on) return s;
      const next = new Set(cur);
      if (on) next.add(caseId);
      else next.delete(caseId);
      return kind === 'patient' ? { patient: next } : { share: next };
    }),
  clear: () => set({ patient: new Set(), share: new Set() }),
}));
