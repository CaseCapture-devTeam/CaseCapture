import type { CaseRecord } from '@/domain/types';
import { editedOf } from '@/domain/edited';

/**
 * The "getting started" checklist. Everything is worked out from what is already on this device (cases and which cases
 * have photos), so it is correct after a restore from backup and needs no network. Pure: no React, no database.
 */

export const CHECKLIST_STEPS = ['photos', 'patient', 'export', 'share', 'backup'] as const;
export type ChecklistStepId = (typeof CHECKLIST_STEPS)[number];

type CaseLike = Pick<CaseRecord, 'id' | 'patient' | 'plan' | 'exportedAt' | 'deletedAt' | 'updatedAt' | 'editedAt' | 'autoAt'> & { sharedAt?: number | null };

export interface ChecklistStep {
  id: ChecklistStepId;
  done: boolean;
  /** The case this step should open (the most useful one for it); null = there is no case yet, so create one. */
  caseId: string | null;
}

export interface ChecklistState {
  steps: ChecklistStep[];
  done: number;
  total: number;
  allDone: boolean;
  /** How many (not deleted) cases have been exported. */
  exported: number;
}

/** Name filled and at least one treatment-plan value typed. */
export const isPatientAndPlanFilled = (c: Pick<CaseRecord, 'patient' | 'plan'>): boolean =>
  c.patient.name.trim() !== '' && c.plan.some((row) => row.values.some((v) => v.trim() !== ''));

export interface ChecklistOptions {
  /** Only given when the Google Drive backup is available for this dentist: adds the "Back up" step (done = connected). */
  backup?: { connected: boolean } | null;
}

/** `photos` only needs the owning case of each photo (never load the pictures for this). */
export function checklistState(cases: readonly CaseLike[], photos: readonly { caseId: string }[], opts: ChecklistOptions = {}): ChecklistState {
  const live = cases.filter((c) => !c.deletedAt).sort((a, b) => editedOf(b) - editedOf(a));
  const withPhotos = new Set(photos.map((p) => p.caseId));
  const latest = (pred: (c: CaseLike) => boolean): string | null => live.find(pred)?.id ?? null;
  const hasPhotos = (c: CaseLike) => withPhotos.has(c.id);
  const filled = (c: CaseLike) => hasPhotos(c) && isPatientAndPlanFilled(c);
  const exported = (c: CaseLike) => !!c.exportedAt;

  const steps: ChecklistStep[] = [
    { id: 'photos', done: live.some(hasPhotos), caseId: latest((c) => !hasPhotos(c)) },
    { id: 'patient', done: live.some(filled), caseId: latest((c) => hasPhotos(c) && !filled(c)) ?? latest(() => true) },
    { id: 'export', done: live.some(exported), caseId: latest(filled) ?? latest(hasPhotos) ?? latest(() => true) },
    { id: 'share', done: live.some((c) => exported(c) && !!c.sharedAt), caseId: latest(exported) },
    // Not tied to a case: it opens the Drive card in Settings.
    ...(opts.backup ? [{ id: 'backup' as const, done: opts.backup.connected, caseId: null }] : []),
  ];
  const done = steps.filter((s) => s.done).length;
  return { steps, done, total: steps.length, allDone: done === steps.length, exported: live.filter(exported).length };
}

/** Where a step sends the dentist: the right page of the case, or null when a case must be created first. */
export function stepPath(step: ChecklistStep): string | null {
  if (step.id === 'backup') return '/settings/data';
  if (!step.caseId) return null;
  switch (step.id) {
    case 'photos':
      return `/cases/${step.caseId}/photos`;
    case 'patient':
      return `/cases/${step.caseId}/patient`;
    default:
      return `/cases/${step.caseId}/export`;
  }
}

/** Show the card only to dentists who are still getting started: switched on, not dismissed, not finished, fewer than 3 cases exported. */
export function shouldShowChecklist(state: ChecklistState, opts: { enabled: boolean; dismissed: boolean }): boolean {
  return opts.enabled && !opts.dismissed && !state.allDone && state.exported < 3;
}
