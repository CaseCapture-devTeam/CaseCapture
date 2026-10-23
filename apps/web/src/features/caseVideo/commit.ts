import { useEditor } from '@/app/stores';
import type { CaseRecord, CaseVideoCharge, CaseVideoStudio } from '@/domain/types';
import { getCase, saveCase } from '@/features/cases/repo';

/**
 * Keep a small memory on the case and save it NOW. Not an undoable change: the history is put back, so an undo can never take it away (or make a paid video look
 * unpaid). When the case is open in the editor the editor's copy is changed and flushed, otherwise the stored case is read, changed and saved.
 */
async function commitOnCase(caseId: string, change: (c: CaseRecord) => void, opts: { auto?: boolean } = {}): Promise<void> {
  const editor = useEditor.getState();
  if (editor.c?.id === caseId) {
    const { past, future } = editor;
    editor.update((d) => {
      change(d);
    }, undefined, { auto: opts.auto === true });
    useEditor.setState({ past, future });
    await useEditor.getState().flush();
    return;
  }
  const row = await getCase(caseId);
  if (!row) return;
  change(row);
  await saveCase(row, { auto: opts.auto === true });
}

/** Keep "this case's video has been charged" on the case (the memory that lets the video be made again with no connection; part of the case on every device). */
export function commitVideoCharge(caseId: string, charge: CaseVideoCharge): Promise<void> {
  return commitOnCase(
    caseId,
    (c) => {
      c.videoCharge = charge;
    },
    { auto: true },
  );
}

/** Keep "removing the CaseCapture line from this case's video has been charged" on the case (the same kind of memory). */
export function commitVideoCleanCharge(caseId: string, charge: CaseVideoCharge): Promise<void> {
  return commitOnCase(
    caseId,
    (c) => {
      c.videoCleanCharge = charge;
    },
    { auto: true },
  );
}

/** Keep the studio's choices for this case (style, shape, music, length, the lines and pictures the dentist changed) so reopening the studio shows the same thing. */
export function commitVideoStudio(caseId: string, studio: CaseVideoStudio): Promise<void> {
  return commitOnCase(caseId, (c) => {
    c.videoStudio = studio;
  });
}
