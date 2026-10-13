/**
 * TEMPORARY (round 24, phase 1): which of the two real looks of the clinical forms is drawn, so the owner can choose from real pictures
 * of the real app. `localStorage['cc.formLook'] = 'A' | 'B'`, default A. Removed in phase 2 once he has chosen.
 */
export type FormLook = 'A' | 'B';

export const FORM_LOOK_KEY = 'cc.formLook';

export function readFormLook(): FormLook {
  try {
    return globalThis.localStorage?.getItem(FORM_LOOK_KEY) === 'B' ? 'B' : 'A';
  } catch {
    return 'A';
  }
}
