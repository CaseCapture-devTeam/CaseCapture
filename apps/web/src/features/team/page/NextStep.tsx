import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Check, CircleCheck } from 'lucide-react';
import type { StageView } from '@/features/cases/journey';
import { Button, cx } from '@/ui/primitives';
import { batchesToAnswer } from '../charts/overlay';
import type { PageData } from './ctx';
import { Rich, bold } from './rich';
import { TeethBadge, stepNameOnly, useCaseTeeth } from './PlanSteps';

/** The first step still to do in the stages this colleague may tick (journey order), with the stage it belongs to. A skipped step is not "to do". */
export function nextStepOf(stages: readonly StageView[]): { stage: StageView; step: StageView['steps'][number] } | null {
  for (const stage of stages) {
    const step = stage.steps.find((s) => s.status === 'planned');
    if (step) return { stage, step };
  }
  return null;
}

/** The names of the stages, said as one list ("A, B and C" / "أ و ب و ج"). */
function nameList(names: string[], lang: string): string {
  try {
    return new Intl.ListFormat(lang, { style: 'long', type: 'conjunction' }).format(names);
  } catch {
    return names.join(', ');
  }
}

const SHELL = 'flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-[var(--radius)] border border-accent/40 bg-accent-soft/40 p-4 outline-none sm:px-5';
const LABEL = 'text-[12px] font-bold uppercase tracking-wide text-accent-text';

/**
 * "Your part", ONE card for what this person does on the case and what comes next (the Overview and Track tabs have it; it used to be two: a strip in the header and "Your next step").
 *  - a colleague who may tick a stage: "YOUR PART · <stage>", then "Next <teeth badge> <step>", a button that ticks it (the same write as a tap on the step in Track; the card then moves
 *    on to the next one) and a quiet way into the stage. When nothing is left it says so;
 *  - the lead, when suggestions or tooth-chart additions wait for him: how many, and Review (it brings them into view);
 *  - a colleague who owns no stage: one line saying they can comment and suggest everywhere;
 *  - a viewer: nothing (the header already says they can only view).
 * The step's teeth are the small teeth badge the editor uses (never a long list). `tour`: it carries the tour's "my stage" anchor (off in Track, where the stage card has it).
 */
export function YourPartCard({ data, tour = true }: { data: PageData; tour?: boolean }) {
  const { t } = useTranslation();
  const { myStages, actions, view, isLead } = data;
  const tt = useCaseTeeth(data);
  const next = useMemo(() => nextStepOf(myStages), [myStages]);
  const hasSteps = myStages.some((s) => s.steps.length > 0);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null);
  const afterTick = useRef(false);

  // The button goes away with the last step: keep the keyboard on the card instead of losing it.
  useEffect(() => {
    if (!next && afterTick.current) {
      afterTick.current = false;
      box.current?.focus({ preventScroll: true });
    }
  }, [next]);

  if (myStages.length > 0) {
    const mark = async () => {
      if (!next || busy) return;
      setBusy(true);
      afterTick.current = true;
      try {
        await actions.tick(next.stage, next.step, 'done');
      } finally {
        setBusy(false);
      }
    };
    const openStage = (stage: StageView) => (
      <Button variant="ghost" icon={<ArrowRight className="size-4 rtl:rotate-180" />} onClick={() => data.goStage(stage.id)} data-testid="next-open-stage">
        {t('team.page.next.openStage', { count: myStages.length })}
      </Button>
    );
    const label = t('team.page.next.partIn', { stages: nameList(myStages.map((s) => s.title), data.lang) });
    const name = next ? stepNameOnly(data.say(next.step.text), next.step.teeth, tt.system) : '';
    return (
      <section ref={box} tabIndex={-1} aria-label={t('team.page.next.region')} {...(tour ? { 'data-tour': 'my-stage' } : {})} data-testid="next-step" className={SHELL}>
        <div className="min-w-0 flex-1 basis-64" aria-live="polite">
          <p className={LABEL} data-testid="next-step-label">
            {label}
          </p>
          {next ? (
            <>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-semibold text-ink-3">
                {t('team.page.next.next')}
                {next.step.teeth.length > 0 && <TeethBadge teeth={next.step.teeth} tt={tt} lang={data.lang} />}
              </p>
              <p className="mt-0.5 break-words text-[15px] leading-snug text-ink" data-testid="next-step-text">
                <Rich text={myStages.length > 1 ? t('team.page.next.line', { step: bold(name), stage: next.stage.title }) : bold(name)} />
              </p>
            </>
          ) : (
            <p className="mt-1.5 flex items-center gap-2.5 text-[15px] font-semibold text-ink" data-testid="next-step-finished">
              <CircleCheck className="size-5 shrink-0 text-ok" aria-hidden />
              {hasSteps ? t('team.page.next.finished') : t('team.page.next.nothingYet')}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
          {next && (
            <Button variant="primary" icon={<Check className="size-4" />} onClick={() => void mark()} disabled={busy} data-testid="next-mark-done">
              {t('team.page.next.markDone')}
            </Button>
          )}
          {openStage(next ? next.stage : myStages[0]!)}
        </div>
      </section>
    );
  }

  // the lead: only when something waits for his decision (suggestions, or a colleague's tooth-chart additions)
  const charts = isLead ? batchesToAnswer(view).length : 0;
  const open = view.openProposals + charts;
  if (isLead && open > 0) {
    const what = bold(t(charts === 0 ? 'team.page.part.suggestionsN' : view.openProposals === 0 ? 'team.charts.part.additionsN' : 'team.charts.part.itemsN', { count: open }));
    return (
      <PartLine label={t('team.page.part.leadLabel')} action={{ label: t('team.page.part.review'), go: data.review }}>
        <Rich text={t('team.page.part.leadWaiting', { count: open, what })} />
      </PartLine>
    );
  }
  // a colleague with no stage of their own can still comment and suggest anywhere
  if (view.viewerRole === 'contributor') {
    return <PartLine label={t('team.page.part.label')}>{t('team.page.part.none')}</PartLine>;
  }
  return null;
}

/** The slim form of the card: its label, one sentence and (for the lead) the one button. */
function PartLine({ label, action, children }: { label: string; action?: { label: string; go: () => void }; children: ReactNode }) {
  return (
    <section data-testid="team-part" className={cx(SHELL, 'py-3')}>
      <div className="min-w-0 flex-1 basis-64">
        <p className={LABEL}>{label}</p>
        <p className="mt-0.5 text-[14px] leading-snug text-ink">{children}</p>
      </div>
      {action && (
        <Button variant="primary" icon={<ArrowRight className="size-4 rtl:rotate-180" />} onClick={action.go} data-testid="team-part-go">
          {action.label}
        </Button>
      )}
    </section>
  );
}

/** Kept for the callers that still use the old name. */
export const NextStepStrip = YourPartCard;
