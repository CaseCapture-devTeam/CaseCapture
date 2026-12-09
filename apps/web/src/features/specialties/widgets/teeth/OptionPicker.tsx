/**
 * The option picker both tooth charts share (the findings chart and the planning chart), inside the pop-up of a tooth.
 *
 * THE FIRST SCREEN thinks for the dentist, top to bottom:
 *   a. On this tooth: what the selection holds, as chips with a tick; a tap takes one off.
 *   b. Suggested for this tooth (Plan chart: from the tooth's findings, see smartSuggest.ts) or Common in <the case's specialty> (Findings chart).
 *   c. You use most: learned on this device (see usage.ts).
 *   d. A search field over every option, in both languages (see optionSearch.ts). While it holds text its results replace a, b and c.
 *   e. "Browse all by specialty".
 * A tap on a chip of a, b, c or on a search result applies that exact option (or takes it off): the picker never leaves the screen.
 * NOTHING THE FINGER TAPPED MOVES: a chip tapped in b or c stays exactly where it is and turns into a ticked toggle (a second tap takes the option
 * off, in place). The first such tap freezes the chips of b and c for as long as the picker shows the same teeth, and the options tapped that way
 * ("pinned") are not repeated under a. Opened again, or on other teeth, the picker starts afresh and what the teeth hold shows under a.
 *
 * BROWSING: "Browse all by specialty" opens big specialty tiles (groups.ts), a tile opens that group's items, an item with kinds opens its
 * kinds in the same place: a Back button, the breadcrumb, a first chip "Just <root>", then the kinds. A kind that has kinds opens one more
 * level. "Bridge" is a display-only item: it asks for the abutment or the pontic and then shows that real root's own level. A tap on a kind (or
 * on "Just <root>") only ticks or unticks that chip: the picker STAYS on the level, so several kinds can be ticked in a row (a tooth may hold
 * siblings, never an option with its own ancestor or descendant; the chart's model takes care of that). Back, Escape and Backspace go back one
 * level; Escape first empties the search field. Escape on the first screen is left to the chart. Options the owner or the dentist retired are
 * hidden unless the tooth holds them. `data-picker-depth` is 0 on the first screen and the number of levels opened otherwise.
 *
 * THE NOTE of the "Other" option sits right under the held "Other" chip (see NoteField.tsx), wherever that chip is. Choosing Other puts the keyboard in it.
 * ADD YOUR OWN: a quiet button beside "Browse all by specialty" and a "My own" block at the end of the Other group open a small form level
 * (OwnItemForm.tsx) that adds an item of the dentist to their own list (My templates > Tooth chart) and applies it to the selected teeth.
 *
 * The picker holds no data: `held` is what EVERY target tooth holds (the one selected tooth, or all the selected teeth), and
 * `onToggle(id)` tells the chart which id was tapped (the chart decides between "set" and "clear" for its teeth).
 */
import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MutableRefObject, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { readDiagnoseProto, readProtoCalm } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';
import { Check, ChevronLeft, ChevronRight, LayoutGrid, Pencil, Plus, Search, Sparkles, Star, UserRound } from 'lucide-react';
import { ancestorsOf, optionScope, pathLabel, plainOptionLabel, rootOf, segmentLabel, type ToothOption, type ToothOptionLabels, type ToothOptionSide } from '@casecapture/shared';
import { Button, Input, cx } from '@/ui/primitives';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import type { Lang } from '../schema';
import { BRIDGE, BRIDGE_PARTS, GROUPS, groupItems, groupOfRoot, groupOfSpecialty, itemKey, orderedGroups, type GroupId, type GroupItem } from './groups';
import { NoteField, focusAndReveal, type PickerNote } from './NoteField';
import { OwnItemForm } from './OwnItemForm';
import { wholeOf } from '../toothOptionsConfig';
import { useToothOptions } from './mine.store';
import { orderForSpecialty } from './mouthItems';
import { getSpecialty } from '@/app/stores';
import { indexOf } from './optionIds';
import { buildSearchIndex, searchOptions } from './optionSearch';
import { emptyDraft, draftOf, ownRootIds, retireOwnItem, saveOwnItem, type OwnDraft, type OwnProblem, type SaveResult } from './ownItems';
import { topUsed, type UsageCounts } from './usage';

const optionButton = (on: boolean, disabled?: boolean) =>
  cx(
    'flex min-h-11 items-center gap-2 rounded-lg border px-2 py-1.5 text-start text-[13px] font-semibold outline-none transition-colors',
    'focus-visible:ring-[3px] focus-visible:ring-accent/50 disabled:opacity-45',
    on ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink hover:bg-surface-2',
    disabled && 'pointer-events-none',
  );

/** One chip of the "Suggested" block: the option to apply, a short reason (the finding it comes from) and, rarely, another name for it. */
export interface PickerSuggestion {
  id: string;
  reason?: string;
  label?: string;
}

/**
 * "Problem mode": the same picker for a treatment of a problem that is NOT on a tooth (Plan > Other problems). The tree is the SAME one as the tooth pop-up's (the one catalogue: tooth
 * treatments and whole-mouth groups, see `mouthItems.ts`), so Browse, search and the kinds are identical; `held` is what every ticked problem holds. Only the pieces that are about a
 * tooth are swapped: the words ("On this problem"), "You use most" (the dentist's habits for these problems, then the starter list, handed in already worked out and frozen), "Other
 * (write a note)" (opens "Add your own") and "Add your own" (which also asks for the plan row). What choosing an item does is up to the parent (`onToggle`).
 */
export interface MouthMode {
  /** "You use most", best first, with "answers 2" when several problems are ticked. The picker shows the first four that are not held. */
  used: ReadonlyArray<{ id: string; sub?: string; badge?: { text: string; aria: string } }>;
  /** "2 of 3": several problems are ticked and only some hold the item. */
  partial?: (id: string) => string | undefined;
  words: { onThis: string; onThese: string; alreadyHeld: string };
  form: {
    /** The plan rows an own item can go in; `rowOf` is the one an item starts on (a new one: none). */
    rows: readonly string[];
    rowOf: (editId?: string) => string;
    save: (draft: OwnDraft, row: string | undefined, editId?: string) => SaveResult;
    retire: (id: string) => void;
  };
  /** The "Add your own" form opened or closed (the pop-up then gives it the whole height). */
  onForm?: (open: boolean) => void;
  /** Something that sits right above "You use most" on the first screen (the Growing | Adult switch). */
  aboveUsed?: ReactNode;
}

