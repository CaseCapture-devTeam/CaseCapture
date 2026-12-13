import type { ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { deriveJourney } from '@/features/cases/journey';
import { coverageOf } from '@/features/cases/cycle/coverage';
import { pairOf, type PhotoMeta } from '@/features/patientPage/photos';

/**
 * Which cases may go on a public portfolio: only a case that is COMPLETELY TREATED, so a visitor never reads about a case that is still half way.
 * Completed status, every step of its journey done, every problem has its treatment, and a before / after pair of pictures. Pure: reads the case only.
 * A case that is not ready says why in one plain reason (the first that applies, in the order a dentist would fix them), shown beside it in the picker.
 */

export type NotReady =
  | { kind: 'no_steps' }
  | { kind: 'steps_left'; n: number }
  | { kind: 'untreated'; n: number }
  | { kind: 'no_before' }
  | { kind: 'no_after' }
  | { kind: 'not_completed' };

export type Eligibility = { ready: true; before: string; after: string } | { ready: false; reason: NotReady };

export function portfolioEligibility(c: CaseRecord, sp: Specialty, tree: ToothOptionTree, photos: readonly PhotoMeta[]): Eligibility {
  const view = deriveJourney(c, sp);
  if (view.stepsTotal === 0) return { ready: false, reason: { kind: 'no_steps' } };
  const left = view.stepsTotal - view.stepsDone;
  if (left > 0) return { ready: false, reason: { kind: 'steps_left', n: left } };
  const coverage = coverageOf(c, sp, tree, 'en', { view });
  // (only the problems on teeth wait here: a problem that is not tied to a tooth is planned in its own pop-up and never keeps a finished case off the portfolio)
  const untreated = coverage.rows.filter((r) => r.status && r.status !== 'planned' && !r.skipped).length;
  if (untreated > 0) return { ready: false, reason: { kind: 'untreated', n: untreated } };
  const pair = pairOf(c, sp, photos);
  if (!pair.before) return { ready: false, reason: { kind: 'no_before' } };
  if (!pair.after) return { ready: false, reason: { kind: 'no_after' } };
  if (c.status !== 'completed') return { ready: false, reason: { kind: 'not_completed' } };
  return { ready: true, before: pair.before, after: pair.after };
}
