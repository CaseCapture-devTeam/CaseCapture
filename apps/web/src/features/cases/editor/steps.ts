import { Camera, ClipboardList, FileDown, Flag, ListChecks, ListTree, MessageSquareQuote, NotebookPen, Route, Stethoscope, UserRound, type LucideIcon } from 'lucide-react';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { justifyKey } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { KNOWN_WIDGET_IDS, isPlanStepWidget } from '@casecapture/shared';
import { removedWithData, toolHasData } from '@/features/specialties/widgets/effective';
import { hasAddedSteps } from '../journey';

export type StepId = 'photos' | 'patient' | 'diagnose' | 'clinical' | 'findings' | 'problem' | 'plan' | 'justify' | 'steps' | 'track' | 'notes' | 'export';

/**
 * The owner's switch "Connected case flow" (the Console's Features group, key `cycle`). On: the editor has seven steps and the three chapters
 * Diagnose, Plan and Track; off: the earlier ten separate steps.
 */
export interface StepFlags {
  cycle: boolean;
}

export interface StepDef {
  id: StepId;
  icon: LucideIcon;
  /** Optional steps don't count towards progress. */
  optional?: boolean;
  done: (c: CaseRecord, photos: PhotoRecord[]) => boolean;
}

/** The tools the app has a form for: the shared catalogue (a test keeps it equal to the tool files), so the steps never need the tools loaded. */
const HAS_FORM: ReadonlySet<string> = new Set(KNOWN_WIDGET_IDS);

/**
 * The step a kind of work lives in, under the flow now in use: the ONE place that knows which id to link to. `kind` may be a step of either flow
 * (an address from an older link, a warning that says "go to the clinical records"). With the switch on, the clinical records, the key findings and
 * the problem list are all the Diagnose chapter, the justification belongs to Plan and the treatment steps are Track; with it off, `diagnose` is
 * the clinical records (or the key findings when the specialty has no clinical tool) and `track` is the treatment steps.
 */
export function stepFor(kind: StepId, flags: StepFlags, opts: { hasClinical?: boolean } = {}): StepId {
  if (flags.cycle) {
    if (kind === 'clinical' || kind === 'findings' || kind === 'problem') return 'diagnose';
    if (kind === 'justify') return 'plan';
    if (kind === 'steps') return 'track';
    return kind;
  }
  if (kind === 'diagnose') return opts.hasClinical === false ? 'findings' : 'clinical';
  if (kind === 'track') return 'steps';
  return kind;
}

const planValues = (c: CaseRecord) => c.plan.flatMap((r) => r.values.map((v) => [r.label, v] as const));

/**
 * Does the specialty have clinical records to show? A template that dropped every tool still has them for a case that holds data in one of the
 * tools (it shows what the case keeps). A tool whose form sits inside the Treatment plan step (the planning tooth chart) never makes the clinical
 * records exist or count as done.
 */
export const clinicalExists = (sp: Specialty, widgets?: Record<string, unknown>, keepClinical = false): boolean =>
  sp.widgets.some((w) => HAS_FORM.has(w) && !isPlanStepWidget(w)) || keepClinical || removedWithData(sp, widgets).some((id) => !isPlanStepWidget(id));

const clinicalDone = (sp: Specialty) => (c: CaseRecord) => Object.entries(c.widgets ?? {}).some(([id, v]) => !isPlanStepWidget(id) && toolHasData(sp, id, v));
const justifyDone = (c: CaseRecord) => {
  const v = planValues(c);
  return v.length > 0 && v.every(([l, x]) => (c.justify[justifyKey(l, x)] || '').trim());
};
const stepsDone = (c: CaseRecord) => Object.values(c.steps).some((x) => x.length > 0) || hasAddedSteps(c);

/**
 * The seven steps of the connected flow: photos, patient, the three chapters (Diagnose, Plan, Track), notes, export. Diagnose is done when anything
 * was found (a key finding, a problem, or a clinical record); Plan and Track keep today's rules. Notes stay optional; the other six are counted.
 */
function cycleSteps(sp: Specialty): StepDef[] {
  return [
    { id: 'photos', icon: Camera, done: (_c, p) => p.length > 0 },
    { id: 'patient', icon: UserRound, done: (c) => !!c.patient.name.trim() && !!c.patient.cc.trim() },
    {
      id: 'diagnose',
      icon: Stethoscope,
      done: (c) => c.findings.some((f) => f.text.trim()) || Object.values(c.problem).some((x) => x.length > 0) || clinicalDone(sp)(c),
    },
    { id: 'plan', icon: ClipboardList, done: (c) => planValues(c).length > 0 },
    { id: 'track', icon: Route, done: stepsDone },
    { id: 'notes', icon: NotebookPen, optional: true, done: (c) => c.notes.include },
    { id: 'export', icon: FileDown, done: (c) => !!c.exportedAt },
  ];
}

/**
 * The editor steps in the order the dentist works through them: photos and patient, then the clinical records (tooth chart,
 * cephalometric table...), then the key findings and complaints, then the problem list, the plan and its steps. The clinical
 * step comes before the findings because its suggestion chips feed the findings, the problem list and the plan. It is optional
 * (not counted in progress) and only exists for a specialty that has at least one clinical tool with an editor.
 */
export function stepsFor(sp: Specialty, widgets?: Record<string, unknown>, keepClinical = false, flags: StepFlags = { cycle: false }): StepDef[] {
  const hasClinical = clinicalExists(sp, widgets, keepClinical);
  if (flags.cycle) return cycleSteps(sp);
  const list: (StepDef | false)[] = [
    { id: 'photos', icon: Camera, done: (_c, p) => p.length > 0 },
    { id: 'patient', icon: UserRound, done: (c) => !!c.patient.name.trim() && !!c.patient.cc.trim() },
    hasClinical && { id: 'clinical', icon: Stethoscope, optional: true, done: clinicalDone(sp) },
    { id: 'findings', icon: Flag, done: (c) => c.findings.some((f) => f.text.trim()) },
    { id: 'problem', icon: ListTree, done: (c) => Object.values(c.problem).some((x) => x.length > 0) },
    { id: 'plan', icon: ClipboardList, done: (c) => planValues(c).length > 0 },
    {
      id: 'justify',
      icon: MessageSquareQuote,
      optional: true,
      done: justifyDone,
    },
    { id: 'steps', icon: ListChecks, done: stepsDone },
    { id: 'notes', icon: NotebookPen, optional: true, done: (c) => c.notes.include },
    { id: 'export', icon: FileDown, done: (c) => !!c.exportedAt },
  ];
  return list.filter(Boolean) as StepDef[];
}
