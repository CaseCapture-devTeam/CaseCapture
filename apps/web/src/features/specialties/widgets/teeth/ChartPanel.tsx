/**
 * The panel docked under a tooth chart (the findings chart and the planning chart share it). It replaces the popover, the phone bottom sheet
 * and the old "apply to the selected teeth" panel: whatever is selected on the chart is worked on here.
 *
 * Nothing selected: one line that says what to do. One tooth: its name, its story (found, planned, the steps about it, where it stands), then
 * the choices. Several teeth: what is selected, then the choices for all of them (a tap applies to all, a tap on a held one takes it off all).
 * The panel holds no data: the chart tells it what the selected teeth hold (`held`) and what a tap means (`onToggle`).
 */
import { useEffect, useId, useMemo, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Circle, ClipboardList, ListChecks, Search, Trash2 } from 'lucide-react';
import type { ToothOptionTree } from '@casecapture/shared';
import { useEditor } from '@/app/stores';
import { toothJourney, type ToothJourneyEntry } from '@/features/cases/toothJourney';
import { useJourneyView } from '@/features/cases/useJourneyView';
import { Badge, Button, Input, cx } from '@/ui/primitives';
import { pick, type Lang } from '../schema';
import { OptionPicker, type OptionPickerProps } from './OptionPicker';
import { toothName, toothText, type NumberingSystem } from './numbering';
import type { QuickScope } from './QuickSelect';

/** Teeth named in the heading of a long selection before "… +n". */
const LIST_MAX = 8;

export interface ChartPanelProps {
  /** Which chart: picks the hint line, the note and the clear texts. */
  kind: 'findings' | 'plan';
  /** The selected teeth (FDI), in chart order. */
  teeth: readonly string[];
  /** The quick-select button that matches the selection exactly (the heading then says "Whole mouth" and so on). */
  scope: QuickScope | null;
  system: NumberingSystem;
  lang: Lang;
  /** The option tree of the chart: the story names options with it. */
  tree: ToothOptionTree;
  /** What the picker offers (the chart's own option list, labels and pictures). */
  picker: Omit<OptionPickerProps, 'held' | 'onToggle' | 'disabled' | 'lang'>;
  /** The options the one selected tooth holds, or the ones ALL the selected teeth hold. */
  held: readonly string[];
  /** An option was tapped: the chart applies it to every selected tooth, or takes it off them all when all hold it. */
  onToggle: (id: string) => void;
  /** The note of the one selected tooth (shown while it holds "other"). */
  note?: { value: string; max: number; onChange: (text: string) => void };
  /** At least one selected tooth holds something. */
  canClear: boolean;
  /** Takes everything off the selected teeth, in one undoable update. */
  onClear: () => void;
  /**
   * A control shown after the state chip of the story (for one selected tooth that has a story), e.g. a "Mark finished" button.
   * Called with the tooth's FDI number.
   */
  stateExtra?: (fdi: string) => ReactNode;
}

/** The story of one tooth in the open case: found, planned, the steps about it and its state. Nothing without an open case or for a tooth with no story. */
function useToothEntry(fdi: string, tree: ToothOptionTree): ToothJourneyEntry | null {
  const c = useEditor((s) => s.c);
  const view = useJourneyView(c);
  return useMemo(() => (c ? (toothJourney(c, view ?? { stages: [] }, tree).teeth.find((t) => t.fdi === fdi) ?? null) : null), [c, view, tree, fdi]);
}

