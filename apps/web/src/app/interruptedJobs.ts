/**
 * A long job (a video, an export...) that was still running when the app had to update itself is cut off by the reload. The updater writes it down here
 * just before the reload; the page that comes back reads it once and tells the dentist, in plain words, to make it again (see InterruptedNotice).
 * Kept in sessionStorage: it belongs to this tab and to this one reload, nothing else.
 */
export const INTERRUPTED_KEY = 'cc.updateInterrupted';
/** A note older than this belongs to some other reload. */
export const INTERRUPTED_MAX_AGE_MS = 5 * 60 * 1000;

export type InterruptedKind = 'video' | 'export' | 'other';

interface Note {
  kinds: InterruptedKind[];
  /** Where the job was started (pathname + search + hash), so "make it again" can take the dentist back there. */
  path: string;
  at: number;
}

/** The kinds of job behind the reasons that `busyReasons()` gives (video and export are named; any other long job is "other"). */
export function kindsOfBusy(reasons: readonly string[]): InterruptedKind[] {
  const set = new Set<InterruptedKind>();
  for (const r of reasons) set.add(r === 'video' ? 'video' : r === 'export' ? 'export' : 'other');
  return [...set];
}

/** Writes down the jobs that the reload is about to cut off. Nothing to write for an empty list. Never throws. */
export function noteInterruptedJobs(reasons: readonly string[], now = Date.now()): void {
  const kinds = kindsOfBusy(reasons);
  if (!kinds.length) return;
  try {
    const note: Note = { kinds, path: window.location.pathname + window.location.search + window.location.hash, at: now };
    window.sessionStorage.setItem(INTERRUPTED_KEY, JSON.stringify(note));
  } catch {
    /* storage blocked: the reload still happens, only the notice is lost */
  }
}

/** The note written before the last update reload (once: it is removed), or null when there is none, it is old or damaged. */
export function takeInterruptedJobs(now = Date.now()): { kinds: InterruptedKind[]; path: string } | null {
  try {
    const raw = window.sessionStorage.getItem(INTERRUPTED_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(INTERRUPTED_KEY);
    const v = JSON.parse(raw) as Partial<Note>;
    if (typeof v.at !== 'number' || now - v.at > INTERRUPTED_MAX_AGE_MS || typeof v.path !== 'string' || !v.path.startsWith('/')) return null;
    const kinds = (Array.isArray(v.kinds) ? v.kinds : []).filter((k): k is InterruptedKind => k === 'video' || k === 'export' || k === 'other');
    return kinds.length ? { kinds, path: v.path } : null;
  } catch {
    return null;
  }
}

/** The reload did not happen after all: the note is wrong, drop it. */
export function clearInterruptedJobs(): void {
  try {
    window.sessionStorage.removeItem(INTERRUPTED_KEY);
  } catch {
    /* storage blocked */
  }
}
