import { useEditor } from '@/app/stores';
import type { CaseVideoCharge } from '@/domain/types';
import { getCase, saveCase } from '@/features/cases/repo';

/**
 * Keep "this case's video has been charged" on the case and save it NOW (it is the memory that lets the video be made again with no connection, and it is part of
 * the case on every device). Not an undoable change: the history is put back, so an undo can never make a paid video look unpaid.
 */
export async function commitVideoCharge(caseId: string, charge: CaseVideoCharge): Promise<void> {
  const editor = useEditor.getState();
  if (editor.c?.id === caseId) {
    const { past, future } = editor;
    editor.update((d) => {
      d.videoCharge = charge;
    });
    useEditor.setState({ past, future });
    await useEditor.getState().flush();
    return;
  }
  const row = await getCase(caseId);
  if (!row) return;
  row.videoCharge = charge;
  await saveCase(row);
}
