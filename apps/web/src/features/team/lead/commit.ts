import { useEditor } from '@/app/stores';
import { db } from '@/storage/db';
import type { CaseRecord, CaseTeam, CaseTeamCharge } from '@/domain/types';
import { getCase, saveCase } from '@/features/cases/repo';

/**
 * Writing to the lead's REAL case, the way `commitPatientPage` does: through the editor's store when the case is open on screen (so the open screen shows
 * it and an autosave of the editor can never write an older copy over it), otherwise straight to the saved case. None of these is an undoable change
 * (the history is put back), so an undo can never lose the key of a live shared case or bring a stopped share back.
 *
 * Every write here is "quiet": the 8-second "the dentist saved a shared case" trigger of the engine ignores it (`isQuiet`), so the engine's own
 * bookkeeping can never start another pass.
 */

let quiet = 0;
/** True while one of the writes of this file (or the engine's own work) is running. */
export const isQuiet = (): boolean => quiet > 0;

/** Run `work` as "the engine's own change": saves it makes do not count as the dentist's edits. */
export async function runQuietly<T>(work: () => Promise<T>): Promise<T> {
  quiet++;
  try {
    return await work();
  } finally {
    quiet--;
  }
}

/**
 * Keep `team` on the case (or take it off with `undefined`) and save it NOW: the key inside it is the only copy on the lead's side, so it is written at
 * once rather than a moment later. Nothing but `team` changes (the case's `updatedAt` moves, as for any save).
 */
export function commitTeam(caseId: string, team: CaseTeam | undefined): Promise<void> {
  return runQuietly(async () => {
    const editor = useEditor.getState();
    if (editor.c?.id === caseId) {
      const { past, future } = editor;
      editor.update((d) => {
        if (team) d.team = team;
        else delete d.team;
      });
      useEditor.setState({ past, future });
      await useEditor.getState().flush();
      return;
    }
    const row = await getCase(caseId);
    if (!row) return;
    if (team) row.team = team;
    else delete row.team;
    await saveCase(row);
  });
}

/**
 * Keep the engine's own bookkeeping on the case (`hash`, `publishedAt`, `appliedSeq`) WITHOUT touching the case's `updatedAt`: it is not a change of the
 * case, and a second lead device decides who holds the newer case by that time (a pass that only moved its position must not look like an edit).
 * Never used for the key: a NEW `team` goes through `commitTeam`, which stamps the case so it reaches the dentist's backup.
 */
export function commitTeamQuiet(caseId: string, team: CaseTeam): Promise<void> {
  return runQuietly(async () => {
    const editor = useEditor.getState();
    if (editor.c?.id === caseId) useEditor.setState({ c: { ...editor.c, team } });
    await db.cases.update(caseId, { team });
  });
}

/** Keep "this case's team sharing has been charged" on the case and save it NOW (it is the memory that stops a second charge). */
export function commitTeamCharge(caseId: string, charge: CaseTeamCharge): Promise<void> {
  return runQuietly(async () => {
    const editor = useEditor.getState();
    if (editor.c?.id === caseId) {
      const { past, future } = editor;
      editor.update((d) => {
        d.teamCharge = charge;
      });
      useEditor.setState({ past, future });
      await useEditor.getState().flush();
      return;
    }
    const row = await getCase(caseId);
    if (!row) return;
    row.teamCharge = charge;
    await saveCase(row);
  });
}

/**
 * Change the lead's real case without making it an undoable step: what a colleague's tick, an accepted suggestion or an imported picture does. `change`
 * receives a draft to edit. Returns the case as saved, or null when it is gone.
 */
export function mutateCaseQuietly(caseId: string, change: (draft: CaseRecord) => void): Promise<CaseRecord | null> {
  return runQuietly(async () => {
    const editor = useEditor.getState();
    if (editor.c?.id === caseId) {
      const { past, future } = editor;
      editor.update(change);
      useEditor.setState({ past, future });
      await useEditor.getState().flush();
      return useEditor.getState().c;
    }
    const row = await getCase(caseId);
    if (!row) return null;
    change(row);
    await saveCase(row);
    return (await getCase(caseId)) ?? null;
  });
}

/** The lead's case as it is now: the editor's copy when it is open (it can be ahead of the database by a moment), else the saved one. */
export async function currentCase(caseId: string): Promise<CaseRecord | undefined> {
  const live = useEditor.getState().c;
  return live?.id === caseId ? live : getCase(caseId);
}
