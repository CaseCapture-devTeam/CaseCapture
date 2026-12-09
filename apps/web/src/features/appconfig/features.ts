import { DEFAULT_GLOBAL_FEATURES, type GlobalFeatures } from '@casecapture/shared';

/**
 * A feature is on only when BOTH the licence card and the public config say so. A key that is missing from either one counts as that key's
 * DEFAULT (not blindly "on"), so an old cached licence card or config can never switch on a feature that starts off (team cases).
 */
export function combineFeatures(a?: GlobalFeatures | null, b?: GlobalFeatures | null): GlobalFeatures {
  const out = { ...DEFAULT_GLOBAL_FEATURES };
  for (const key of Object.keys(out) as (keyof GlobalFeatures)[]) {
    const fallback = DEFAULT_GLOBAL_FEATURES[key] ?? false;
    out[key] = (a?.[key] ?? fallback) && (b?.[key] ?? fallback);
  }
  return out;
}

/** Pick the English or Arabic text for the current language, falling back to the other one. */
export const localized = (en: string, ar: string, lang: string): string => (lang === 'ar' ? ar || en : en || ar);
