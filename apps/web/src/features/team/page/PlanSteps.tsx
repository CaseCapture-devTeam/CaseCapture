import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Lightbulb } from 'lucide-react';
import { useAccountPref } from '@/features/prefs/accountPref';
import type { StageView } from '@/features/cases/journey';
import { NUMBERING_SYSTEMS, toothText, type NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { Button, Card } from '@/ui/primitives';
import type { PageData } from './ctx';

/** The teeth a step is about, as the small badge after it ("16", "16, 26", "16, 26, 36 ..."), in the numbering the case's charts use. Digits never mirror. */
function TeethBadge({ teeth, system }: { teeth: readonly string[]; system: NumberingSystem }) {
  if (teeth.length === 0) return null;
  const shown = teeth.slice(0, 3).map((f) => toothText(f, system)).join(', ') + (teeth.length > 3 ? ' …' : '');
  return (
    <span data-step-badge dir="ltr" className="inline-flex shrink-0 items-center rounded-md bg-surface-2 px-1.5 py-0.5 text-[12px] font-semibold tabular-nums text-ink-2">
      {shown}
    </span>
  );
}

/** "16, 26" in the given numbering. */
export const teethLine = (fdis: readonly string[], system: NumberingSystem): string => fdis.map((f) => toothText(f, system)).join(', ');

/** Does the step's name already say its teeth (a step made from the plan is called "Extraction: 16")? Then they need not be said again next to it. */
export const nameSaysTeeth = (text: string, fdis: readonly string[], system: NumberingSystem): boolean => text.toLowerCase().includes(teethLine(fdis, system).toLowerCase());

/** The tooth numbering of the case: its charts say, else the viewer's saved preference. */
export function useCaseNumbering(data: PageData): NumberingSystem {
  const [pref] = useAccountPref('toothNumbering');
  const { chainBody } = data;
  return planChartContext(chainBody.widgets, parseToothPlan(chainBody.widgets?.teethPlan), pref && NUMBERING_SYSTEMS.includes(pref) ? pref : 'FDI').system;
}

/**
 * "Treatment steps, in order": the journey's stages as columns of numbered steps, each with the teeth it is about. The read-only face of the editor's Plan chapter: nothing
 * is ticked or edited here (ticking is in Track). A person who may suggest gets "Suggest a change" under each column, the same sheet as in Track.
 */
export function PlanSteps({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const titleId = useId();
  const { view, actions } = data;
  const system = useCaseNumbering(data);
  return (
    <Card as="section" aria-labelledby={titleId} data-testid="plan-steps" className="flex flex-col gap-4 p-4 sm:p-5">
      <div>
        <h3 id={titleId} className="text-[16px] font-bold text-ink">
          {t('cycle.stepsTitle')}
        </h3>
        <p className="mt-0.5 text-[13px] text-ink-3">{t('cycle.stepsHint')}</p>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] items-start gap-4">
        {view.journey.stages.map((stage, i) => (
          <StageColumn key={stage.id} stage={stage} index={i} system={system} canSuggest={view.canPropose} onSuggest={() => actions.suggest(stage)} />
        ))}
      </div>
    </Card>
  );
}

function StageColumn({ stage, index, system, canSuggest, onSuggest }: { stage: StageView; index: number; system: NumberingSystem; canSuggest: boolean; onSuggest: () => void }) {
  const { t } = useTranslation();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} data-plan-stage={stage.id} className="rounded-[var(--radius)] border border-line bg-surface-2 p-3 sm:p-4">
      <div className="mb-3 flex items-center gap-2.5">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-[12px] font-bold text-accent-text">{index + 1}</span>
        <h4 id={headingId} className="min-w-0 flex-1 break-words text-[14.5px] font-bold text-ink">
          {stage.title}
        </h4>
        {stage.steps.length > 0 && (
          <span data-stage-count className="shrink-0 text-[13px] font-semibold text-ink-3 tnum">
            {t('cycle.stageSteps', { count: stage.steps.length })}
          </span>
        )}
      </div>
      {stage.steps.length === 0 ? (
        <p className="text-[13.5px] text-ink-3">{t('team.stage.noSteps')}</p>
      ) : (
        <ol className="flex flex-col gap-1.5">
          {stage.steps.map((s, i) => (
            <li key={s.key} data-step={s.key} className="flex min-h-11 items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
              <span aria-hidden className="w-5 shrink-0 text-center text-[12px] font-semibold text-ink-3 tnum">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1 break-words text-[14px] text-ink">{s.text}</span>
              <TeethBadge teeth={s.teeth} system={system} />
            </li>
          ))}
        </ol>
      )}
      {canSuggest && (
        <div className="mt-3">
          <Button variant="secondary" icon={<Lightbulb className="size-4" />} onClick={onSuggest} className="max-sm:w-full">
            {t('team.suggest.button')}
          </Button>
        </div>
      )}
    </section>
  );
}