export interface OptionPickerProps {
  /** The roots of the tree this picker chooses from (findings or plan). */
  nodes: readonly ToothOption[];
  /** The chart's label snapshot, for options it holds that the tree lacks. */
  labels?: ToothOptionLabels;
  lang: Lang;
  /** Which tree: the findings chart or the planning chart (picks the words and the specialty groups). */
  side: ToothOptionSide;
  /** The case's specialty: its group comes first, is marked, and (Findings) fills "Common in …". */
  specialty?: string;
  /** Root ids the specialty lists first, after the owner's and the dentist's changes (the Findings chart's "Common in …"). */
  main: readonly string[];
  /** Plan chart: what the findings of the selected teeth suggest, best first. Nothing = no block. */
  suggestions?: readonly PickerSuggestion[];
  /** How often each option was applied by this dentist (usage.ts). */
  usage?: UsageCounts;
  /** How many teeth the choices apply to (the block titles say "tooth" or "teeth"). */
  teethCount?: number;
  /** The ids every target tooth holds. */
  held: readonly string[];
  /** The options cannot be applied now (no tooth selected). */
  disabled?: boolean;
  onToggle: (id: string) => void;
  /** The small picture of an option (the chart draws its own mark). */
  swatch: (id: string) => ReactNode;
  /** A data attribute written on every option button (the id), for tests and tooling. */
  dataAttr?: 'data-plan-item' | 'data-apply-item';
  /** Grid columns of every group of chips. */
  columns?: string;
  /** Called when the picker moves between levels (0 = the first screen). */
  onDepthChange?: (depth: number) => void;
  /** Which teeth the picker shows: when it changes, what taps pinned is forgotten (a picker for other teeth starts afresh). */
  scopeKey?: string;
  /** The note of the held "Other" option: its field is drawn right under that chip. Nothing = no field. */
  note?: PickerNote;
  /** Set to true by whoever is about to choose "Other" outside the picker (the "Same as last" chip), so the keyboard goes into the note field. */
  noteAsk?: MutableRefObject<boolean>;
  /** The picker of the problems that are not on a tooth (see `MouthMode`). */
  mouth?: MouthMode;
  /** PROTOTYPE (branch proto/diagnose-simple): the short findings pop-up: ONE list of chips (what the tooth holds, then the common findings), the camera on the chip of a finding, `extra` under the list. */
  short?: { cameraOf: (id: string) => ReactNode; extra?: ReactNode };
}

/** What the first screen showed when the first chip of b or c was tapped, and which options were tapped there since. */
interface Pin {
  key: string;
  ids: string[];
  suggest: PickerSuggestion[];
  common: string[];
  used: string[];
}

/** A level the picker has opened, and the selector of the control that opened it (to give the keyboard back there). */
type Frame = { t: 'tiles' } | { t: 'group'; group: GroupId } | { t: 'bridge' } | { t: 'node'; id: string } | { t: 'own'; id?: string };
interface Entry {
  f: Frame;
  from?: string;
}

/** Chips of each block of the first screen. */
const BLOCK_MAX = 4;
/** Rows of search results. */
const RESULT_MAX = 8;

const isInput = (el: EventTarget | null) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);

