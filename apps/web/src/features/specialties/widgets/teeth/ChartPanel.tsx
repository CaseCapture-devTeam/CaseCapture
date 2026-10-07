/**
 * What the pop-up of a tooth chart shows (the findings chart and the planning chart share it; ToothPopup.tsx is the pop-up itself): the
 * story of one tooth (found, planned, the steps about it, where it stands), a chip that repeats the last choice, the choices for the
 * selected teeth, the note field and the clear button. The heading is the host's (it is the title of the sheet or of the popover):
 * `usePanelHeading` builds its words for one tooth ("Tooth 16 · upper right first molar"), for several teeth, or for a quick scope.
 * Several teeth: the choices apply to all of them (a tap applies to all, a tap on a held one takes it off all).
 * The panel holds no data: the chart tells it what the selected teeth hold (`held`) and what a tap means (`onToggle`).
 */
import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Circle, ClipboardList, ListChecks, Search, Trash2 } from 'lucide-react';
import type { ToothOptionTree } from '@casecapture/shared';
import { useEditor } from '@/app/stores';
import { toothJourney, type ToothJourneyEntry } from '@/features/cases/toothJourney';
import { useJourneyView } from '@/features/cases/useJourneyView';
import { Badge, Button, Input } from '@/ui/primitives';
import { pick, type Lang } from '../schema';
import { OptionPicker, type OptionPickerProps } from './OptionPicker';
import { toothName, toothText, type NumberingSystem } from './numbering';
import type { QuickScope } from './QuickSelect';

/** Teeth named in the heading of a long selection before "… +n". */
const LIST_MAX = 8;

export interface ChartPanelProps {
  /** Which chart: picks the note and the clear texts. */
  kind: 'findings' | 'plan';
  /** The selected teeth (FDI), in chart order. */
  teeth: readonly string[];
  lang: Lang;
  /** The option tree of the chart: the story names options with it. */
  tree: ToothOptionTree;
  /** What the picker offers (the chart's own option list, labels and pictures). */
  picker: Omit<OptionPickerProps, 'held' | 'onToggle' | 'disabled' | 'lang'>;
  /**
   * The option this chart applied last in this session (not kept anywhere): shown as a chip "Same as last: Crown" while the selected teeth do
   * not all hold it, so the same choice goes onto the next tooth with one tap. `label` is its name in the dentist's language.
   */
  last?: { id: string; label: string };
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

/** The heading of the pop-up: one tooth by number and name, a quick scope by its name, or the numbers of several teeth. */
export function usePanelHeading(teeth: readonly string[], scope: QuickScope | null, system: NumberingSystem, lang: Lang): ReactNode {
  const { t } = useTranslation();
  if (teeth.length === 1) return t('widgets.teeth.panel.one', { n: toothText(teeth[0]!, system), name: toothName(teeth[0]!, lang).toLocaleLowerCase(lang) });
  if (scope === 'whole') return t('widgets.teeth.quick.whole');
  if (scope === 'upper') return t('widgets.teeth.upperTeeth');
  if (scope === 'lower') return t('widgets.teeth.lowerTeeth');
  const named = teeth.slice(0, LIST_MAX).map((f) => toothText(f, system)).join(', ');
  const more = teeth.length > LIST_MAX ? ` ${t('widgets.teeth.panel.more', { count: teeth.length - LIST_MAX })}` : '';
  return (
    <>
      {t('widgets.teeth.panel.many', { count: teeth.length })} <bdi dir="ltr" className="tabular-nums">{named}{more}</bdi>
    </>
  );
}

export function ChartPanel({ kind, teeth, lang, tree, picker, last, held, onToggle, note, canClear, onClear, stateExtra, labelledBy }: ChartPanelProps & { labelledBy?: string }) {
  const { t } = useTranslation();
  const ns = kind === 'plan' ? 'toothPlan' : 'widgets.teeth';
  const one = teeth.length === 1 ? teeth[0]! : null;
  const many = teeth.length > 1;
  const repeat = last && !held.includes(last.id) ? last : null;

  if (!teeth.length) return null;
  return (
    <div role="region" aria-labelledby={labelledBy} data-chart-panel className="flex flex-col gap-3">
      {one && <ToothStory fdi={one} tree={tree} lang={lang} stateExtra={stateExtra} />}
      {repeat && (
        <button
          type="button"
          data-same-as-last={repeat.id}
          onClick={() => onToggle(repeat.id)}
          className="flex min-h-11 items-center gap-2 self-start rounded-full border border-line bg-surface px-3 py-1 text-[13px] font-semibold text-ink outline-none transition-colors hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50"
        >
          {picker.swatch(repeat.id)}
          <span>{t('widgets.teeth.popup.sameAsLast', { name: repeat.label })}</span>
        </button>
      )}
      <OptionPicker key={one ?? 'many'} {...picker} lang={lang} held={held} onToggle={onToggle} columns="grid-cols-2" />
      {one && note && held.includes('other') && (
        <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
          {t(`${ns}.note`)}
          <Input value={note.value} maxLength={note.max} placeholder={t(`${ns}.notePh`)} onChange={(e) => note.onChange(e.target.value)} />
        </label>
      )}
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" icon={<Trash2 className="size-4" />} disabled={!canClear} onClick={onClear} className="pointer-coarse:min-h-11">
          {t(many ? `${ns}.clearTeeth` : `${ns}.clearTooth`)}
        </Button>
      </div>
    </div>
  );
}
