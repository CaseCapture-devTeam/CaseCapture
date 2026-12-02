/**
 * What the pop-up of a tooth chart shows (the findings chart and the planning chart share it; ToothPopup.tsx is the pop-up itself): the
 * story of one tooth (found, planned, the steps about it, where it stands; its box keeps its rows while the dentist taps), a chip that repeats
 * the last choice, the choices for the selected teeth (the note field of "Other" is part of them) and the clear button (with, rarely, a quiet way back from an old "marked
 * finished by hand"). A tooth is finished by its steps in the Treatment journey, never from here. The heading is the host's (it is the title of the sheet or of the popover):
 * The findings chart in the case editor also carries a camera for each finding the teeth hold (ToothPhotos.tsx: the photo is attached to that finding of the diagnosis).
 * `usePanelHeading` builds its words for one tooth ("Tooth 16 · upper right first molar"), for several teeth, or for a group (Full mouth, an arch, a quarter).
 * Several teeth: the choices apply to all of them (a tap applies to all, a tap on a held one takes it off all).
 * The panel holds no data: the chart tells it what the selected teeth hold (`held`) and what a tap means (`onToggle`).
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Plus, Trash2 } from 'lucide-react';
import type { ToothOptionTree } from '@casecapture/shared';
import { useEditor } from '@/app/stores';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { toothJourney, type ToothJourneyEntry } from '@/features/cases/toothJourney';
import { undoHandFinished } from '@/features/cases/editor/journeyActions';
import { useJourneyView } from '@/features/cases/useJourneyView';
import { toast } from '@/ui/overlays';
import { Button, cx } from '@/ui/primitives';
import type { Lang } from '../schema';
import { OptionPicker, type OptionPickerProps, type PickerSuggestion } from './OptionPicker';
import { defaultSystem, toothText, toothTitle, type NumberingSystem } from './numbering';
import type { MoreTeeth } from './moreTeeth';
import { parseToothPlan, toothOverride } from './planModel';
import type { ChartHost } from './host';
import type { ToothChartData } from './model';
import { ToothPhotos, useToothCameras } from './ToothPhotos';
import { ToothStoryView } from './ToothStoryView';
import { groupWords, type ToothGroup } from './toothGroups';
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
  picker: Omit<OptionPickerProps, 'held' | 'onToggle' | 'disabled' | 'lang' | 'usage' | 'teethCount' | 'suggestions' | 'note' | 'noteAsk'>;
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
  /**
   * The note of "Other" (shown by the picker under the held "Other" chip). `value` is the note the selected teeth that hold "other" share (empty when
   * they differ: `mixed`); `onChange` writes the typed text onto every one of them.
   */
  note?: { value: string; max: number; mixed?: boolean; onChange: (text: string) => void };
  /** At least one selected tooth holds something. */
  canClear: boolean;
  /** Takes everything off the selected teeth, in one undoable update. */
  onClear: () => void;
  /** The numbering system the teeth are named in (the toast that follows the undo of a hand correction). */
  system?: NumberingSystem;
  /** Outside the case editor (the team page): where the story comes from, and no by-hand correction (see `host.ts`). */
  host?: ChartHost;
  /**
   * Planning chart in the case editor with the connected flow on: what the chosen treatment became (plan line, step and its stage, the optional reason), drawn under the choices
   * in a place that is always there. See cases/cycle/DecideBlock.tsx.
   */
  decide?: ReactNode;
  /** The findings chart being edited (the camera of a finding needs its groups to tell the rows of a finding apart). Missing: the open case's own chart. */
  chart?: ToothChartData;
  /** The footer's "Next problem" button (the chart works out which problem it is). Missing: no button. */
  nextProblem?: { label: string; onGo: (keyboard: boolean) => void };
  /** The teeth that usually go with the selected ones (the other side, all four, the tooth before): one-tap chips on top. Missing: no chips. */
  more?: readonly MoreTeeth[];
  onMore?: (teeth: string[]) => void;
}

/** The story of one tooth in the open case: found, planned, the steps about it and its state. Nothing without an open case or for a tooth with no story. */
function useToothEntry(fdi: string, tree: ToothOptionTree): ToothJourneyEntry | null {
  const c = useEditor((s) => s.c);
  const view = useJourneyView(c);
  return useMemo(() => (c ? (toothJourney(c, view ?? { stages: [] }, tree).teeth.find((t) => t.fdi === fdi) ?? null) : null), [c, view, tree, fdi]);
}

