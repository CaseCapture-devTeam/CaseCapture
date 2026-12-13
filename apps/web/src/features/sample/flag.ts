/**
 * "Is this case the made-up sample?" The one tiny module every doorway asks (kept free of imports from the sample's heavy parts so it is safe to load first).
 * The mark is `CaseRecord.sample`; it is tolerant (anything that is not an object is "not a sample") and never set by anything but the sample's own installer.
 */
import { db } from '@/storage/db';


export const isSample = (c: { sample?: unknown } | null | undefined): boolean => {
  const s = c?.sample;
  return !!s && typeof s === 'object' && !Array.isArray(s);
};

/** The cases that are the dentist's own work (everything but the sample): what every counter, streak, goal and "continue" line reads. */
export const realCases = <T extends { sample?: unknown }>(list: readonly T[]): T[] => list.filter((c) => !isSample(c));

/** Is the case with this id a sample? Reads the saved copy (false for a case that is not there). Never throws. */
export async function isSampleId(id: string): Promise<boolean> {
  try {
    return isSample(await db.cases.get(id));
  } catch {
    return false;
  }
}

