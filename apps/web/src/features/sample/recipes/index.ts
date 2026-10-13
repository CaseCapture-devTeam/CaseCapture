/**
 * The sample recipes of every built-in specialty, loaded one at a time on demand (a recipe is a few kilobytes of data, but 15 of them are not worth the first load).
 * Never import a recipe file from app code: ask `loadRecipe`.
 */
import type { SampleRecipe } from '../recipe';

const LOADERS: Record<string, () => Promise<{ recipe: SampleRecipe }>> = {
  ortho: () => import('./ortho'),
  aligner: () => import('./aligner'),
  endo: () => import('./endo'),
  perio: () => import('./perio'),
  prostho: () => import('./prostho'),
  fullrehab: () => import('./fullrehab'),
  implant: () => import('./implant'),
  surgery: () => import('./surgery'),
  pedo: () => import('./pedo'),
  cosmetic: () => import('./cosmetic'),
  resto: () => import('./resto'),
  oralmed: () => import('./oralmed'),
  tmd: () => import('./tmd'),
  sleep: () => import('./sleep'),
  general: () => import('./general'),
};

/** The specialties that have a sample (all the built-in ones, in the order of the New case list). */
export const SAMPLE_SPECIALTY_IDS: readonly string[] = Object.keys(LOADERS);

export const hasSample = (specialtyId: string): boolean => Object.hasOwn(LOADERS, specialtyId);

/** The recipe of a built-in specialty; undefined for a specialty with no sample (a dentist's own template). */
export async function loadRecipe(specialtyId: string): Promise<SampleRecipe | undefined> {
  const load = Object.hasOwn(LOADERS, specialtyId) ? LOADERS[specialtyId] : undefined;
  return load ? (await load()).recipe : undefined;
}
