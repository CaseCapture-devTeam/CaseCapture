import type { DriveStatus } from './store';

export const PROTECT_HIDE_DAYS = 14;
const DAY_MS = 86_400_000;

/**
 * The Home card "Protect your cases": only for a dentist who has something to protect (at least one case), where Drive backup
 * exists but is not connected, and who has not hidden it in the last 14 days.
 */
export function shouldShowProtect(i: { available: boolean; ready: boolean; status: DriveStatus; caseCount: number; dismissedAt: number | null; now: number }): boolean {
  if (!i.available || !i.ready || i.status !== 'disconnected' || i.caseCount < 1) return false;
  return i.dismissedAt === null || i.now - i.dismissedAt >= PROTECT_HIDE_DAYS * DAY_MS;
}
