import type { CaseRecord } from '@/domain/types';

/**
 * "A case was written": a tiny announcement every part of the app can listen to without knowing who wrote it (the editor's autosave, a colleague's work folded in by the team engine,
 * a case brought from another device or from Drive). It is kept by two Dexie hooks on the `cases` table, like the dirty mark (./dirty.ts), so every door is covered. Only a write that
 * moves `updatedAt` counts (a Drive stamp or a mark changed by the database itself does not); a listener must be quick and never throws (a throwing one is ignored).
 */
type Listener = (caseId: string) => void;
const listeners = new Set<Listener>();

/** Listen for written cases. Returns the stop function. */
export function onCaseWritten(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function tell(id: unknown): void {
  if (typeof id !== 'string') return;
  for (const fn of [...listeners]) {
    try {
      fn(id);
    } catch {
      /* a listener's trouble is its own */
    }
  }
}

type HookTable = {
  hook: {
    (event: 'creating', fn: (primKey: unknown, obj: CaseRecord) => void): void;
    (event: 'updating', fn: (mods: Partial<CaseRecord>, primKey: unknown, obj: CaseRecord) => Partial<CaseRecord> | void): void;
  };
};

/** Registers the two hooks on a database's `cases` table (before it is opened). */
export function installCaseWriteNotes(cases: HookTable): void {
  cases.hook('creating', (key) => {
    tell(key);
  });
  cases.hook('updating', (mods, key) => {
    if ('updatedAt' in mods) tell(key);
  });
}
