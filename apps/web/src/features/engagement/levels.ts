import type { LevelId, LevelInfo } from '@casecapture/shared';
import { useAppConfig } from '@/features/appconfig/store';

/** Pure helpers for the loyalty-level badge and progress bar (no React, no network). */

export interface LevelProgress {
  id: LevelId;
  name: string;
  cases: number;
  /** null at the top level. */
  next: { id: LevelId; name: string; remaining: number; giftCredits: number } | null;
  /** 0-100: how far the dentist is towards the next level (100 at the top). */
  pct: number;
}

const pickName = (n: { en: string; ar: string }, lang: string): string => (lang === 'ar' ? n.ar : n.en) || n.en;

export function levelProgress(level: LevelInfo, lang: string): LevelProgress {
  const next = level.next
    ? { id: level.next.id, name: pickName(level.next.name, lang), remaining: Math.max(0, level.next.minCases - level.cases), giftCredits: level.next.giftCredits }
    : null;
  const pct = level.next && level.next.minCases > 0 ? Math.min(100, Math.floor((level.cases / level.next.minCases) * 100)) : 100;
  return { id: level.id, name: pickName(level.name, lang), cases: level.cases, next, pct };
}

/** The owner's own name for a level (public config), or null while it is not known. */
export function levelNameOf(id: string, lang: string): string | null {
  const tier = useAppConfig.getState().config?.engagement?.levels.tiers.find((t) => t.id === id);
  return tier ? pickName(tier.name, lang) : null;
}
