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

interface PromptState {
  caseId: string | null;
  arm: (caseId: string) => void;
  disarm: () => void;
}
/** The step that was just marked done on a case with a live page: the update bar may ask about it. "Later" and "Update" put it away until the next one. */
export const usePagePrompt = create<PromptState>((set) => ({ caseId: null, arm: (caseId) => set({ caseId }), disarm: () => set({ caseId: null }) }));
