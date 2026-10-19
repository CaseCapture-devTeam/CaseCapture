import { ownBuildId } from '@/app/buildId';

/**
 * When a new version of the app is published, every open device updates within a short time of the others, and each one's first look at Google Drive follows at once: three devices of
 * one dentist then ask Google for the same folder in the same second and are told to slow down. So the FIRST pass after an update waits a random 0 to 20 seconds, different on every
 * device. A device that already ran this version, a device that has never run the app before, and a development build are not delayed.
 */
export const STAGGER_MAX_MS = 20_000;
const KEY = 'cc.lastRunBuild';

export function publishStagger(opts: { build?: string | null; storage?: Pick<Storage, 'getItem' | 'setItem'>; random?: () => number } = {}): number {
  const build = opts.build === undefined ? ownBuildId() : opts.build;
  if (!build) return 0;
  try {
    const storage = opts.storage ?? localStorage;
    const before = storage.getItem(KEY);
    if (before === build) return 0;
    storage.setItem(KEY, build);
    return before === null ? 0 : Math.floor((opts.random ?? Math.random)() * STAGGER_MAX_MS);
  } catch {
    return 0;
  }
}
