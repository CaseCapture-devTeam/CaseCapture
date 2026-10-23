import { useEditor } from '@/app/stores';
import { getCase, saveCase } from '@/features/cases/repo';

/**
 * Keep "the shared case updates by itself" on the case and save it NOW. It is a setting, not an edit: it does not count as a change the dentist could undo (an undo never takes it back).
 * With the case open in the editor the editor's copy is changed (so the open screen shows it); otherwise the saved case is.
 */
export async function commitShareAuto(caseId: string, on: boolean): Promise<void> {
  const editor = useEditor.getState();
  if (editor.c?.id === caseId) {
    const { past, future } = editor;
    editor.update((d) => {
      if (on) delete d.shareAuto;
      else d.shareAuto = false;
    }, undefined, { auto: true });
    useEditor.setState({ past, future });
    await useEditor.getState().flush();
    return;
  }
  const row = await getCase(caseId);
  if (!row) return;
  if (on) delete row.shareAuto;
  else row.shareAuto = false;
  await saveCase(row, { auto: true });
}
