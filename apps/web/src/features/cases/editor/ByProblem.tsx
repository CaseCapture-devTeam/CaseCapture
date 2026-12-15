import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { useEditor } from '@/app/stores';
import { chipKey } from '@/lib/chipAlias';
import { Card, cx } from '@/ui/primitives';
import { ChipInput, type ChipValue } from '@/ui/ChipInput';
import type { MenuItem } from '@/ui/overlays';
import { STEP_FOR_WHOLE, type JourneyView, type StepView } from '../journey';
import { ProblemMark, Ring } from '../cycle/ProblemDot';
import { StepForRow, type StepForCtx } from '../cycle/StepFor';
import { groupByProblem, type ProblemGroup, type ProblemGroupStep } from '../cycle/stepLinks';
import { setStageChips, stageChips, tapStep } from './journeyActions';
import { StepPhotoSheet } from './StepPhotos';
import { StepTeethDialog, useCaseTeeth } from './StepTeeth';
import { useStepGroups } from './StepGroups';
import { useStepCare } from './StepCare';
import type { DraggedStep } from './stepDrop';
import { StepBadge, toastStepRemoved, trackChipAction, trackRowBelow, trackRowMenu, type ResolveRow, type TrackRowKit } from './TrackRow';
import { useEditorWords } from './useEditorWords';

/**
 * Track, "By problem": the same steps as under their stages, listed under the problem each one is for. One card for each problem (in the problem list's order) with its own progress
 * bar ("5 of 7 done"), then "The whole treatment" and "Not linked yet". A step that answers two problems is under both and says "also in" the other. The step rows are the Track chapter's own
 * rows (`TrackRow.tsx`): the tick, the date, the camera and the "…" menu do exactly what they do under a stage, and the step's stage is named under it.
 */
export function ByProblem({ view, ctx, next, onMoveStep }: { view: JourneyView; ctx: StepForCtx; next: JourneyView['next']; onMoveStep: (step: DraggedStep) => void }) {
  const { t, i18n } = useTranslation();
  const { say } = useEditorWords();
  const c = useEditor((s) => s.c)!;
  const { system, dentition } = useCaseTeeth(c);
  const groups = useStepGroups(true);
  const care = useStepCare();
  const list = useMemo(() => groupByProblem(view, ctx.links, ctx.rows), [view, ctx.links, ctx.rows]);
  // the first card that still has steps to do is open, the others are folded until they are tapped
  const firstOpen = list.find((g) => g.done < g.total)?.key ?? list[0]?.key;
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const isOpen = (g: ProblemGroup) => opened[g.key] ?? g.key === firstOpen;
  const [teethFor, setTeethFor] = useState<{ stageId: string; key?: string } | null>(null);
  const [photoFor, setPhotoFor] = useState<{ stageId: string; key: string } | null>(null);
  const [photoUsed, setPhotoUsed] = useState(false);
  const fmt = new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const stageOf = (id: string) => view.stages.find((s) => s.id === id);
  const dialogStage = stageOf(teethFor?.stageId ?? photoFor?.stageId ?? '') ?? view.stages[0];

  const kit: TrackRowKit = {
    t,
    say,
    fmt,
    next,
    groups,
    careLine: care.line,
    moveLine: (stageId, text) => (view.stages.length > 1 ? [{ label: t('cycle.moveToStage'), onSelect: () => onMoveStep({ stageId, text }) } satisfies MenuItem] : []),
    ...(ctx.actions && ctx.rows.length > 0 ? { linkLine: (stageId: string, text: string): MenuItem[] => [{ label: t('stepFor.menu'), onSelect: () => ctx.actions!.open(stageId, text) }] } : {}),
    onTeeth: (stageId, key) => setTeethFor({ stageId, key }),
    onCamera: (stageId, step) => (setPhotoUsed(true), setPhotoFor({ stageId, key: step.key })),
    onRemoved: (v) => toastStepRemoved(t, say, v),
  };

  return (
    <div data-by-problem className="flex flex-col gap-4">
      {list.map((g) => (
        <ProblemCard key={g.key || 'loose'} group={g} ctx={ctx} kit={kit} open={isOpen(g)} onToggle={() => setOpened((o) => ({ ...o, [g.key]: !isOpen(g) }))} system={system} dentition={dentition} onTeeth={(stageId, key) => setTeethFor({ stageId, key })} />
      ))}
      {groups.dialog}
      {care.dialog}
      {dialogStage && <StepTeethDialog stage={dialogStage} open={teethFor !== null} onOpenChange={(o) => !o && setTeethFor(null)} initialKey={teethFor?.key} />}
      {photoUsed && dialogStage && <StepPhotoSheet stage={dialogStage} open={photoFor !== null} onOpenChange={(o) => !o && setPhotoFor(null)} stepKey={photoFor?.key} />}
    </div>
  );
}

