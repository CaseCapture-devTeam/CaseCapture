import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Lightbulb } from 'lucide-react';
import { useAccountPref } from '@/features/prefs/accountPref';
import type { StageView } from '@/features/cases/journey';
import { NUMBERING_SYSTEMS, toothText, type Dentition, type NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { groupTextOf, groupWordingsOf } from '@/features/specialties/widgets/teeth/toothGroups';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { Button, Card } from '@/ui/primitives';
import type { PageData } from './ctx';

/** The numbering and the dentition of the case: what its planning chart draws, else the viewer's saved numbering (the editor reads them the same way). */
export interface CaseTeeth {
  system: NumberingSystem;
  dentition: Dentition;
}
export function useCaseTeeth(data: PageData): CaseTeeth {
  const [pref] = useAccountPref('toothNumbering');
  const { chainBody } = data;
  const ctx = planChartContext(chainBody.widgets, parseToothPlan(chainBody.widgets?.teethPlan), pref && NUMBERING_SYSTEMS.includes(pref) ? pref : 'FDI', chainBody.specialty === 'pedo' ? 'mixed' : 'permanent');
  return { system: ctx.system, dentition: ctx.dentition };
}

/** "16, 26" in the given numbering. */
export const teethLine = (fdis: readonly string[], system: NumberingSystem): string => fdis.map((f) => toothText(f, system)).join(', ');

/** The teeth of a step in a few words: the group they are ("Full mouth", "Upper arch"), else the numbers ("16, 26"). `group` tells which, so numbers keep their left-to-right order. */
export function teethWords(fdis: readonly string[], opts: CaseTeeth & { lang: 'en' | 'ar' }): { text: string; group: boolean } {
  const group = groupTextOf(fdis, opts.dentition, opts.lang);
  return group ? { text: group, group: true } : { text: teethLine(fdis, opts.system), group: false };
}

/** Does the step's name already say its teeth (a step made from the plan is called "Extraction: 16", or "Crown: full mouth")? Then they need not be said again next to it. */
export const nameSaysTeeth = (text: string, fdis: readonly string[], system: NumberingSystem): boolean => {
  const name = text.toLowerCase();
  return name.includes(teethLine(fdis, system).toLowerCase()) || groupWordingsOf(fdis).some((w) => name.includes(w.toLowerCase()));
};

/** The teeth a step is about, as the small badge after it: the group's words, else the first three numbers ("16, 26, 36 ..."). Numbers never mirror. */
function TeethBadge({ teeth, tt, lang }: { teeth: readonly string[]; tt: CaseTeeth; lang: 'en' | 'ar' }) {
  if (teeth.length === 0) return null;
  const group = groupTextOf(teeth, tt.dentition, lang);
  const shown = group ?? teeth.slice(0, 3).map((f) => toothText(f, tt.system)).join(', ') + (teeth.length > 3 ? ' …' : '');
  return (
    <span data-step-badge {...(group ? {} : { dir: 'ltr' })} title={group ? teethLine(teeth, tt.system) : undefined} className="inline-flex shrink-0 items-center rounded-md bg-surface-2 px-1.5 py-0.5 text-[12px] font-semibold tabular-nums text-ink-2">
      {shown}
    </span>
  );
}

/**
 * "Treatment steps, in order": the journey's stages as columns of numbered steps, each with the teeth it is about. The read-only face of the editor's Plan chapter: nothing
 * is ticked or edited here (ticking is in Track). A person who may suggest gets "Suggest a change" under each column, the same sheet as in Track.
 */
export function PlanSteps({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const titleId = useId();
  const { view, actions, lang } = data;
  const tt = useCaseTeeth(data);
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
          <StageColumn key={stage.id} stage={stage} index={i} tt={tt} lang={lang} say={data.say} canSuggest={view.canPropose} link={!!data.link} onSuggest={() => actions.suggest(stage)} />
        ))}
      </div>
    </Card>
  );
}

function StageColumn({ stage, index, tt, lang, say, canSuggest, link, onSuggest }: { stage: StageView; index: number; tt: CaseTeeth; lang: 'en' | 'ar'; say: (text: string) => string; canSuggest: boolean; link: boolean; onSuggest: () => void }) {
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
              <span className="min-w-0 flex-1 break-words text-[14px] text-ink">{say(s.text)}</span>
              <TeethBadge teeth={s.teeth} tt={tt} lang={lang} />
            </li>
          ))}
        </ol>
      )}
      {canSuggest && (
        <div className="mt-3">
          <Button variant="secondary" icon={<Lightbulb className="size-4" />} onClick={onSuggest} className="max-sm:w-full">
            {t(link ? 'team.link.sheet.open' : 'team.suggest.button')}
          </Button>
        </div>
      )}
    </section>
  );
}
