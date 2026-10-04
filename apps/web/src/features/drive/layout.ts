import type { DriveCore } from './driveCore';
import type { TidyDeps, TidyResult } from './provider';

/** Placeholder until the tidy-up is written (phase 3). */
export async function tidyDrive(_core: DriveCore, _deps: TidyDeps): Promise<TidyResult> {
  return { total: 0, done: 0, finished: true };
}