function ProblemCard({ group: g, ctx, kit, open, onToggle, system, dentition, onTeeth }: { group: ProblemGroup; ctx: StepForCtx; kit: TrackRowKit; open: boolean; onToggle: () => void; system: ReturnType<typeof useCaseTeeth>['system']; dentition: ReturnType<typeof useCaseTeeth>['dentition']; onTeeth: (stageId: string, key: string) => void }) {
  const { t } = useTranslation();
  const bodyId = useId();
  const loose = g.key === '';
  const title = g.key === STEP_FOR_WHOLE ? t('stepFor.wholeCard') : loose ? t('stepFor.notLinked') : ctx.nameOf(g.key);
  const pct = g.total ? g.done / g.total : 0;
  const progress = t('stepFor.progress', { done: g.done, total: g.total });

  const entryOf = (v: ChipValue, i: number): ProblemGroupStep | undefined => {
    const e = g.steps[i];
    return e && e.step.text === v.text && e.stageId === v.ref ? e : undefined;
  };
  const resolve: ResolveRow = (v, i) => {
    const e = entryOf(v, i);
    return e ? { stageId: e.stageId, stageTitle: e.stageTitle, step: e.step } : undefined;
  };
  const alsoOf = (stageId: string, step: StepView) => g.steps.find((e) => e.stageId === stageId && e.step.key === step.key)?.also ?? [];
  const meta = (stageId: string, stageTitle: string, step: StepView) => {
    const also = alsoOf(stageId, step);
    return (
      <>
        <p data-step-stage className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 pb-2 ps-[3.25rem] pe-3 text-[12.5px] leading-snug text-ink-3">
          <span className="min-w-0 break-words">{stageTitle}</span>
          {also.length > 0 && (
            <>
              <span aria-hidden>·</span>
              <span>{t('stepFor.alsoIn')}</span>
              {also.map((k) => (
                <span key={k} data-step-also={k} className="inline-flex min-w-0 items-center gap-1.5">
                  <ProblemMark k={k} order={ctx.order} name={ctx.nameOf(k)} />
                  <bdi className="min-w-0 break-words font-semibold text-ink-2">{ctx.nameOf(k)}</bdi>
                </span>
              ))}
            </>
          )}
        </p>
        {loose && <StepForRow stageId={stageId} step={step} />}
      </>
    );
  };
  const rowKit: TrackRowKit = { ...kit, onTeeth, under: (r) => meta(r.stageId, r.stageTitle, r.step) };

  const values: ChipValue[] = g.steps.map((e) => ({ text: e.step.text, hl: e.step.hl, ref: e.stageId }));
  // a step is changed through its stage: a removed row leaves its stage's list, a renamed one is renamed there (its tick, teeth and photos follow, see `setStageChips`)
  const onChange = (nextValues: ChipValue[]) => {
    const now = useEditor.getState().c;
    if (!now) return;
    if (nextValues.length < g.steps.length) {
      const kept = new Set(nextValues.map((v) => `${v.ref}|${chipKey(v.text)}`));
      for (const e of g.steps) {
        if (kept.has(`${e.stageId}|${e.step.key}`)) continue;
        setStageChips(e.stageId, stageChips(now, e.stageId).filter((x) => chipKey(x.text) !== e.step.key));
      }
      return;
    }
    nextValues.forEach((v, i) => {
      const e = g.steps[i];
      if (!e || v.text === e.step.text) return;
      setStageChips(e.stageId, stageChips(useEditor.getState().c!, e.stageId).map((x) => (chipKey(x.text) === e.step.key ? { ...x, text: v.text } : x)));
    });
  };

  return (
    <Card as="section" aria-labelledby={`${bodyId}-h`} data-problem-card={g.key || 'loose'} data-open={open ? '' : undefined} className="p-4 sm:p-5">
      <button
        type="button"
        data-problem-card-toggle
        aria-expanded={open}
        aria-controls={bodyId}
        aria-label={t(open ? 'stepFor.cardClose' : 'stepFor.cardOpen', { problem: title })}
        onClick={onToggle}
        className="-m-1 flex min-h-11 w-[calc(100%+0.5rem)] items-center gap-2.5 rounded-lg p-1 text-start outline-none focus-visible:ring-[3px] focus-visible:ring-accent/40"
      >
        {g.row ? <ProblemMark k={g.key} order={ctx.order} name={title} className="size-3" /> : <Ring name={title} className="size-3" />}
        <h3 id={`${bodyId}-h`} className="min-w-0 flex-1 break-words text-[15px] font-bold text-ink">
          <bdi>{title}</bdi>
        </h3>
        <span className="shrink-0 text-[13px] font-semibold text-ink-2 tnum">{progress}</span>
        <ChevronDown aria-hidden className={cx('size-4 shrink-0 text-ink-3 transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-180')} />
      </button>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={g.total}
        aria-valuenow={g.done}
        aria-label={progress}
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-3"
      >
        <div className="h-full origin-left rounded-full bg-ok-fill transition-transform duration-200 ease-out motion-reduce:transition-none rtl:origin-right" style={{ transform: `scaleX(${pct})` }} />
      </div>
      <div id={bodyId} hidden={!open} className="mt-3">
        {loose && <p className="mb-2 text-[12.5px] text-ink-3">{t('stepFor.notLinkedHint')}</p>}
        {open && (
          <ChipInput
            field="byproblem|steps"
            presets={[]}
            label={title}
            values={values}
            onChange={onChange}
            labelOf={(v) => kit.say(v.text)}
            noAdd
            rows
            noRemove
            editable={false}
            rowMenu={trackRowMenu(rowKit, resolve)}
            renderChipExtra={(v, i) => {
              const e = entryOf(v, i);
              return e ? <StepBadge step={e.step} system={system} dentition={dentition} /> : null;
            }}
            chipTone={(v) => (kit.next && kit.next.stageId === v.ref && kit.next.text === v.text ? 'next' : 'default')}
            chipAction={trackChipAction(rowKit, resolve)}
            renderRowBelow={trackRowBelow(rowKit, resolve)}
            statusOf={(text, v) => g.steps.find((e) => e.stageId === v.ref && e.step.text === text)?.step.status ?? 'planned'}
            onStatus={(text, v) => v.ref && tapStep(t, v.ref, text)}
          />
        )}
      </div>
    </Card>
  );
}
