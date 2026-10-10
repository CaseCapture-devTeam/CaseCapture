import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Check, CircleCheck } from 'lucide-react';
import type { StageView } from '@/features/cases/journey';
import { Button } from '@/ui/primitives';
import type { PageData } from './ctx';
import { Rich, bold } from './rich';

/** The first step still to do in the stages this colleague may tick (journey order), with the stage it belongs to. A skipped step is not "to do". */
export function nextStepOf(stages: readonly StageView[]): { stage: StageView; step: StageView['steps'][number] } | null {
  for (const stage of stages) {
    const step = stage.steps.find((s) => s.status === 'planned');
    if (step) return { stage, step };
  }
  return null;
}

/**
 * "Your next step", at the top of the Overview for a colleague who may tick at least one stage: the one step to do next, a button that ticks it (the same
 * write as a tap on the step in the Track tab; the strip then moves on to the next one) and a way into the stage. When nothing is left it says so. `tour`: it carries the tour's "my stage" anchor (off in Track, where the stage card has it).
 */
export function NextStepStrip({ data, tour = true }: { data: PageData; tour?: boolean }) {
  const { t } = useTranslation();
  const { myStages, actions } = data;
  const next = useMemo(() => nextStepOf(myStages), [myStages]);
  const hasSteps = myStages.some((s) => s.steps.length > 0);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null);
  const afterTick = useRef(false);

  // The button goes away with the last step: keep the keyboard on the strip instead of losing it.
  useEffect(() => {
    if (!next && afterTick.current) {
      afterTick.current = false;
      box.current?.focus({ preventScroll: true });
    }
  }, [next]);

  if (myStages.length === 0) return null;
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

  return (
    <section
      ref={box}
      tabIndex={-1}
      aria-label={t('team.page.next.region')}
      {...(tour ? { 'data-tour': 'my-stage' } : {})}
      data-testid="next-step"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-[var(--radius)] border border-accent/40 bg-accent-soft/40 p-4 outline-none sm:p-5"
    >
      {next ? (
        <>
          <div className="min-w-0 flex-1 basis-64" aria-live="polite">
            <p className="text-[12.5px] font-semibold text-accent-text">{t('team.page.next.label')}</p>
            <p className="mt-0.5 break-words text-[15px] leading-snug text-ink" data-testid="next-step-text">
              <Rich text={t('team.page.next.line', { step: bold(data.say(next.step.text)), stage: next.stage.title })} />
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" icon={<Check className="size-4" />} onClick={() => void mark()} disabled={busy} data-testid="next-mark-done">
              {t('team.page.next.markDone')}
            </Button>
            {openStage(next.stage)}
          </div>
        </>
      ) : (
        <>
          <p className="flex min-w-0 flex-1 basis-64 items-center gap-2.5 text-[15px] font-semibold text-ink" data-testid="next-step-finished">
            <CircleCheck className="size-5 shrink-0 text-ok" aria-hidden />
            {hasSteps ? t('team.page.next.finished') : t('team.page.next.nothingYet')}
          </p>
          {openStage(myStages[0]!)}
        </>
      )}
    </section>
  );
}
