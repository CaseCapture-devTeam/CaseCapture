/**
 * "Something long is running" — one tiny shared list, so the app never reloads itself onto a new version in the middle of a job
 * (making the files of an export, importing photos, reading a patient's papers, uploading a share link, a backup file).
 * A job calls `beginBusy('export')` when it starts and the returned function when it ends (always in a `finally`).
 * Only the automatic update looks at it (see appUpdate.isSafeToAutoUpdate); nothing else changes.
 */

/** A job that never reports back (a crash between begin and end) must not hold the update back for ever: after this it no longer counts. */
export const BUSY_MAX_MS = 10 * 60 * 1000;

let nextId = 1;
const jobs = new Map<number, { reason: string; at: number }>();

/** A long job started. Call the returned function once when it is over (extra calls do nothing). */
export function beginBusy(reason: string): () => void {
  const id = nextId++;
  jobs.set(id, { reason, at: Date.now() });
  return () => {
    jobs.delete(id);
  };
}

/** Is any long job running right now? */
export function isBusy(): boolean {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (now - job.at >= BUSY_MAX_MS) jobs.delete(id);
    else return true;
  }
  return false;
}

/** The reasons of the running jobs (for messages and tests). */
export function busyReasons(): string[] {
  isBusy();
  return [...jobs.values()].map((j) => j.reason);
}

/** Tests only: forget every job. */
export function resetBusy(): void {
  jobs.clear();
}
