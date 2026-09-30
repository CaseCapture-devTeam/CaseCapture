import { DEFAULT_GLOBAL_FEATURES, type GlobalFeatures } from '@casecapture/shared';

/** A feature is on only when BOTH the licence card and the public config say so (either may be missing = on). */
export function combineFeatures(a?: GlobalFeatures | null, b?: GlobalFeatures | null): GlobalFeatures {
  const out = { ...DEFAULT_GLOBAL_FEATURES };
  for (const key of Object.keys(out) as (keyof GlobalFeatures)[]) {
    out[key] = (a?.[key] ?? true) && (b?.[key] ?? true);
  }
  return out;
}

/** Pick the English or Arabic text for the current language, falling back to the other one. */
export const localized = (en: string, ar: string, lang: string): string => (lang === 'ar' ? ar || en : en || ar);
