import { create } from 'zustand';

/**
 * Tiny stores, kept apart from the bar so the journey actions and the export can use them without pulling in the share code.
 *  - `useShareUpdatePrompt`: something was just finished on a case (a step ticked, a tooth finished, an export made), so the "Update the shared case?" bar may ask. "Later" or "Update" put it away until the next one.
 *  - `usePatientBarShown`: the patient page's own update bar is on screen. Both bars sit at the bottom of the step, so the share bar waits its turn.
 */
interface PromptState {
  caseId: string | null;
  arm: (caseId: string) => void;
  disarm: () => void;
}
export const useShareUpdatePrompt = create<PromptState>((set) => ({
  caseId: null,
  arm: (caseId) => set({ caseId }),
  disarm: () => set({ caseId: null }),
}));

/** Ask the "Update the shared case?" bar to look at this case (it shows only when the case has a live link that is behind). */
export const armShareUpdate = (caseId: string): void => useShareUpdatePrompt.getState().arm(caseId);

export const usePatientBarShown = create<{ shown: boolean }>(() => ({ shown: false }));
