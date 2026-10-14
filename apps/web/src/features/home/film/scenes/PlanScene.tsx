import { useTranslation } from 'react-i18next';
import { ArrowDown, Check, CircleDot, ClipboardList, Circle, ListChecks } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { mv, PANEL, rise as riseBy, type SceneProps } from './common';

const ROWS_AT = 0;
const ROW_STEP = 220;
const STEPS_AT = 0;
const STEP_STEP = 120;
const TICK_AT = 2300;
const TICK_STEP = 450;

type StepState = 'done' | 'now' | 'next';

/** One line of the plan, with the problem it answers (the reason written for it) above it. */
interface Row {
  problem: string;
  treatment: string;
}

/**
 * "A plan with steps": the card is full from its first moment. The problems of the sample case come with the treatments chosen for them (each plan line with the
 * reason written for it), then the steps those treatments wrote appear one after another and the first ones are ticked off.
 */
export function PlanScene({ set, t, still, gentle, rtl }: SceneProps) {
  const { t: tr } = useTranslation();
  const { plan, problem, keyFindings, steps: allSteps } = set.data;
  // where a plan line has no written reason, the problem list names what it answers
  const problems = [...problem.flatMap((c) => c.chips.map((chip) => `${c.label}: ${chip}`)), ...keyFindings.map((k) => k.text)];
  const rows: Row[] = plan.slice(0, 3).map((r, i) => ({ problem: r.why || problems[i] || r.label, treatment: `${r.label}: ${r.values.join(' · ')}` }));
  const steps = allSteps.slice(0, 3);
  const doneTarget = Math.min(2, Math.max(0, steps.length - 1));
  const stateOf = (i: number): StepState => {
    if (i < doneTarget && t >= TICK_AT + i * TICK_STEP) return 'done';
    if (i === doneTarget && t >= TICK_AT + doneTarget * TICK_STEP) return 'now';
    return 'next';
  };
  const done = steps.filter((_, i) => stateOf(i) === 'done').length;
  const pct = steps.length ? Math.round((done / steps.length) * 100) : 0;
  const rise = (on: boolean) => ({ ...mv(still, 420, gentle), opacity: on ? 1 : 0, transform: on ? 'none' : `translateY(${riseBy(gentle, 10)}px)` });
  const badge: Record<StepState, string> = { done: 'bg-ok-fill text-white', now: 'bg-accent text-on-accent', next: 'bg-surface-3 text-ink-3' };
  const word: Record<StepState, string> = { done: 'text-ok', now: 'text-accent-text', next: 'text-ink-3' };

  return (
    <div className={cx(PANEL, 'flex flex-col gap-1.5 !p-2.5')} data-scene="plan" dir={rtl ? 'rtl' : 'ltr'}>
      <div className="flex items-center gap-1.5 text-[13px] font-bold text-ink">
        <span className="grid size-6 place-items-center rounded-lg bg-accent-soft text-accent-text">
          <ClipboardList className="size-3.5" aria-hidden />
        </span>
        {tr('home.film.scene.plan')}
      </div>
      <div className="flex flex-col gap-1.5" data-part="plan-rows">
        {rows.map((r, i) => (
          <div key={r.treatment} className="rounded-lg border border-line bg-surface-2 px-2.5 py-1" style={rise(t >= ROWS_AT + i * ROW_STEP)}>
            <p className="line-clamp-1 text-[10.5px] font-semibold leading-snug text-ink-3">{r.problem}</p>
            <p className="flex items-center gap-1 text-[12.5px] font-bold leading-snug text-ink">
              <ArrowDown className="size-3 shrink-0 text-accent-text" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{r.treatment}</span>
            </p>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-1.5 pt-0.5 text-[13px] font-bold text-ink" style={rise(t >= STEPS_AT)}>
        <span className="grid size-6 place-items-center rounded-lg bg-accent-soft text-accent-text">
          <ListChecks className="size-3.5" aria-hidden />
        </span>
        {tr('home.film.scene.steps')}
      </div>
      <ul className="flex flex-col gap-1" data-part="plan-steps">
        {steps.map((s, i) => {
          const st = stateOf(i);
          return (
            <li key={s.name} className={cx('flex items-center gap-2 rounded-lg border px-2 py-1', st === 'now' ? 'border-accent bg-accent-soft' : 'border-line bg-surface')} style={rise(t >= STEPS_AT + 100 + i * STEP_STEP)}>
              <span className={cx('grid size-5 shrink-0 place-items-center rounded-full', badge[st])}>
                {st === 'done' ? <Check className="size-3" strokeWidth={3.5} aria-hidden /> : st === 'now' ? <CircleDot className="size-3" aria-hidden /> : <Circle className="size-3" aria-hidden />}
              </span>
              <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-ink">{s.name}</span>
              <span className={cx('shrink-0 text-[11px] font-bold', word[st])}>{tr(`home.film.scene.${st}`)}</span>
            </li>
          );
        })}
      </ul>
      <div className="mt-auto flex items-center gap-2" style={rise(t >= STEPS_AT + 400)}>
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3">
          <div className="h-full rounded-full bg-ok-fill" style={{ ...mv(still, 500, gentle), width: `${pct}%` }} />
        </div>
        <span className="shrink-0 text-[11.5px] font-bold text-ink-2">{tr('home.film.scene.stepsDone', { done, total: steps.length })}</span>
      </div>
    </div>
  );
}
