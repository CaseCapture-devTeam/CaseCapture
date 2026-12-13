import type { Specialty } from '@/features/specialties/catalog';

/**
 * The parts of a specialty a dentist can change in "My specialty templates": the suggestion lists and the photo setup.
 * The name, icon, section titles and clinical widgets stay the owner's (they follow the standard version).
 */
export const SECTION_KEYS = ['problem', 'steps', 'plan', 'findings', 'cc', 'caseTypes', 'photoCats', 'shots'] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];
export type Sections = Pick<Specialty, SectionKey>;

/** A copy of just the editable sections (what the standard looked like when the template was made or last updated). */
export const sectionsOf = (sp: Pick<Specialty, SectionKey>): Sections => ({
  problem: sp.problem.map((c) => ({ ...c, presets: [...c.presets] })),
  steps: sp.steps.map((c) => ({ ...c, presets: [...c.presets] })),
  plan: sp.plan.map((r) => ({ ...r, presets: [...r.presets], why: [...(r.why ?? [])] })),
  findings: [...sp.findings],
  cc: [...sp.cc],
  caseTypes: [...sp.caseTypes],
  photoCats: sp.photoCats.map((c) => ({ ...c })),
  shots: sp.shots.map((s) => ({ ...s })),
});

/** The next unused slot of each column list (a slot is never handed out twice, so removed columns' data never lands in a new one). */
export interface NextSlots {
  problem: number;
  steps: number;
}
