import { getSpecialty } from '@/app/stores';
import type { StageView } from '@/features/cases/journey';
import type { Specialty } from '@/features/specialties/catalog';
import { slotKey } from '@/features/templates/identity';

/** The steps a colleague may be offered for a stage: the stage's own presets (a phase's column, or all of an added stage's specialty). */
export function presetsFor(stage: StageView, sp: Pick<Specialty, 'steps'>, specialtyOf: (id: string) => Pick<Specialty, 'steps'> = getSpecialty): string[] {
  if (stage.kind === 'added') return stage.noSuggest ? [] : [...new Set(specialtyOf(stage.specialty).steps.flatMap((col) => col.presets))];
  const slot = stage.id.slice(2);
  return sp.steps.find((col, i) => slotKey(col, i) === slot)?.presets ?? [];
}
