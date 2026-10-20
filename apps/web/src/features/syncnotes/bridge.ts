import type { CaseRecord } from '@/domain/types';
import type { Write } from './apply';

/**
 * THE HOOKS between the case editor and change notes (docs/change-notes-sync-plan.md). Kept this small on purpose: the editor (app/stores.ts) and the save (features/cases/repo.ts) import only this
 * file; the change-notes runtime registers itself when the live line starts. Every function here returns at once and never throws, so a hook can never get in the way of an edit or a save.
 *
 *  - `editorChanged(before, after)`: the dentist's OWN action changed the open case (a change, a replacement, an undo, a redo). Nothing else calls it: what this device only RECEIVED
 *    (a note, a copy from Drive, the mirror) is never made into notes, so devices cannot echo each other.
 *  - `noteStamp` / `takeSaveStamp`: the version time the notes of the edit carry. The save that follows uses it as the case's `updatedAt`, so the version Google Drive shows for the edit is the
 *    very one the other devices already hold from the notes (they then have nothing to download).
 *  - `notesCoverSave(caseId)`: were all the changes since the last save carried by notes? Then the whole-case copy of the instant mirror is not sent for that save.
 *  - `editorFlushStart` / `editorFlushed`: a save of the case to this device began / finished (so notes that the saved case holds can be marked as written into it).
 *  - The editor registers a way to look at and replace the open case (`setEditorAccess`), used when a note from another device arrives for it.
 */

type ChangeListener = (before: CaseRecord, after: CaseRecord) => void;
let changeListener: ChangeListener | null = null;

export function setEditorChangeListener(fn: ChangeListener | null): void {
  changeListener = fn;
}

export function editorChanged(before: CaseRecord, after: CaseRecord): void {
  try {
    changeListener?.(before, after);
  } catch {
    /* never in the way of an edit */
  }
}

const stamps = new Map<string, number>();

/** The notes of an edit carry this version time; the next save of the case uses it. */
export function noteStamp(caseId: string, at: number): void {
  stamps.set(caseId, Math.max(stamps.get(caseId) ?? 0, at));
}

/** The save of this case has changes notes did not carry: it is stamped by the clock as always, never with the notes' time. */
export function dropStamp(caseId: string): void {
  stamps.delete(caseId);
}

/** The version time to save the case with, once (null when no notes were made since the last save). */
export function takeSaveStamp(caseId: string): number | null {
  const at = stamps.get(caseId);
  if (at === undefined) return null;
  stamps.delete(caseId);
  return at;
}

export function forgetStamps(): void {
  stamps.clear();
}

type CoverCheck = (caseId: string) => boolean;
let coverCheck: CoverCheck | null = null;
export function setCoverCheck(fn: CoverCheck | null): void {
  coverCheck = fn;
}
/** Were all the changes since the last save carried by notes (so the mirror's whole-case copy is not needed)? Takes the answer: asking twice is "no". */
export function notesCoverSave(caseId: string): boolean {
  try {
    return coverCheck?.(caseId) ?? false;
  } catch {
    return false;
  }
}

type FlushListener = { start(caseId: string): number; done(caseId: string, mark: number): void };
let flushListener: FlushListener | null = null;
export function setFlushListener(l: FlushListener | null): void {
  flushListener = l;
}
export function editorFlushStart(caseId: string): number {
  try {
    return flushListener?.start(caseId) ?? 0;
  } catch {
    return 0;
  }
}
export function editorFlushed(caseId: string, mark: number): void {
  try {
    flushListener?.done(caseId, mark);
  } catch {
    /* never in the way of a save */
  }
}

/** How the runtime looks at and replaces the case that is open in the editor. */
export interface EditorAccess {
  openId(): string | null;
  /** The open case as the editor holds it (not a copy: do not change it). */
  current(): CaseRecord | null;
  /**
   * Replace the open case by `doc` (a changed copy of `current()`), and bring its undo / redo history up to date with `writes`, so that an undo only takes back the dentist's own action.
   * Returns false when the open case is not `id` any more (nothing was done).
   */
  replaceOpen(id: string, doc: CaseRecord, writes: readonly Write[]): boolean;
}
let access: EditorAccess | null = null;
export function setEditorAccess(a: EditorAccess | null): void {
  access = a;
}
export function editorAccess(): EditorAccess | null {
  return access;
}
