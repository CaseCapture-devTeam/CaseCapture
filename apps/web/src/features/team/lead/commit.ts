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
      }, undefined, { auto: true });
      useEditor.setState({ past, future });
      await useEditor.getState().flush();
      return;
    }
    const row = await getCase(caseId);
    if (!row) return;
    if (team) row.team = team;
    else delete row.team;
    await saveCase(row, { auto: true });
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
      }, undefined, { auto: true });
      useEditor.setState({ past, future });
      await useEditor.getState().flush();
      return;
    }
    const row = await getCase(caseId);
    if (!row) return;
    row.teamCharge = charge;
    await saveCase(row, { auto: true });
  });
}

/**
 * Change the lead's real case without making it an undoable step: what a colleague's tick, an accepted suggestion or an imported picture does. `change`
 * receives a draft to edit. Returns the case as saved, or null when it is gone.
 *
 * `auto` is for what the APP does on its own (folding a colleague's work in): the case reaches the other devices but "last edited" stays (see `saveCase`). What the lead decides
 * (approving a chart edit, accepting a suggestion, his own tick) is an edit and leaves it out.
 * `patchHistory` is for a change that must SURVIVE an undo (the lead approving or refusing a colleague's tooth-chart edit, the colleague's edit waiting for the
 * lead): without it the undo history keeps the copies of the case from before the change, so undoing an UNRELATED edit would bring the old copy back and the
 * approved edit would silently be gone (a tick has this weakness too; it heals itself because the position the engine absorbed stays in `team`, but a chart
 * answer is not re-read from a position, it lives only in the case). With it, `change` is also run on a copy of every step of the undo and redo history, so the
 * answer is inside every one of them. `change` must therefore be idempotent and must not depend on the rest of the copy (the chart helpers are: they check
 * `_decided` first). Still not an undoable step of its own: the lead changes the chart itself with an ordinary edit, which can be undone as usual.
 */
export function mutateCaseQuietly(caseId: string, change: (draft: CaseRecord) => void, opts: { patchHistory?: boolean; auto?: boolean } = {}): Promise<CaseRecord | null> {
  return runQuietly(async () => {
    const editor = useEditor.getState();
    if (editor.c?.id === caseId) {
      const { past, future } = editor;
      editor.update(change, undefined, { auto: opts.auto === true });
      const patched = (list: CaseRecord[]): CaseRecord[] =>
        opts.patchHistory
          ? list.map((snapshot) => {
              const copy = structuredClone(snapshot);
              try {
                change(copy);
              } catch {
                return snapshot;
              }
              return copy;
            })
          : list;
      useEditor.setState({ past: patched(past), future: patched(future) });
      await useEditor.getState().flush();
      return useEditor.getState().c;
    }
    const row = await getCase(caseId);
    if (!row) return null;
    change(row);
    await saveCase(row, { auto: opts.auto === true });
    return (await getCase(caseId)) ?? null;
  });
}

/** The lead's case as it is now: the editor's copy when it is open (it can be ahead of the database by a moment), else the saved one. */
export async function currentCase(caseId: string): Promise<CaseRecord | undefined> {
  const live = useEditor.getState().c;
  return live?.id === caseId ? live : getCase(caseId);
}
