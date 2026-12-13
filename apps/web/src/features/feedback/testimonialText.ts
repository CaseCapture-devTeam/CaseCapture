import { PORTFOLIO_TESTIMONIAL_MAX } from '@casecapture/shared';
import type { Patient } from '@/domain/types';
import { leaksPatient } from '@/features/portfolio/build';
import { isShortening } from './testimonials';

/**
 * What may not be shown, checked against the case's patient. Kept apart from `testimonials.ts` on purpose: this needs the portfolio's name check (`leaksPatient`), which sits in the heavy part of the app, and
 * `testimonials.ts` is read by Home, which must start without it. Only the feedback page and its dialog import this file.
 */

export type TextProblem = 'empty' | 'too_long' | 'not_shortening' | 'patient_named';

/** Why `text` cannot be shown, or null when it can. */
export function textProblem(original: string, text: string, patient: Pick<Patient, 'name' | 'phone' | 'fileNo' | 'dob' | 'age'>): TextProblem | null {
  const t = text.trim();
  if (!t) return 'empty';
  if (t.length > PORTFOLIO_TESTIMONIAL_MAX) return 'too_long';
  if (t !== original.trim() && !isShortening(original, t)) return 'not_shortening';
  if (leaksPatient(t, patient)) return 'patient_named';
  return null;
}