/** A tooth with no story yet still gets its (quiet, empty) box, so the first option the dentist taps changes words and never adds a box. */
function ToothStory({ fdi, tree, lang, kind, host, oneLineSteps, compact }: { fdi: string; tree: ToothOptionTree; lang: Lang; kind: ChartPanelProps['kind']; host?: ChartHost; oneLineSteps?: boolean; compact?: boolean }) {
  const entry = useToothEntry(fdi, tree);
  const open = useEditor((s) => !!s.c);
  const empty = { fdi, findings: [], plan: [], steps: [], state: 'none' as const, auto: 'none' as const };
  // A host (the team page) tells the story itself; the editor's open case is never read for it.
  const shown = host ? (host.story?.(fdi) ?? empty) : (entry ?? (open ? empty : null));
  const w = host?.waiting?.[fdi];
  const waiting = host?.words ? { title: host.words.waitingTitle, none: host.words.waitingNone, ...(w ? { text: w.line } : {}) } : undefined;
  return shown ? <ToothStoryView entry={shown} lang={lang} keep={kind === 'plan' ? 'plan' : 'found'} {...(waiting ? { waiting } : {})} {...(oneLineSteps ? { oneLineSteps } : {})} {...(compact ? { compact } : {})} /> : null;
}

/** The heading of the pop-up: one tooth by number and name, a group (Full mouth, an arch, a quarter) by its name, or the numbers of several teeth. */
export function usePanelHeading(teeth: readonly string[], group: ToothGroup | null, system: NumberingSystem, lang: Lang): ReactNode {
  const { t } = useTranslation();
  // one tooth is said once and short: "Upper right 3" (Palmer), or "Tooth 16" in the systems that have no words
  if (teeth.length === 1) return toothTitle(teeth[0]!, system, lang) ?? t('widgets.teeth.toothAria', { n: toothText(teeth[0]!, system) });
  if (group) return groupWords(group, lang);
  const named = teeth.slice(0, LIST_MAX).map((f) => toothText(f, system)).join(', ');
  const more = teeth.length > LIST_MAX ? ` ${t('widgets.teeth.panel.more', { count: teeth.length - LIST_MAX })}` : '';
  // several teeth: their short names say it all ("UR3, UL3"); the count is only for a list too long to show
  return (
    <>
      {teeth.length > LIST_MAX && <>{t('widgets.teeth.panel.many', { count: teeth.length })} </>}
      <bdi dir="ltr" className="tabular-nums">{named}{more}</bdi>
    </>
  );
}

/** "+ UL3 · + All four · + UR4": one tap adds the teeth that usually go with the selected ones (see moreTeeth.ts). */
function MoreTeethChips({ more, system, onMore }: { more: readonly MoreTeeth[]; system: NumberingSystem; onMore: (teeth: string[]) => void }) {
  const { t } = useTranslation();
  if (!more.length) return null;
  const words = (m: MoreTeeth) => (m.kind === 'four' ? t('widgets.teeth.more.four') : m.add.length === 1 ? toothText(m.add[0]!, system) : t('widgets.teeth.more.side'));
  return (
    <div role="group" aria-label={t('widgets.teeth.more.group')} className="flex flex-wrap items-center gap-1.5" data-more-teeth>
      {more.map((m) => (
        <button
          key={m.kind}
          type="button"
          data-more={m.kind}
          aria-label={t('widgets.teeth.more.add', { teeth: m.add.map((f) => toothText(f, system)).join(', ') })}
          onClick={() => onMore(m.add)}
          className="inline-flex min-h-9 items-center gap-1 rounded-full border border-line bg-surface px-2.5 text-[13px] font-semibold text-ink-2 outline-none transition-colors hover:border-accent hover:text-accent-text focus-visible:ring-[3px] focus-visible:ring-accent/50 pointer-coarse:min-h-11"
        >
          <Plus className="size-3.5 shrink-0" aria-hidden />
          <bdi dir={m.kind === 'four' || m.add.length > 1 ? undefined : 'ltr'} className="tabular-nums">{words(m)}</bdi>
        </button>
      ))}
    </div>
  );
}

