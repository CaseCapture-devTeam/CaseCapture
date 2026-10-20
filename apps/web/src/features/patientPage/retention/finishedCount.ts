import type { CaseRecord } from '@/domain/types';
import { getSpecialty } from '@/app/stores';
import { deriveJourney } from '@/features/cases/journey';
import { finishedAtOf } from './facts';
import { monthStart } from './ratings';

/**
 * HOW MANY PATIENTS FINISHED THIS MONTH, on this device: the cases whose plan was completed this calendar month and that have a live patient page (the patients who would have been invited to review the clinic with
 * Pro). It reads only the dentist's own cases; nothing is sent anywhere.
 */
export function finishedThisMonth(cases: readonly CaseRecord[], now: number = Date.now()): number {
  const start = monthStart(now);
  let n = 0;
  for (const c of cases) {
    if (c.deletedAt || !c.patientPage || c.patientPage.stoppedAt !== undefined) continue;
    let at: number | null = null;
    try {
      at = finishedAtOf(deriveJourney(c, getSpecialty(c.specialty)));
    } catch {
      at = null;
    }
    if (at !== null && at >= start && at <= now + 86_400_000) n++;
  }
  return n;
}
