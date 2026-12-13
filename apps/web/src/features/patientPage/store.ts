import { create } from 'zustand';

/**
 * Two tiny stores, kept apart from the components so that the journey actions and the case menu can use them without pulling in the dialog (which itself
 * uses the journey actions).
 */

interface UiState {
  open: boolean;
  setOpen: (open: boolean) => void;
}
/** Is the "Patient page" dialog of the editor open? (One dialog for the whole editor: the journey step's button, the case menu and the library all open it.) */
export const usePatientPageUi = create<UiState>((set) => ({ open: false, setOpen: (open) => set({ open }) }));

/** What just finished, so the bar can say it: a step (the plain case), one or more teeth (`count` of them, `fdi` the first), or a whole stage. */
export type PagePromptReason = { kind: 'step' } | { kind: 'tooth'; fdi: string; count?: number } | { kind: 'stage'; stageId: string };

interface PromptState {
  caseId: string | null;
  reason: PagePromptReason;
  arm: (caseId: string, reason?: PagePromptReason) => void;
  disarm: () => void;
}
/** Something was just finished on a case: the update bar may ask about it (update the page, tell the patient). "Later" and the buttons put it away until the next one. */
export const usePagePrompt = create<PromptState>((set) => ({
  caseId: null,
  reason: { kind: 'step' },
  arm: (caseId, reason = { kind: 'step' }) => set({ caseId, reason }),
  disarm: () => set({ caseId: null, reason: { kind: 'step' } }),
}));
