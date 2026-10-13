/**
 * The one hook between the case editor and the instant mirror (features/live/mirror.ts). The editor calls `editorSaved(caseId)` right after the DENTIST'S OWN edit
 * was saved to this device (`useEditor.flush`). Nothing else calls it: a case written by a restore from Drive, by the mirror itself or by a service never goes
 * through the editor's `flush`, so what this device only RECEIVED is never sent on (no echo between devices).
 *
 * Kept this small on purpose: the editor imports only this file, the mirror (and with it the live line) registers itself when the line starts.
 */

let listener: ((caseId: string) => void) | null = null;

/** The mirror registers here (once). */
export function setEditorSaveListener(fn: ((caseId: string) => void) | null): void {
  listener = fn;
}

/** The editor saved the dentist's edit of this case. Returns at once and never throws. */
export function editorSaved(caseId: string): void {
  try {
    listener?.(caseId);
  } catch {
    /* never in the way of a save */
  }
}
