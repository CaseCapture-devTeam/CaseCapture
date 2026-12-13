import { scrollBehavior } from '@/features/motion/motion';

/**
 * Take the dentist from the records to the problems list ("Next: Diagnosis" after the last tool, the small chip under the records on a screen
 * where the list sits below them). Brings the list's card into view, without a smooth scroll only when Motion is Off, and
 * (with `focus`) puts the keyboard focus on the list's heading so the next key press starts there.
 */
export function goToDiagnosis(opts: { focus?: boolean } = {}): void {
  document.querySelector<HTMLElement>('[data-diagnosis]')?.scrollIntoView?.({ block: 'start', behavior: scrollBehavior() });
  if (opts.focus) document.getElementById('diagnosis-title')?.focus({ preventScroll: true });
}
