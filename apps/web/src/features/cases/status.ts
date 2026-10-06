import { useEditor } from '@/app/stores';
import type { CaseStatus } from '@/domain/types';
import { trackStatusChanged } from '@/features/sync/caseEvents';

/**
 * Change the status of the case open in the editor, and count it (`case_status_changed`). The one place that does it: the status control in
 * the case settings and the "Mark case completed?" question of the treatment journey both come here, so the event can never be missed.
 */
export function setCaseStatus(status: CaseStatus): void {
  const c = useEditor.getState().c;
  if (!c || status === c.status) return;
  useEditor.getState().update((d) => {
    d.status = status;
  });
  void trackStatusChanged(c, status);
}
