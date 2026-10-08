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
import { Trash2 } from 'lucide-react';
import type { ToothOptionTree } from '@casecapture/shared';
import { useEditor } from '@/app/stores';
import { toothJourney, type ToothJourneyEntry } from '@/features/cases/toothJourney';
import { useJourneyView } from '@/features/cases/useJourneyView';
import { Button, Input } from '@/ui/primitives';
import type { Lang } from '../schema';
import { OptionPicker, type OptionPickerProps, type PickerSuggestion } from './OptionPicker';
import { toothName, toothText, type NumberingSystem } from './numbering';
import { ToothStoryView } from './ToothStoryView';
import type { QuickScope } from './QuickSelect';
import { useUsage } from './usage';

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
  picker: Omit<OptionPickerProps, 'held' | 'onToggle' | 'disabled' | 'lang' | 'usage' | 'teethCount' | 'suggestions'>;
  /** Planning chart: what the findings of the selected teeth suggest (the first screen of the picker shows it). */
  suggestions?: readonly PickerSuggestion[];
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
  const entry = useToothEntry(fdi, tree);
  return entry ? <ToothStoryView entry={entry} lang={lang} stateExtra={stateExtra} /> : null;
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

export function ChartPanel({ kind, teeth, lang, tree, picker, suggestions, last, held, onToggle, note, canClear, onClear, stateExtra, labelledBy }: ChartPanelProps & { labelledBy?: string }) {
  const { t } = useTranslation();
  const ns = kind === 'plan' ? 'toothPlan' : 'widgets.teeth';
  const one = teeth.length === 1 ? teeth[0]! : null;
  const many = teeth.length > 1;
  const repeat = last && !held.includes(last.id) ? last : null;
  const usage = useUsage(kind === 'plan' ? 'plan' : 'findings');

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
      <OptionPicker key={one ?? 'many'} {...picker} lang={lang} held={held} onToggle={onToggle} suggestions={suggestions} usage={usage} teethCount={teeth.length} columns="grid-cols-2" />
      {one && note && held.includes('other') && (
        <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
          {t(`${ns}.note`)}
          <Input data-tooth-note="" value={note.value} maxLength={note.max} placeholder={t(`${ns}.notePh`)} onChange={(e) => note.onChange(e.target.value)} />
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
