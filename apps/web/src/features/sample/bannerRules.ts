/** Which of the banner's lines belongs to a step (pure; the words are `sample.banner.*`). */
import type { StepId } from '@/features/cases/editor/steps';

export type BannerLine = 'photos' | 'patient' | 'diagnose' | 'plan' | 'track' | 'steps' | 'notes' | 'clinical' | 'findings' | 'problem' | 'justify' | 'export' | 'exportDone';

const BY_STEP: Record<StepId, BannerLine> = {
  photos: 'photos',
  patient: 'patient',
  diagnose: 'diagnose',
  plan: 'plan',
  track: 'track',
  steps: 'steps',
  notes: 'notes',
  clinical: 'clinical',
  findings: 'findings',
  problem: 'problem',
  justify: 'justify',
  export: 'export',
};

/** The line for a step; on the export step it says what the files are once they are on screen. */
export function bannerLineKey(step: StepId, filesShown: boolean): BannerLine {
  return step === 'export' && filesShown ? 'exportDone' : (BY_STEP[step] ?? 'photos');
}