function ToothStory({ fdi, tree, lang, stateExtra }: { fdi: string; tree: ToothOptionTree; lang: Lang; stateExtra?: (fdi: string) => ReactNode }) {
  const { t } = useTranslation();
  const entry = useToothEntry(fdi, tree);
  if (!entry) return null;
  const text = (list: ToothJourneyEntry['findings']) => list.map((e) => (e.id === 'other' && e.note ? e.note : pick(e.path, lang))).join(', ');
  const done = entry.steps.filter((s) => s.status === 'done').length;
  const row = 'flex items-start gap-2';
  const mark = 'mt-0.5 size-4 shrink-0 text-ink-3';
  return (
    <div className="flex flex-col gap-1.5 rounded-lg bg-surface-2 p-2.5 text-[13px] text-ink" data-tooth-story={fdi}>
      {entry.findings.length > 0 && (
        <p className={row}>
          <Search className={mark} aria-hidden />
          <span className="min-w-0">
            <span className="font-semibold">{t('widgets.teeth.story.found')}: </span>
            {text(entry.findings)}
          </span>
        </p>
      )}
      {entry.plan.length > 0 && (
        <p className={row}>
          <ClipboardList className={mark} aria-hidden />
          <span className="min-w-0">
            <span className="font-semibold">{t('widgets.teeth.story.planned')}: </span>
            {text(entry.plan)}
          </span>
        </p>
      )}
      {entry.steps.length > 0 && (
        <div className={row}>
          <ListChecks className={mark} aria-hidden />
          <div className="min-w-0">
            <p className="font-semibold">{t('widgets.teeth.story.steps', { done, total: entry.steps.length })}</p>
            <ul className="mt-1 flex flex-col gap-1">
              {entry.steps.map((s) => (
                <li key={`${s.stageId}|${s.stepKey}`} className="flex items-center gap-1.5 text-ink-2" data-story-step={s.stepKey}>
                  {s.status === 'done' ? <Check className="size-3.5 shrink-0 text-ok" aria-hidden /> : <Circle className="size-3.5 shrink-0 text-ink-3" aria-hidden />}
                  <span className="sr-only">{t(s.status === 'done' ? 'widgets.teeth.story.stepDone' : 'widgets.teeth.story.stepTodo')}: </span>
                  {s.stepText}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {entry.state !== 'none' && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5" data-story-state={entry.state}>
          <Badge tone={entry.state === 'done' ? 'ok' : entry.state === 'now' ? 'accent' : 'neutral'}>{t(`widgets.teeth.story.state.${entry.state}`)}</Badge>
          {stateExtra?.(fdi)}
        </div>
      )}
    </div>
  );
}

export function ChartPanel({ kind, teeth, scope, system, lang, tree, picker, held, onToggle, note, canClear, onClear, stateExtra }: ChartPanelProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const box = useRef<HTMLDivElement>(null);
  const ns = kind === 'plan' ? 'toothPlan' : 'widgets.teeth';
  const one = teeth.length === 1 ? teeth[0] : null;
  const many = teeth.length > 1;

  // A tap that selects teeth brings the panel into view when it sits below the fold (gently, and not at all animated for people who asked for less motion).
  const key = teeth.join(',');
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!key) return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.current?.scrollIntoView?.({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, [key]);

  let heading: ReactNode;
  if (!teeth.length) heading = t(`${ns}.empty`);
  else if (one) heading = t('widgets.teeth.panel.one', { n: toothText(one, system), name: toothName(one, lang).toLocaleLowerCase(lang) });
  else if (scope === 'whole') heading = t('widgets.teeth.quick.whole');
  else if (scope === 'upper') heading = t('widgets.teeth.upperTeeth');
  else if (scope === 'lower') heading = t('widgets.teeth.lowerTeeth');
  else {
    const named = teeth.slice(0, LIST_MAX).map((f) => toothText(f, system)).join(', ');
    const more = teeth.length > LIST_MAX ? ` ${t('widgets.teeth.panel.more', { count: teeth.length - LIST_MAX })}` : '';
    heading = (
      <>
        {t('widgets.teeth.panel.many', { count: teeth.length })} <bdi dir="ltr" className="tabular-nums">{named}{more}</bdi>
      </>
    );
  }

  return (
    <div ref={box} role="region" aria-labelledby={headingId} data-chart-panel className={cx('flex flex-col gap-3', teeth.length > 0 && 'rounded-xl border border-line bg-surface p-3 sm:p-4')}>
      <p id={headingId} aria-live="polite" className={teeth.length ? 'text-[14.5px] font-bold text-ink' : 'text-[13.5px] text-ink-3'}>
        {heading}
      </p>
      {teeth.length > 0 && (
        <>
          {one && <ToothStory fdi={one} tree={tree} lang={lang} stateExtra={stateExtra} />}
          <OptionPicker key={one ?? 'many'} {...picker} lang={lang} held={held} onToggle={onToggle} columns="grid-cols-2 sm:grid-cols-3 lg:grid-cols-4" />
          {one && note && held.includes('other') && (
            <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
              {t(`${ns}.note`)}
              <Input value={note.value} maxLength={note.max} placeholder={t(`${ns}.notePh`)} onChange={(e) => note.onChange(e.target.value)} />
            </label>
          )}
          <div className="flex justify-end">
            <Button variant="ghost" size="sm" icon={<Trash2 className="size-4" />} disabled={!canClear} onClick={onClear}>
              {t(many ? `${ns}.clearTeeth` : `${ns}.clearTooth`)}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