export function OptionPicker({ nodes, labels, lang, side, specialty, main, suggestions = [], usage = {}, teethCount = 1, held, disabled, onToggle: chartToggle, swatch, dataAttr, columns = 'grid-cols-2', onDepthChange, scopeKey = '', note, noteAsk, mouth, short }: OptionPickerProps) {
  const { t } = useTranslation();
  const uid = useId();
  const ns = side === 'plan' ? 'toothPlan' : 'widgets.teeth';
  const index = useMemo(() => indexOf(nodes), [nodes]);
  const [stack, setStack] = useState<Entry[]>([]);
  const stackRef = useRef(stack);
  stackRef.current = stack;
  const [query, setQuery] = useState('');
  const queryRef = useRef(query);
  queryRef.current = query;
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const refocus = useRef<string | undefined>(undefined);
  /** After a tap that takes a chip of "On this tooth" off, the chip is gone: the keyboard goes to the picker (`held` tells when it has). */
  const after = useRef(false);
  const [pin, setPin] = useState<Pin | null>(null);
  const pinNow = pin && pin.key === scopeKey ? pin : null;
  const pinned = (id: string) => !!pinNow?.ids.includes(id);
  /** What the first screen shows now (set while rendering it): the chips a first tap freezes. */
  const shown = useRef<Pick<Pin, 'suggest' | 'common' | 'used'>>({ suggest: [], common: [], used: [] });

  // ---------------------------------------------------------------- the note of "Other", and the dentist's own items
  const noteInput = useRef<HTMLInputElement>(null);
  const ownAsk = useRef(false);
  /** True while the dentist has just CHOSEN Other: the keyboard goes into its note field once the chip (and so the field) is there. */
  const ask = noteAsk ?? ownAsk;
  /** A new own item that waits for the tree to have it before it is put on the selected teeth (the chart reads the tree it was drawn with). */
  const applyNext = useRef<string | null>(null);
  const myList = useToothOptions((s) => s.mine);
  // the dentist's own roots: tooth items (`mine.plan`) and whole-mouth items (`mine.whole`, Plan tree only) are listed together in "My own"
  const wholeIds = useMemo(() => new Set(side === 'plan' ? wholeOf(myList).map((o) => o.id) : []), [myList, side]);
  const ownIds = useMemo(() => new Set([...ownRootIds(myList, side), ...wholeIds]), [myList, side, wholeIds]);
  /** A pencil only where the form in use can save the item: the problem pop-up edits whole-mouth items (with their plan row), the tooth pop-up its tooth items. */
  const editable = (id: string) => (mouth ? wholeIds.has(id) : !wholeIds.has(id));

  /** A tap on an option. Choosing Other asks for the note: the keyboard goes into its field. */
  const onToggle = (id: string) => {
    // a problem has no note field: "Other (write a note)" is writing a treatment of your own
    if (mouth && id === 'other') {
      open({ t: 'own' }, '[data-add-own]');
      return;
    }
    if (id === 'other' && note && !held.includes('other')) ask.current = true;
    chartToggle(id);
  };

  const name = (id: string) => segmentLabel(nodes, labels, id, lang);
  /** An option's name where it stands alone (a chip): how a dentist says a finding ("Calculus", "Stains"); a planned item keeps its path, as its plan line is written. */
  const say = (id: string) => (side === 'findings' ? plainOptionLabel(nodes, labels, id, lang) : pathLabel(nodes, labels, id, lang));
  const labelOf = (id: string) => index.get(id)?.label[lang] || index.get(id)?.label.en || name(id);
  const holds = (id: string) => held.includes(id);
  const branchHeld = (id: string) => held.some((h) => h === id || h.startsWith(`${id}.`));
  /** Every id held somewhere under this option (not the option itself), for the chip's second line. */
  const chosenUnder = (id: string) => held.filter((h) => h.startsWith(`${id}.`));
  const visibleKids = (n: ToothOption) => (n.children ?? []).filter((k) => !k.retired || branchHeld(k.id));
  const visibleRoot = (id: string) => {
    const n = index.get(id);
    return !!n && (!n.retired || branchHeld(id));
  };
  /** May this option be offered? It must be in the tree and neither it nor an ancestor may be retired (unless the tooth holds it). */
  const offered = (id: string) => ancestorsOf(id).every((a) => {
    const n = index.get(a);
    return !!n && (!n.retired || branchHeld(a));
  });
  /** The kinds below a root, as a short text ("zirconia, PFM"), from the held ids. */
  const kindsText = (id: string) =>
    chosenUnder(id)
      .map((u) => ancestorsOf(u).slice(ancestorsOf(id).length).map(name).join(' · '))
      .join(', ');

  // ---------------------------------------------------------------- moving between levels
  const open = (f: Frame, from?: string) => {
    const next = [...stackRef.current, { f, from }];
    setStack(next);
    onDepthChange?.(next.length);
  };
  const back = (): boolean => {
    const cur = stackRef.current;
    if (!cur.length) return false;
    refocus.current = cur[cur.length - 1]!.from;
    const next = cur.slice(0, -1);
    setStack(next);
    onDepthChange?.(next.length);
    setQuery('');
    return true;
  };

  // Escape empties the search field first, then goes back one level, before anything else sees it (the chart's own Escape and an enclosing
  // dialog listen on the document in the capture phase too); on the first screen with no search it is left alone. Not when the focus is on
  // something else outside the picker.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!queryRef.current && !stackRef.current.length) return;
      if (!box.current?.isConnected) return;
      const at = document.activeElement;
      if (at && at !== document.body && !box.current.contains(at)) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (queryRef.current) setQuery('');
      else back();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `back` reads the current level from a ref
  }, []);

  // Keep the keyboard where the eyes are: the Back button of the new level, or the control that opened the level we came back from.
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const root = box.current;
    if (!root) return;
    const origin = refocus.current && root.querySelector<HTMLElement>(refocus.current);
    refocus.current = undefined;
    if (origin) origin.focus({ preventScroll: true });
    else if (stack.length) root.querySelector<HTMLElement>('[data-level-first]')?.focus({ preventScroll: true });
  }, [stack]);

  // After a tap that took a chip of "On this tooth" off: the chip went away, the keyboard goes to the picker. (A chip of b or c stays, with the focus on it.)
  useEffect(() => {
    if (!after.current) return;
    after.current = false;
    box.current?.focus({ preventScroll: true });
  }, [held]);

  // Just chose Other: the keyboard goes into its note field, and the field is brought into view (see NoteField.tsx). Once per choice: if the field
  // is not on this level (the dentist is deeper in Browse) the request is simply dropped.
  useEffect(() => {
    if (!ask.current) return;
    ask.current = false;
    if (noteInput.current && held.includes('other')) focusAndReveal(noteInput.current);
  }, [held, ask]);

  // A new own item goes onto the selected teeth as soon as the tree has it (the chart applies it with the tree it was drawn with).
  useEffect(() => {
    const id = applyNext.current;
    if (!id || !index.has(id)) return;
    applyNext.current = null;
    if (!held.includes(id)) chartToggle(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the tree changes; `held` and `chartToggle` are those of this render
  }, [index]);

  // ---------------------------------------------------------------- search
  const searchIndex = useMemo(() => buildSearchIndex(nodes, labels, (n) => !n.retired || held.some((h) => h === n.id || h.startsWith(`${n.id}.`)), { plain: side === 'findings', side }), [nodes, labels, held, side]);
  // problem mode: only a treatment itself can be chosen, never the group of kinds it sits under ("Appliance")
  const results = useMemo(() => {
    // a whole-mouth GROUP of kinds ("Appliance system") is no treatment itself: only its kinds can be chosen (a tooth root such as "Crown" can)
    const found = searchOptions(searchIndex, query, RESULT_MAX + 40, side).filter((r) => !(index.get(r.id)?.children?.length && optionScope(nodes, r.id) === 'mouth' && !ownIds.has(r.id)));
    return found.slice(0, RESULT_MAX);
  }, [searchIndex, query, side, index, nodes, ownIds]);
  useEffect(() => setActive(0), [query]);

  const chipProps = (id: string) => ({ 'data-option': id, ...(dataAttr ? { [dataAttr]: id } : {}) });
  const sel = (id: string) => `[data-option="${id}"]`;

  /** A tap on a chip of "On this tooth": the option comes off. */
  const removeFromHeld = (id: string) => {
    after.current = true;
    onToggle(id);
  };
  /** A tap on a chip of b or c: applies (or takes off) the option and pins the chip where it is. */
  const tapQuick = (id: string) => {
    setPin((cur) => {
      const base = cur && cur.key === scopeKey ? cur : { key: scopeKey, ids: [], ...shown.current };
      return base.ids.includes(id) ? base : { ...base, ids: [...base.ids, id] };
    });
    onToggle(id);
  };
  const applyFromSearch = (id: string, byKeyboard: boolean) => {
    onToggle(id);
    setQuery('');
    if (!byKeyboard) field.current?.blur();
  };

  // ---------------------------------------------------------------- chips
  /**
   * The chip of "Other" always sits in a fragment (held or not), so choosing it never remounts the chip that was tapped; while it is held, its
   * note field is the very next thing, full width.
   */
  const withNote = (id: string, key: string, chip: ReactElement) =>
    id === 'other' && note ? (
      <Fragment key={key}>
        {chip}
        {holds('other') ? <NoteField note={note} inputRef={noteInput} /> : null}
      </Fragment>
    ) : (
      chip
    );

  /** "2 of 3" (problem mode, several problems ticked): only some of them hold this item. */
  const partialTag = (id: string) => {
    const text = mouth?.partial?.(id);
    return text ? <span className="shrink-0 rounded-full bg-accent-soft px-1.5 text-[11.5px] font-bold text-accent-text tnum">{text}</span> : null;
  };

  const leaf = (id: string, text: string, opts: { on: boolean; first?: boolean }) =>
    withNote(
      id,
      `${id}|${text}`,
      <button
        key={`${id}|${text}`}
        type="button"
        aria-pressed={opts.on}
        disabled={disabled}
        {...chipProps(id)}
        {...(opts.first ? { 'data-level-first': '' } : {})}
        onClick={() => onToggle(id)}
        className={optionButton(opts.on, disabled)}
      >
        {swatch(id)}
        <span className={cx('min-w-0 leading-tight', mouth && 'flex-1')}>{text}</span>
        {partialTag(id)}
      </button>,
    );

  /** A root or kind with kinds: a chip that opens the next level. `text` is another name for it (a bridge part). */
  const branch = (n: ToothOption, opts: { text?: string; first?: boolean } = {}) => {
    const sub = kindsText(n.id);
    return (
      <button
        key={n.id}
        type="button"
        aria-pressed={branchHeld(n.id)}
        aria-describedby={`${uid}-sub`}
        disabled={disabled}
        {...chipProps(n.id)}
        {...(opts.first ? { 'data-level-first': '' } : {})}
        onClick={() => open({ t: 'node', id: n.id }, sel(n.id))}
        className={optionButton(branchHeld(n.id), disabled)}
      >
        {swatch(n.id)}
        <span className="min-w-0 flex-1 leading-tight">
          {opts.text ?? labelOf(n.id)}
          {sub && <span className="line-clamp-2 block text-[11.5px] font-medium text-ink-3">{sub}</span>}
        </span>
        <ChevronRight className="size-4 shrink-0 text-ink-3 rtl:rotate-180" aria-hidden />
      </button>
    );
  };

  const optionAt = (id: string) => {
    const n = index.get(id)!;
    return visibleKids(n).length ? branch(n) : leaf(id, labelOf(id), { on: branchHeld(id) });
  };

  const parts = BRIDGE_PARTS[side];
  const bridgeParts = [parts.abutment, parts.pontic].filter(visibleRoot);
  /** "abutment · conventional, pontic" for what the tooth holds under the two bridge roots. */
  const bridgeHeldText = () =>
    held
      .filter((h) => h === parts.abutment || h === parts.pontic || h.startsWith(`${parts.abutment}.`) || h.startsWith(`${parts.pontic}.`))
      .map((h) => {
        const role = t(rootOf(h) === parts.abutment ? 'toothOptions.bridge.abutmentShort' : 'toothOptions.bridge.ponticShort');
        const rest = ancestorsOf(h).slice(1).map(name).join(' · ');
        return rest ? `${role} · ${rest}` : role;
      })
      .join(', ');

  const bridgeChip = () => {
    const on = bridgeParts.some(branchHeld);
    const sub = bridgeHeldText() || t('toothOptions.bridge.hint');
    return (
      <button
        key={BRIDGE}
        type="button"
        aria-pressed={on}
        disabled={disabled}
        data-option={BRIDGE}
        onClick={() => open({ t: 'bridge' }, sel(BRIDGE))}
        className={optionButton(on, disabled)}
      >
        {swatch(bridgeParts[0] ?? parts.abutment)}
        <span className="min-w-0 flex-1 leading-tight">
          {t('toothOptions.bridge.name')}
          <span className="line-clamp-2 block text-[11.5px] font-medium text-ink-3">{sub}</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-ink-3 rtl:rotate-180" aria-hidden />
      </button>
    );
  };

  const itemChip = (i: GroupItem) => (i.kind === 'bridge' ? bridgeChip() : optionAt(i.id));

  /** A chip of the first screen: tapping it applies exactly this option, and tapping it again takes it off, in place. */
  const quickChip = (id: string, o: { text?: string; sub?: string; badge?: { text: string; aria: string } } = {}) => {
    const on = holds(id);
    return withNote(
      id,
      id,
      <button key={id} type="button" aria-pressed={on} disabled={disabled} {...chipProps(id)} onClick={() => tapQuick(id)} className={optionButton(on, disabled)}>
        {swatch(id)}
        <span className="min-w-0 flex-1 leading-tight">
          {o.text ?? say(id)}
          {o.sub && <span className="line-clamp-2 block text-[11.5px] font-medium text-ink-3">{o.sub}</span>}
        </span>
        {partialTag(id)}
        {o.badge && (
          <span aria-label={o.badge.aria} data-answers="" className="shrink-0 rounded-full bg-surface-3 px-1.5 text-[11.5px] font-bold text-ink-2 tnum">
            {o.badge.text}
          </span>
        )}
        {on && <Check className="size-4 shrink-0" aria-hidden />}
      </button>,
    );
  };
  /** After the first tap on b or c their chips are the frozen ones; a chip that something else made the tooth hold goes to "On this tooth" as usual. */
  const stays = (id: string) => pinned(id) || !branchHeld(id);

  const heading = (icon: ReactNode, text: string) => (
    <h3 className="flex items-center gap-1.5 text-[12.5px] font-bold text-ink-2">
      {icon}
      {text}
    </h3>
  );

  const rootIds = useMemo(() => nodes.map((n) => n.id), [nodes]);
  const marked = groupOfSpecialty(specialty);
  /** The dentist's own roots that may be offered, in the order they were made (the "My own" block of the Other group). */
  const ownRoots = ownIds.size ? [...ownIds].map((id) => index.get(id)).filter((n): n is ToothOption => !!n && visibleRoot(n.id)) : [];
  /** "Other" reads "My own and other" once the dentist has items of their own. */
  const groupName = (g: GroupId) => t(g === 'other' && ownRoots.length ? 'toothOptions.groups.otherMine' : `toothOptions.groups.${g}`);
  const itemsOf = (g: GroupId): GroupItem[] => {
    const list = groupItems(side, g, rootIds, visibleRoot);
    // the clear-aligner specialty lists its own mechanics, the appliance system and space gaining first among the Orthodontics groups
    return g === 'ortho' && side === 'plan' ? orderForSpecialty(list.map((item) => ({ id: itemKey(item), item })), specialty).map((x) => x.item) : list;
  };
  /** The number a Browse tile says (the same in both pop-ups). */
  const countOf = (g: GroupId) => itemsOf(g).length;
  const groupOfResult = (id: string): GroupId => groupOfRoot(side, rootOf(id));

  /** Saves the form: a new item goes onto the selected teeth and the picker shows its first screen; a changed one goes back to the level it was opened from. */
  const saveOwn = (draft: OwnDraft, editId?: string, row?: string): OwnProblem | null => {
    const r = mouth ? mouth.form.save(draft, row, editId) : saveOwnItem(side, draft, editId);
    if (!r.ok) return r.problem;
    if (editId) {
      back();
      return null;
    }
    applyNext.current = r.id;
    refocus.current = '[data-add-own]';
    setStack([]);
    setQuery('');
    onDepthChange?.(0);
    return null;
  };
  const retireOwnFromForm = (id: string) => {
    if (mouth) mouth.form.retire(id);
    else retireOwnItem(side, id);
    back();
  };
  /** The quiet button that opens the form (first screen, and the end of the Other group). */
  const addOwnButton = (cls?: string) => (
    <Button variant="ghost" size="sm" data-add-own="" icon={<Plus className="size-4" aria-hidden />} onClick={() => open({ t: 'own' }, '[data-add-own]')} disabled={disabled} className={cx('min-h-11', cls)}>
      {t('toothOptions.own.add')}
    </Button>
  );

  // ---------------------------------------------------------------- the search field and its results
  const searchField = (
    <div role="search" className="relative">
      <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
      <Input
        ref={field}
        type="search"
        role="combobox"
        aria-expanded={!!query}
        aria-controls={`${uid}-results`}
        aria-autocomplete="list"
        aria-activedescendant={query && results.length ? `${uid}-r${active}` : undefined}
        aria-label={t(`${ns}.smart.searchPh`)}
        placeholder={t(`${ns}.smart.searchPh`)}
        data-option-search=""
        disabled={disabled}
        value={query}
        autoComplete="off"
        className="ps-9"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!results.length) return;
            e.preventDefault();
            setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
          } else if (e.key === 'Enter' && query && results[active]) {
            e.preventDefault();
            applyFromSearch(results[active]!.id, true);
          }
        }}
      />
    </div>
  );

  const resultList = (
    <div id={`${uid}-results`}>
      {results.length === 0 ? (
        <p role="status" data-no-match className="px-1 py-3 text-[13px] font-medium text-ink-3">
          {t('toothOptions.noMatch')}
        </p>
      ) : (
        <ul role="listbox" aria-label={t('toothOptions.resultsLabel')} className="flex flex-col gap-1">
          {results.map((r, i) => {
            const on = holds(r.id);
            return (
              <li
                key={r.id}
                id={`${uid}-r${i}`}
                role="option"
                aria-selected={i === active}
                aria-disabled={disabled || undefined}
                data-result=""
                {...chipProps(r.id)}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(i)}
                onClick={() => !disabled && applyFromSearch(r.id, false)}
                className={cx(
                  'flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-start text-[13px] font-semibold text-ink',
                  i === active ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:bg-surface-2',
                  disabled && 'pointer-events-none opacity-45',
                )}
              >
                {swatch(r.id)}
                <span className="min-w-0 flex-1 leading-tight">
                  {r.plain[lang] || r.plain.en}
                  {(r.path[lang] || r.path.en) !== (r.plain[lang] || r.plain.en) && <span className="block text-[11.5px] font-medium text-ink-3">{r.path[lang] || r.path.en}</span>}
                  {groupName(groupOfResult(r.id)).trim() !== labelOf(rootOf(r.id)).trim() && (
                    <span className="block text-[11.5px] font-medium text-ink-3">{groupName(groupOfResult(r.id))}</span>
                  )}
                </span>
                {on && (
                  <>
                    <Check className="size-4 shrink-0 text-accent-text" aria-hidden />
                    <span className="sr-only">{mouth ? mouth.words.alreadyHeld : t('toothOptions.alreadyHeld')}</span>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  const onBackspace = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key === 'Backspace' && !isInput(e.target) && back()) e.preventDefault();
  };

  /** The head of every level but the first screen: Back, and where we are. */
  const head = (title: ReactNode, backLabel: string) => (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Button variant="ghost" size="sm" className="min-h-11" icon={<ChevronLeft className="size-4 rtl:rotate-180" />} onClick={() => back()} data-level-first="" aria-label={backLabel}>
        {t('toothOptions.back')}
      </Button>
      <div className="min-w-0 flex-1 text-[13px] font-bold text-ink">{title}</div>
    </div>
  );
  const level = (children: ReactNode) => (
    <div ref={box} data-picker-depth={stack.length} tabIndex={-1} className="flex flex-col gap-3 outline-none" onKeyDown={onBackspace}>
      {children}
    </div>
  );
  const backToList = t('toothOptions.backTo');
  const hint = (
    <span id={`${uid}-sub`} hidden>
      {t('toothOptions.subHint')}
    </span>
  );

  // ---------------------------------------------------------------- a deeper level
  const top = stack[stack.length - 1]?.f;
  // problem mode: the pop-up gives the form the whole height
  const formOpen = top?.t === 'own';
  const onForm = mouth?.onForm;
  useEffect(() => onForm?.(formOpen), [formOpen, onForm]);

  if (top?.t === 'node') {
    const crumbs = stack.filter((e) => e.f.t === 'node').map((e) => ({ id: (e.f as { id: string }).id, text: labelOf((e.f as { id: string }).id) }));
    const parent = index.get(top.id);
    const kids = parent ? visibleKids(parent) : [];
    const here = crumbs[crumbs.length - 1]?.text;
    return level(
      <>
        {hint}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Button variant="ghost" size="sm" className="min-h-11" icon={<ChevronLeft className="size-4 rtl:rotate-180" />} onClick={() => back()} data-level-first="" aria-label={backToList}>
            {t('toothOptions.back')}
          </Button>
          <nav aria-label={t('toothOptions.breadcrumb', { name: crumbs[0]?.text })} className="min-w-0 flex-1">
            <ol className="flex flex-wrap items-center gap-1 text-[13px] font-bold text-ink">
              {crumbs.map((c, i) => (
                <li key={c.id} className="flex items-center gap-1" {...(i === crumbs.length - 1 ? { 'aria-current': 'location' as const } : {})}>
                  {i > 0 && <ChevronRight className="size-3.5 text-ink-3 rtl:rotate-180" aria-hidden />}
                  {c.text}
                </li>
              ))}
            </ol>
          </nav>
        </div>
        <div className={cx('grid gap-1.5', columns)} role="group" aria-label={t('toothOptions.levelHint', { name: here })}>
          {(!mouth || optionScope(nodes, top.id) !== 'mouth') && leaf(top.id, t('toothOptions.justThis', { name: here }), { on: holds(top.id) })}
          {kids.map((k) => (visibleKids(k).length ? branch(k) : leaf(k.id, labelOf(k.id), { on: branchHeld(k.id) })))}
        </div>
      </>,
    );
  }

  if (top?.t === 'bridge') {
    return level(
      <>
        {hint}
        {head(t('toothOptions.bridge.name'), backToList)}
        <div className={cx('grid gap-1.5', columns)} role="group" aria-label={t('toothOptions.bridge.level')}>
          {bridgeParts.map((id, i) => {
            const n = index.get(id)!;
            const text = t(id === parts.abutment ? 'toothOptions.bridge.abutment' : 'toothOptions.bridge.pontic');
            return visibleKids(n).length ? branch(n, { text, first: i === 0 }) : leaf(id, text, { on: branchHeld(id), first: i === 0 });
          })}
        </div>
      </>,
    );
  }

  if (top?.t === 'own') {
    const editing = top.id ? index.get(top.id) : undefined;
    return level(
      <>
        {hint}
        {head(t(editing ? 'toothOptions.own.editTitle' : 'toothOptions.own.title'), backToList)}
        <OwnItemForm
          key={top.id ?? 'new'}
          side={side}
          initial={editing ? draftOf(editing) : emptyDraft()}
          editing={!!editing}
          onSave={(draft, row) => saveOwn(draft, editing?.id, row)}
          {...(mouth ? { where: { options: mouth.form.rows, initial: mouth.form.rowOf(editing?.id) } } : {})}
          onCancel={() => back()}
          onRetire={editing ? () => retireOwnFromForm(editing.id) : undefined}
        />
      </>,
    );
  }

  if (top?.t === 'group') {
    const g = top.group;
    const items = itemsOf(g);
    if (g === 'other') {
      // Other: "write a note" first, then the rest of the list, then the dentist's own items (each with a pencil) and the way to make another.
      const rest = items.filter((i) => i.kind !== 'root' || (i.id !== 'other' && !ownIds.has(i.id)));
      const hasNote = items.some((i) => i.kind === 'root' && i.id === 'other');
      return level(
        <>
          {hint}
          {head(
            <span className="flex items-center gap-2">
              <SpecialtyIcon id={GROUPS[g].icon} size="sm" />
              {groupName(g)}
            </span>,
            t('toothOptions.backToSpecialties'),
          )}
          <div className={cx('grid gap-1.5', columns)} role="group" aria-label={t('toothOptions.itemsOf', { name: groupName(g) })}>
            {hasNote && leaf('other', t('toothOptions.otherNote'), { on: holds('other') })}
            {rest.map(itemChip)}
          </div>
          <section className="flex flex-col gap-1.5" data-block="own" aria-label={t('toothOptions.own.myOwn')}>
            {heading(<UserRound className="size-4 text-accent-text" aria-hidden />, t('toothOptions.own.myOwn'))}
            {ownRoots.map((n) => (
              <div key={n.id} className="flex items-stretch gap-1.5">
                <div className="min-w-0 flex-1">{optionAt(n.id)}</div>
                {!n.retired && editable(n.id) && (
                  <button
                    type="button"
                    data-own-edit={n.id}
                    disabled={disabled}
                    aria-label={t('toothOptions.own.edit', { name: labelOf(n.id) })}
                    title={t('toothOptions.own.edit', { name: labelOf(n.id) })}
                    onClick={() => open({ t: 'own', id: n.id }, `[data-own-edit="${n.id}"]`)}
                    className="grid min-h-11 w-11 shrink-0 place-items-center rounded-lg border border-line bg-surface text-ink-2 outline-none transition-colors hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50 disabled:opacity-45"
                  >
                    <Pencil className="size-4" aria-hidden />
                  </button>
                )}
              </div>
            ))}
            {addOwnButton('self-start')}
          </section>
        </>,
      );
    }
    return level(
      <>
        {hint}
        {head(
          <span className="flex items-center gap-2">
            <SpecialtyIcon id={GROUPS[g].icon} size="sm" />
            {groupName(g)}
          </span>,
          t('toothOptions.backToSpecialties'),
        )}
        <div className={cx('grid gap-1.5', columns)} role="group" aria-label={t('toothOptions.itemsOf', { name: groupName(g) })}>
          {items.map(itemChip)}
        </div>
      </>,
    );
  }

  if (top?.t === 'tiles') {
    return level(
      <>
        {head(t('toothOptions.browseTitle'), t('toothOptions.backToSuggestions'))}
        {searchField}
        {query ? (
          resultList
        ) : (
          <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={t('toothOptions.browseTitle')}>
            {orderedGroups(marked)
              .map((g) => ({ g, count: countOf(g) }))
              .filter((x) => x.count > 0)
              .map(({ g, count }) => {
                const mine = g === marked;
                const nameText = groupName(g);
                return (
                  <button
                    key={g}
                    type="button"
                    data-group-tile={g}
                    {...(mine ? { 'data-case-group': '' } : {})}
                    aria-label={t(mine ? 'toothOptions.tileAriaMine' : 'toothOptions.tileAria', { name: nameText, count })}
                    onClick={() => open({ t: 'group', group: g }, `[data-group-tile="${g}"]`)}
                    className={cx(
                      'flex min-h-[88px] flex-col items-center justify-center gap-1 rounded-lg border px-1 py-2 text-center outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-accent/50',
                      mine ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:bg-surface-2',
                    )}
                  >
                    <SpecialtyIcon id={GROUPS[g].icon} size="sm" />
                    <span className="text-[12.5px] font-semibold leading-tight text-ink">{nameText}</span>
                    <span className="text-[11.5px] leading-none text-ink-3">{t('toothOptions.itemCount', { count })}</span>
                  </button>
                );
              })}
          </div>
        )}
      </>,
    );
  }

  // ---------------------------------------------------------------- the first screen
  const taken = new Set<string>(held);

  // b. Suggested (Plan) / Common in <specialty> (Findings)
  let suggestItems: PickerSuggestion[] = [];
  let commonItems: string[] = [];
  if (side === 'plan') {
    suggestItems = pinNow ? pinNow.suggest.filter((x) => stays(x.id)) : suggestions.filter((x) => offered(x.id) && !branchHeld(x.id)).slice(0, BLOCK_MAX);
    suggestItems.forEach((x) => taken.add(x.id));
  } else if (marked) {
    // The two bridge roots are ONE "Bridge" item here (it opens the Bridge level), at the place of the first of them; one item toward the limit.
    const partIds = [parts.abutment, parts.pontic];
    if (pinNow) commonItems = pinNow.common.filter((id) => id === BRIDGE || stays(id));
    else {
      const showBridge = main.some((id) => partIds.includes(id) && visibleRoot(id)) && !partIds.some(branchHeld);
      let bridgePlaced = false;
      for (const id of main) {
        if (partIds.includes(id)) {
          if (showBridge && !bridgePlaced) {
            bridgePlaced = true;
            commonItems.push(BRIDGE);
          }
        } else if (visibleRoot(id) && !branchHeld(id)) commonItems.push(id);
      }
      commonItems.splice(BLOCK_MAX);
    }
    commonItems.forEach((id) => (id === BRIDGE ? partIds.forEach((p) => taken.add(p)) : taken.add(id)));
  }
  let suggestBlock: ReactNode = null;
  if (suggestItems.length) {
    const title = t(teethCount > 1 ? 'toothPlan.smart.titleMany' : 'toothPlan.smart.title');
    suggestBlock = (
      <section className="flex flex-col gap-1.5" data-block="suggested" aria-label={title}>
        {heading(<Sparkles className="size-4 text-accent-text" aria-hidden />, title)}
        <div className={cx('grid gap-1.5', columns)}>{suggestItems.map((x) => quickChip(x.id, { text: x.label, sub: x.reason }))}</div>
      </section>
    );
  } else if (commonItems.length && marked) {
    const sp = specialty ? getSpecialty(specialty) : null;
    const title = t('widgets.teeth.smart.common', { group: sp ? (lang === 'ar' ? sp.nameAr : sp.name) : groupName(marked) });
    suggestBlock = (
      <section className="flex flex-col gap-1.5" data-block="common" aria-label={title}>
        {heading(<Sparkles className="size-4 text-accent-text" aria-hidden />, title)}
        <div className={cx('grid gap-1.5', columns)}>{commonItems.map((id) => (id === BRIDGE ? bridgeChip() : quickChip(id, { text: labelOf(id) })))}</div>
      </section>
    );
  }

  // c. You use most
  const usedIds = pinNow
    ? pinNow.used.filter(stays)
    : mouth
      ? mouth.used.map((u) => u.id).filter((id) => !branchHeld(id) && !taken.has(id)).slice(0, BLOCK_MAX)
      : topUsed(usage, { skip: taken, offered: (id) => offered(id) && !branchHeld(id), limit: BLOCK_MAX });
  shown.current = { suggest: suggestItems, common: commonItems, used: usedIds };
  // PROTOTYPE (simple pop-up): when the app already suggests treatments for this problem, the "You use most" list is left out (an orthodontic movement offered for a missing tooth only makes the dentist doubt)
  const usedBlock = usedIds.length && !(readDiagnoseProto() && suggestBlock && !(mouth && readProtoCalm())) ? (
    <section className="flex flex-col gap-1.5" data-block="used" aria-label={t('toothOptions.usedTitle')}>
      {/* PROTOTYPE: in the problem pop-up these are the usual treatments for THIS problem (the app's rules) together with his own habits, so the heading says so */}
      {heading(<Star className="size-4 text-accent-text" aria-hidden />, mouth && readProtoCalm() ? (teethCount > 1 ? pt('Suggested for these problems', 'مقترح لهذه المشكلات') : pt('Suggested for this problem', 'مقترح لهذه المشكلة')) : t('toothOptions.usedTitle'))}
      <div className={cx('grid gap-1.5', columns)}>
        {usedIds.map((id) => {
          const asked = mouth?.used.find((u) => u.id === id);
          if (mouth) return quickChip(id, { text: labelOf(id), ...(asked?.sub ? { sub: asked.sub } : {}), ...(asked?.badge ? { badge: asked.badge } : {}) });
          const kind = id.includes('.');
          if (rootOf(id) === parts.abutment || rootOf(id) === parts.pontic) {
            const role = t(rootOf(id) === parts.abutment ? 'toothOptions.bridge.abutmentShort' : 'toothOptions.bridge.ponticShort');
            return quickChip(id, { text: t('toothOptions.bridge.name'), sub: kind ? `${role} · ${ancestorsOf(id).slice(1).map(name).join(' · ')}` : role });
          }
          return quickChip(id, { text: kind ? labelOf(rootOf(id)) : labelOf(id), sub: kind ? ancestorsOf(id).slice(1).map(name).join(' · ') : undefined });
        })}
      </div>
    </section>
  ) : null;

  // a. On this tooth
  const heldNow = held.filter((id) => !pinned(id));
  const heldTitle = mouth ? (teethCount > 1 ? mouth.words.onThese : mouth.words.onThis) : t(teethCount > 1 ? 'toothOptions.onThese' : 'toothOptions.onThis');
  const heldBlock = heldNow.length ? (
    <section className="flex flex-col gap-1.5" data-block="held" aria-label={heldTitle}>
      {heading(<Check className="size-4 text-accent-text" aria-hidden />, heldTitle)}
      <div className={cx('grid gap-1.5', columns)}>
        {heldNow.map((id) => {
          const text = say(id);
          const orphan = !index.has(id);
          return withNote(
            id,
            id,
            <button
              key={id}
              type="button"
              disabled={disabled}
              data-held-chip={id}
              {...chipProps(id)}
              aria-label={orphan ? t('toothOptions.orphanAria', { name: text }) : t('toothOptions.remove', { name: text })}
              onClick={() => removeFromHeld(id)}
              className={optionButton(true, disabled)}
            >
              {swatch(id)}
              <span className="min-w-0 flex-1 leading-tight">{text}</span>
              <Check className="size-4 shrink-0" aria-hidden />
            </button>,
          );
        })}
      </div>
    </section>
  ) : null;

  // PROTOTYPE (branch proto/diagnose-simple): the short findings pop-up: search first, "Browse all" and "Add your own" right under it, then what the tooth holds, then "Common in ...".
  if (short) {
    // ONE list: what the tooth already holds (ticked, with its camera), then the common findings (a ticked one stays where it was tapped). The camera sits on the chip, not in a block of its own.
    const heldChip = (id: string) => (
      <div key={`h|${id}`} className="flex min-w-0 items-stretch gap-1.5">
        <button type="button" disabled={disabled} data-held-chip={id} {...chipProps(id)} aria-pressed onClick={() => removeFromHeld(id)} className={cx(optionButton(true, disabled), 'min-w-0 flex-1')}>
          {swatch(id)}
          <span className="min-w-0 flex-1 leading-tight">{say(id)}</span>
          <Check className="size-4 shrink-0" aria-hidden />
        </button>
        {short.cameraOf(id)}
      </div>
    );
    const commonChip = (id: string) =>
      id === BRIDGE ? (
        bridgeChip()
      ) : (
        <div key={`c|${id}`} className="flex min-w-0 items-stretch gap-1.5">
          <div className="min-w-0 flex-1 [&>button]:w-full">{quickChip(id, { text: labelOf(id) })}</div>
          {short.cameraOf(id)}
        </div>
      );
    return (
      <div ref={box} data-picker-depth={0} tabIndex={-1} className="flex flex-col gap-3 outline-none">
        <div data-search-slot="">{searchField}</div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Button variant="ghost" size="sm" data-browse="" icon={<LayoutGrid className="size-4" aria-hidden />} onClick={() => open({ t: 'tiles' }, '[data-browse]')} disabled={disabled} className="min-h-11">
            {lang === 'ar' ? t('toothOptions.browse') : 'Browse all'}
          </Button>
          {addOwnButton()}
        </div>
        {query ? (
          resultList
        ) : (
          // one column on a phone: with the camera beside it a chip is too narrow, and its tick touched the word
          <div className="grid grid-cols-1 gap-1.5 min-[460px]:grid-cols-2">
            {heldNow.map(heldChip)}
            {commonItems.map((id) => commonChip(id))}
            {suggestItems.map((x) => quickChip(x.id, { text: x.label }))}
          </div>
        )}
        {short.extra}
      </div>
    );
  }

  // PROTOTYPE (guided Plan, the problem pop-up): ONE bar on top: the search field with "Browse all" and "Add your own" as two small buttons in the same row; under it the quick
  // choices (what the app suggests, then what he uses most), then what the problem already holds.
  if (mouth && readProtoCalm()) {
    const iconBtn = 'grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-surface text-ink-2 outline-none transition-colors hover:border-accent hover:text-accent-text focus-visible:ring-[3px] focus-visible:ring-accent/50';
    return (
      <div ref={box} data-picker-depth={0} tabIndex={-1} className="flex flex-col gap-3 outline-none">
        <div className="flex items-center gap-2" data-search-row>
          <div data-search-slot="" className="min-w-0 flex-1">
            {searchField}
          </div>
          <button type="button" data-browse="" aria-label={t('toothOptions.browse')} title={t('toothOptions.browse')} disabled={disabled} onClick={() => open({ t: 'tiles' }, '[data-browse]')} className={iconBtn}>
            <LayoutGrid className="size-5" aria-hidden />
          </button>
          <button type="button" data-add-own="" aria-label={t('toothOptions.own.add')} title={t('toothOptions.own.add')} disabled={disabled} onClick={() => open({ t: 'own' }, '[data-add-own]')} className={iconBtn}>
            <Plus className="size-5" aria-hidden />
          </button>
        </div>
        {query ? (
          resultList
        ) : (
          <>
            {suggestBlock}
            {usedBlock}
            {heldBlock}
          </>
        )}
      </div>
    );
  }

  return (
    <div ref={box} data-picker-depth={0} tabIndex={-1} className="flex flex-col gap-3 outline-none">
      {query ? (
        resultList
      ) : (
        <>
          {heldBlock}
          {suggestBlock}
          {mouth?.aboveUsed}
          {usedBlock}
        </>
      )}
      {/* While there is text the field moves ABOVE the results by CSS order only: the input is never remounted or moved in the DOM (focus and the phone keyboard stay). */}
      <div data-search-slot="" className={cx(query && 'order-first')}>
        {searchField}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Button variant="ghost" size="sm" data-browse="" icon={<LayoutGrid className="size-4" aria-hidden />} onClick={() => open({ t: 'tiles' }, '[data-browse]')} disabled={disabled} className="min-h-11">
          {t('toothOptions.browse')}
        </Button>
        {addOwnButton()}
      </div>
    </div>
  );
}
