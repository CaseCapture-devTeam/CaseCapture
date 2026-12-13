import type { LevelId } from './settings.js';

/** The dentist's loyalty level (only present when the owner switched levels on). */
export interface LevelInfo {
  id: LevelId;
  name: { en: string; ar: string };
  /** Charged cases so far (all sources). */
  cases: number;
  /** The next level, or null at the top. */
  next: { id: LevelId; name: { en: string; ar: string }; minCases: number; giftCredits: number } | null;
}
