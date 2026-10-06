import { Camera, ClipboardList, FileDown, Flag, ListChecks, ListTree, MessageSquareQuote, NotebookPen, Stethoscope, UserRound, type LucideIcon } from 'lucide-react';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { justifyKey } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { KNOWN_WIDGET_IDS, isPlanStepWidget } from '@casecapture/shared';
import { removedWithData, toolHasData } from '@/features/specialties/widgets/effective';
import { hasAddedSteps } from '../journey';

export type StepId = 'photos' | 'patient' | 'clinical' | 'findings' | 'problem' | 'plan' | 'justify' | 'steps' | 'notes' | 'export';

export interface StepDef {
  id: StepId;
  icon: LucideIcon;
  /** Optional steps don't count towards progress. */
  optional?: boolean;
  done: (c: CaseRecord, photos: PhotoRecord[]) => boolean;
}

/** The tools the app has a form for: the shared catalogue (a test keeps it equal to the tool files), so the steps never need the tools loaded. */
const HAS_FORM: ReadonlySet<string> = new Set(KNOWN_WIDGET_IDS);

const planValues = (c: CaseRecord) => c.plan.flatMap((r) => r.values.map((v) => [r.label, v] as const));

/**
 * The editor steps in the order the dentist works through them: photos and patient, then the clinical records (tooth chart,
 * cephalometric table...), then the key findings and complaints, then the problem list, the plan and its steps. The clinical
 * step comes before the findings because its suggestion chips feed the findings, the problem list and the plan. It is optional
 * (not counted in progress) and only exists for a specialty that has at least one clinical tool with an editor.
 */
export function stepsFor(sp: Specialty, widgets?: Record<string, unknown>, keepClinical = false): StepDef[] {
  // A template that dropped every tool still has the step for a case that holds data in one of them (it shows what the case keeps).
  // A tool whose form sits inside the Treatment plan step (the planning tooth chart) never makes the Clinical step exist or count as done.
  const hasClinical = sp.widgets.some((w) => HAS_FORM.has(w) && !isPlanStepWidget(w)) || keepClinical || removedWithData(sp, widgets).some((id) => !isPlanStepWidget(id));
  const list: (StepDef | false)[] = [
    { id: 'photos', icon: Camera, done: (_c, p) => p.length > 0 },
    { id: 'patient', icon: UserRound, done: (c) => !!c.patient.name.trim() && !!c.patient.cc.trim() },
    hasClinical && { id: 'clinical', icon: Stethoscope, optional: true, done: (c) => Object.entries(c.widgets ?? {}).some(([id, v]) => !isPlanStepWidget(id) && toolHasData(sp, id, v)) },
    { id: 'findings', icon: Flag, done: (c) => c.findings.some((f) => f.text.trim()) },
    { id: 'problem', icon: ListTree, done: (c) => Object.values(c.problem).some((x) => x.length > 0) },
    { id: 'plan', icon: ClipboardList, done: (c) => planValues(c).length > 0 },
    {
      id: 'justify',
      icon: MessageSquareQuote,
      optional: true,
      done: (c) => {
        const v = planValues(c);
        return v.length > 0 && v.every(([l, x]) => (c.justify[justifyKey(l, x)] || '').trim());
      },
    },
    { id: 'steps', icon: ListChecks, done: (c) => Object.values(c.steps).some((x) => x.length > 0) || hasAddedSteps(c) },
    { id: 'notes', icon: NotebookPen, optional: true, done: (c) => c.notes.include },
    { id: 'export', icon: FileDown, done: (c) => !!c.exportedAt },
  ];
  return list.filter(Boolean) as StepDef[];
}
