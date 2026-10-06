import i18n from '@/i18n';
import { plainName } from '@/lib/text';
import { specialtyLabel } from '@/features/admin/labels';

/**
 * Words for a colleague in the Specialist field: their specialty and governorate arrive as CODES (the same ones the profile questions use) and are
 * turned into names in the app language. A code this version does not know is left out, never shown raw.
 */

export { plainName };

/** The specialty's name in the app language, or null when there is none (no code, or a code the app has never heard of). */
export function colleagueSpecialtyName(code: string | null | undefined, lang: string): string | null {
  if (!code) return null;
  const label = specialtyLabel(code, lang);
  return label && label !== code ? label : null;
}

/** The governorate's name in the app language, or null when there is none. */
export function colleagueGovernorateName(code: string | null | undefined): string | null {
  if (!code) return null;
  const key = `profile.governorates.${code}`;
  return i18n.exists(key) ? i18n.t(key) : null;
}

/** One or two letters for a round avatar: the first letters of the first two words of the plain name (Arabic and Latin alike). */
export function initialsOf(name: string): string {
  const words = plainName(name).split(/\s+/).filter(Boolean);
  const letters = words.slice(0, 2).map((w) => Array.from(w)[0] ?? '');
  return letters.join('').toLocaleUpperCase();
}