export function ChartPanel({ kind, teeth, lang, tree, picker, suggestions, last, held, onToggle, note, canClear, onClear, system = defaultSystem(), host, decide, chart, labelledBy, more, onMore }: ChartPanelProps & { labelledBy?: string }) {
  const { t } = useTranslation();
  const ns = kind === 'plan' ? 'toothPlan' : 'widgets.teeth';
  const one = teeth.length === 1 ? teeth[0]! : null;
  /** "Same as last: Other" counts as choosing Other: the keyboard then goes into the note field the picker draws. */
  const noteAsk = useRef(false);
  const many = teeth.length > 1;
  const usage = useUsage(kind === 'plan' ? 'plan' : 'findings');
  const key = teeth.join('|');
  // "Same as last" stays where it is once it was shown for these teeth: a tap turns it into a ticked toggle, and a later tap elsewhere never makes it vanish.
  const [stay, setStay] = useState<{ key: string; id: string; label: string } | null>(null);
  const wanted = last && !held.includes(last.id) ? last : null;
  if (wanted && (!stay || stay.key !== key)) setStay({ key, id: wanted.id, label: wanted.label });
  const repeat = stay && stay.key === key ? stay : wanted;
  const repeatOn = !!repeat && held.includes(repeat.id);
  // Teeth the dentist marked finished by hand (older cases): one quiet way back, at the bottom.
  const c = useEditor((s) => s.c);
  const byHand = useMemo(() => {
    if (host) return [];
    const plan = parseToothPlan(c?.widgets?.teethPlan, tree);
    return teeth.filter((f) => toothOverride(plan, f) === 'done');
  }, [c, tree, teeth, host]);
  const undoByHand = () => {
    const cleared = undoHandFinished(byHand);
    if (cleared.length) toast(t('widgets.teeth.popup.handUndone', { count: cleared.length, n: toothText(cleared[0]!, system) }));
  };

  const cams = useToothCameras({ teeth, held, nodes: picker.nodes, labels: picker.labels, lang, ...(chart ? { chart } : {}) });
  if (!teeth.length) return null;
  const repeatButton = repeat ? (
    <button
      type="button"
      data-same-as-last={repeat.id}
      aria-pressed={repeatOn}
      onClick={() => {
        if (repeat.id === 'other' && note && !held.includes('other')) noteAsk.current = true;
        onToggle(repeat.id);
      }}
      className={cx(
        'flex min-h-11 items-center gap-2 self-start rounded-full border px-3 py-1 text-[13px] font-semibold outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-accent/50',
        repeatOn ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink hover:bg-surface-2',
      )}
    >
      {picker.swatch(repeat.id)}
      <span>{t('widgets.teeth.popup.sameAsLast', { name: repeat.label })}</span>
      {repeatOn && <Check className="size-4 shrink-0" aria-hidden />}
    </button>
  ) : null;
  const photosNode = kind === 'findings' && !host ? <ToothPhotos teeth={teeth} held={held} nodes={picker.nodes} labels={picker.labels} lang={lang} {...(chart ? { chart } : {})} /> : null;
  // PROTOTYPE (branch proto/diagnose-simple): on the findings chart the pop-up is short: no story box, search first, the camera of a finding only once there is one.
  // The planning chart's pop-up has the very same design (search first, Browse all + Add your own, one list); it keeps the short "Found / Planned" box, which says which problem it is for.
  const proto = !!readDiagnoseProto() && (kind === 'findings' || kind === 'plan') && !host;
  const short = proto ? { cameraOf: kind === 'findings' ? cams.cameraOf : () => null, extra: <>{repeatButton}{cams.sheet}</> } : undefined;
  return (
    <div role="region" aria-labelledby={labelledBy} data-chart-panel className="flex flex-col gap-3">
      {more && onMore && <MoreTeethChips more={more} system={system} onMore={onMore} />}
      {one && (!proto || kind === 'plan') && <ToothStory fdi={one} tree={tree} lang={lang} kind={kind} host={host} oneLineSteps={!!decide} compact={!!readDiagnoseProto() && kind === 'plan' && !host} />}
      {/* The findings chart in the case editor: a camera for each finding the teeth hold (never on the planning chart or the team page). */}
      {!proto && photosNode}
      {!proto && repeatButton}
      <OptionPicker
        key={one ?? 'many'}
        {...picker}
        {...(short ? { short } : {})}
        lang={lang}
        held={held}
        onToggle={onToggle}
        suggestions={suggestions}
        usage={usage}
        teethCount={teeth.length}
        scopeKey={key}
        columns="grid-cols-2"
        note={note && { ...note, label: t(`${ns}.note`), placeholder: t(`${ns}.notePh`) }}
        noteAsk={noteAsk}
      />
      {decide}
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
        {byHand.length > 0 && (
          <Button variant="ghost" size="sm" data-undo-by-hand="" onClick={undoByHand} className="me-auto text-ink-3 pointer-coarse:min-h-11">
            {t('widgets.teeth.popup.handDone')}
          </Button>
        )}
        {/* PROTOTYPE: no "Clear this tooth" in the short pop-up: tapping a ticked finding takes it off */}
        {!proto && (
          <Button variant="ghost" size="sm" icon={<Trash2 className="size-4" />} disabled={!canClear} onClick={onClear} className="pointer-coarse:min-h-11">
            {t(many ? `${ns}.clearTeeth` : `${ns}.clearTooth`)}
          </Button>
        )}
      </div>
    </div>
  );
}
