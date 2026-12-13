import type { OrthoGrowth } from '@/domain/types';

/**
 * Whether an orthodontic patient is growing or an adult, as the dentist said it in the pop-up of "Choose a treatment" for a problem that is not on a tooth. The app never guesses it from
 * the age: until the dentist answers, the suggestions show both kinds. The answer is kept in the case (`orthoGrowth`) for every problem of that case, with the time it was given, so two
 * devices keep the newer one. It is not part of any export, the team copy or the patient page.
 */

/** Whatever is stored, as a clean answer (anything else = no answer). */
export function parseOrthoGrowth(raw: unknown): OrthoGrowth | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { v, at } = raw as Record<string, unknown>;
  if ((v !== 'growing' && v !== 'adult') || typeof at !== 'number' || !Number.isFinite(at)) return undefined;
  return { v, at };
}

/** Two copies of a case: the answer given later wins; an answer beats none. */
export function mergeOrthoGrowth(winner: unknown, loser: unknown): OrthoGrowth | undefined {
  const w = parseOrthoGrowth(winner);
  const l = parseOrthoGrowth(loser);
  if (!w || !l) return w ?? l;
  return l.at > w.at ? l : w;
}
