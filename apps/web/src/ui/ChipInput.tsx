import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Check, Circle, CircleSlash, MoreHorizontal, Plus, X, Pin, EyeOff, Sparkles, Pencil, Trash2 } from 'lucide-react';
import { useLearning, useSuggestions, type RankOpts } from '@/features/learning/engine';
import { eqi, splitChipText } from '@/lib/text';
import { isCoarsePointer } from '@/lib/hooks';
import { applyScrollDelta, findScrollParent, scrollDelta, stableOrder } from './scrollStable';
import { cx, inputCls } from './primitives';
import { Menu, type MenuItem } from './overlays';
import { moveItem } from './chipReorder';
import { useReorderGesture, type AwayOptions } from './useReorderGesture';

export interface ChipValue {
  text: string;
  hl?: boolean;
  /** The caller's own tag for a chip (kept as it is by every change; the list never looks at it). A list that holds the steps of several stages tells them apart with it. */
  ref?: string;
}

/** The state of a chip that is a step of a treatment journey. */
export type ChipStatus = 'planned' | 'done' | 'skipped';

/**
 * A small "…" menu at the end of every picked row (rows only): Edit, the caller's own items, Move up, Move down (only when the caller gives their words; rows that can be dragged do without) and Remove. It is how a row is changed where the row itself
 * is mostly a tap target (the Track chapter's tick), so nothing there is a slip away from deleting. The words are the caller's, in the app language.
 */
export interface RowMenu {
  /** The accessible name of a row's "…" button, e.g. "More for Crown". */
  label: (v: ChipValue) => string;
  edit: string;
  up?: string;
  down?: string;
  remove: string;
  /** More items, between Edit and Move up. */
  extra?: (v: ChipValue, i: number) => MenuItem[];
  /** A row was removed from the menu (the caller can offer Undo). */
  onRemoved?: (v: ChipValue, i: number) => void;
}

/**
 * What a page that lets items be dragged from one list into another needs to know about a list (see `register`): its element, its items in stored order, the dashed
 * slot while it has one and how many items it holds. The lists hand out functions, not elements, so the page always reads the current ones.
 */
export interface ChipListApi {
  list: () => HTMLElement | null;
  item: (i: number) => HTMLElement | null;
  placeholder: () => HTMLElement | null;
  count: () => number;
}

interface Props<A = never> {
  /** Learning field key, e.g. "ortho|problem.0". */
  field: string;
  presets: readonly string[];
  values: ChipValue[];
  onChange: (next: ChipValue[]) => void;
  /** Clicking a chip toggles its highlight (yellow in the files). Shorthand for `onToggle` that flips `hl`. */
  highlightable?: boolean;
  /**
   * Generic tap-anywhere toggle: the whole chip becomes a button that calls this with the chip's index.
   * Use with `isOn` (defaults to the chip's `hl`) and `toggleLabel` (tooltip).
   */
  onToggle?: (i: number) => void;
  isOn?: (v: ChipValue, i: number) => boolean;
  toggleLabel?: string;
  /** Extra ranking options: learn from sibling fields (`pool`), an older key (`alsoFields`) or their presets. */
  suggest?: Pick<RankOpts, 'pool' | 'alsoFields' | 'poolPresets'>;
  /** Other values in the case, to boost co-occurring suggestions. */
  context?: readonly string[];
  placeholder?: string;
  /** Accessible name of the text box (the section or column it belongs to), so a screen reader does not just hear "Add a value". */
  label?: string;
  /** How many suggestion chips to show before "show more". */
  visible?: number;
  /** Render chips with a flag style (findings). */
  renderChipExtra?: (v: ChipValue, i: number) => ReactNode;
  /** An extra button on each picked chip, next to the pencil and the remove button (the star that makes a problem a key finding). Not shown while the chip is being edited. */
  chipAction?: (v: ChipValue, i: number) => ReactNode;
  /**
   * Something drawn inside a row's own card, under its line (rows only): the pictures of a treatment step. A row with nothing (null) is the usual one-line row. The row's own
   * line keeps its place and its size whatever comes under it, so a control on it never moves when this appears; a press that starts inside it is the caller's: mark what
   * is pressable with `data-chip-action`, which never starts a drag. A row with something under it is taller: the drag, its placeholder and the slots work from the row's whole box.
   */
  renderRowBelow?: (v: ChipValue, i: number) => ReactNode;
  /** Something under a picked row, inside the same list item (rows only): the small pictures of a diagnosis point. It moves with the row when the row is dragged. */
  renderChipBelow?: (v: ChipValue, i: number) => ReactNode;
  /** `flag`: the red finding style. `next`: the row that is up next in a journey (rows only). */
  chipTone?: (v: ChipValue) => 'default' | 'flag' | 'next';
  /**
   * The picked chips as full-width rows (one under the other) instead of pills that wrap: the treatment steps of the connected flow's Plan and Track chapters.
   * Everything else (reordering, editing, status, suggestions) works as it does for pills.
   */
  rows?: boolean;
  /** No remove (x) button on the picked chips (the Track chapter has the menu instead). */
  noRemove?: boolean;
  /** A "…" menu at the end of each picked row (rows only; see `RowMenu`). */
  rowMenu?: RowMenu;
  /** Picked chips can be dragged (mouse) or long-pressed and dragged (touch) to change their order; Alt+Arrow also moves one. */
  reorderable?: boolean;
  /** The line under a list that can be put in order, in the caller's own words ("Hold a step and drag it…"); without it the usual one about chips. */
  reorderHint?: string;
  /** The reorder hint is kept for a screen reader only (the page's own help says it), so no sentence is printed under the list. */
  quietHint?: boolean;
  /** No ready-made chips under the add field: the usual and learned suggestions only come up in the list while the dentist types (autocomplete). */
  noChips?: boolean;
  /**
   * Places OUTSIDE this list a picked item can be dropped (a step dragged into another stage), handed to the reorder gesture as it is (see `AwayOptions`). While the item is over one the
   * gap it leaves closes, but its element stays mounted (a touch drag keeps sending its events to the element it started on). With it a list can be dragged from even with one item.
   */
  away?: AwayOptions<A>;
  /**
   * An item from another list is over this one: a dashed slot of that size (px) is drawn at that place (0 = first; past the end = last) and the items make room around it. The list is
   * drawn even when it is empty while it has one. The page that routes the drag finds the slot again through `register` (`placeholder`).
   */
  incoming?: { slot: number; w: number; h: number } | null;
  /** Called with this list's `ChipListApi` when it appears and with null when it goes away. Pass a stable function (it is called again whenever it changes). */
  register?: (api: ChipListApi | null) => void;
  /** Each picked chip gets a pencil button that turns it into a text field. */
  editable?: boolean;
  /**
   * Treatment-journey steps: the status of a chip. With BOTH `statusOf` and `onStatus` every picked chip gets a leading status button (a ring for planned,
   * a check for done, a slashed circle for skipped; a tap calls `onStatus` with the chip's text, the caller decides what comes next). Without them
   * the component is exactly what it always was.
   */
  statusOf?: (text: string, v: ChipValue) => ChipStatus;
  onStatus?: (text: string, v: ChipValue) => void;
  /** No text box and no suggestions: a list that only shows its picked rows (the steps under a problem in "By problem"). */
  noAdd?: boolean;
  /**
   * What a picked chip SHOWS (and what its buttons are called for a screen reader), when that is not the stored text: the name the app wrote in the language in use (see
   * `features/cases/appWords.ts`). Only the print changes: a chip's identity, order, duplicates, learning and every `onChange` value stay the stored text. The pencil starts
   * from the shown words, saving them unchanged changes nothing, and saving different words stores what was typed. Without it the component is exactly what it always was.
   */
  labelOf?: (v: ChipValue) => string;
}

export function ChipInput<A = never>({ field, presets, values, onChange, highlightable, onToggle, isOn, toggleLabel, suggest, context, placeholder, label, visible = 10, renderChipExtra, chipAction, renderRowBelow, renderChipBelow, chipTone, rows: asRows, noRemove, rowMenu, reorderable, reorderHint, quietHint, noChips, away, incoming, register, editable, statusOf, onStatus, noAdd, labelOf }: Props<A>) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  /** The dentist moved through the list with the arrow keys (then Enter takes the highlighted one, even with nothing typed). */
  const arrowed = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const ulRef = useRef<HTMLUListElement>(null);
  const liEls = useRef<(HTMLLIElement | null)[]>([]);
  const slotEl = useRef<HTMLLIElement>(null);
  const count = useRef(values.length);
  count.current = values.length;
  const editRef = useRef<HTMLInputElement>(null);
  const editDone = useRef(true);
  const [editing, setEditing] = useState<{ i: number; draft: string } | null>(null);
  const [dupErr, setDupErr] = useState(false);
  const focusIndex = useRef<number | null>(null);
  /** The row whose "…" button gets focus after a change made from its menu (-1: the text box). */
  const menuFocus = useRef<number | null>(null);
  const listId = useId();
  /** What a picked chip shows: its stored text, unless the caller words it for the language in use. */
  const shownOf = (v: ChipValue): string => (labelOf ? labelOf(v) : v.text);
  const recordUse = useLearning((s) => s.use);
  const setFlag = useLearning((s) => s.setFlag);

  // Values already chosen when this field appeared stay out of the suggestions. Values picked while it is on screen stay
  // in their place (shown as picked) so nothing moves under the finger.
  const initial = useRef<string[] | null>(null);
  if (initial.current === null) initial.current = values.map((v) => v.text);
  const exclude = useMemo(() => initial.current!.filter((x) => values.some((v) => eqi(v.text, x))), [values]);
  const ranked = useSuggestions(field, presets, { exclude, context, ...suggest });
  /** Suggestion order is frozen on the first tap; afterwards only newly learned items are appended at the end. */
  const frozen = useRef<string[] | null>(null);
  const sticky = useRef(new Set<string>());
  const blockRef = useRef<HTMLDivElement>(null);
  const beforeTop = useRef<number | null>(null);
  /** The text box's wrapper: the fixed point for rows, whose field has to stay under the finger even when it has no suggestions under it. */
  const fieldRef = useRef<HTMLDivElement>(null);
  const beforeEl = useRef<HTMLElement | null>(null);
  const q = text.trim().toLowerCase();
  const matches = useMemo(
    () =>
      q
        ? ranked.filter((s) => s.value.toLowerCase().includes(q) || (!!labelOf && labelOf({ text: s.value }).toLowerCase().includes(q))).slice(0, 8)
        : // no ready-made chips under the field: the usual and learned suggestions open as the list as soon as the field is tapped (nothing typed yet)
          noChips
          ? ranked.filter((s) => !values.some((v) => eqi(v.text, s.value))).slice(0, 6)
          : [],
    [ranked, q, labelOf, noChips, values],
  );

  /** Remember where the suggestions sit now, so a layout change above them can be scrolled away (see scrollStable). */
  const captureTop = () => {
    const el = blockRef.current ?? (asRows ? fieldRef.current : null);
    beforeEl.current = el;
    beforeTop.current = el ? el.getBoundingClientRect().top : null;
  };
  const commit = (next: ChipValue[]) => {
    captureTop();
    onChange(next);
  };
  useLayoutEffect(() => {
    const before = beforeTop.current;
    const el = beforeEl.current;
    beforeTop.current = null;
    beforeEl.current = null;
    if (before === null || !el?.isConnected) return;
    const delta = scrollDelta(before, el.getBoundingClientRect().top);
    if (delta) applyScrollDelta(findScrollParent(el), delta);
  }, [values]);

  // After a keyboard move React re-inserts the chip, which drops focus: give it back to the moved chip.
  useLayoutEffect(() => {
    const at = focusIndex.current;
    focusIndex.current = null;
    if (at !== null) liEls.current[at]?.querySelector<HTMLElement>('[data-chip-main]')?.focus();
  }, [values]);
  useLayoutEffect(() => {
    const at = menuFocus.current;
    menuFocus.current = null;
    if (at === null) return;
    const menu = at >= 0 ? liEls.current[at]?.querySelector<HTMLElement>('[data-chip-menu]') : null;
    // With no row left the text box is next, unless that would open the keyboard of a phone.
    (menu ?? (isCoarsePointer() ? null : inputRef.current))?.focus();
  }, [values]);
  useLayoutEffect(() => {
    if (editing) {
      editRef.current?.focus();
      editRef.current?.select();
    }
    // Only when a chip enters edit mode, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?.i]);
  /** Add ready-made values (suggestions): never split, so a preset that contains a comma stays whole. */
  const addExact = (raws: string[]) => {
    const next = [...values];
    let changed = false;
    for (const raw of raws) {
      const v = raw.trim();
      if (!v) continue;
      if (!next.some((x) => eqi(x.text, v))) {
        next.push({ text: v, hl: false });
        changed = true;
      }
      recordUse(field, v, presets);
    }
    if (changed) commit(next);
    setText('');
    setActive(0);
    arrowed.current = false;
  };
  const add = (raw: string) => addExact([raw]);
  /** Add what the person typed: commas separate several values, unless the whole text is a known suggestion. */
  const addTyped = (raw: string) => {
    const whole = raw.trim();
    if (!whole) return;
    const known = ranked.find((s) => eqi(s.value, whole));
    addExact(known ? [known.value] : splitChipText(whole));
  };
  const remove = (i: number) => commit(values.filter((_, j) => j !== i));
  const toggleHl = (i: number) => commit(values.map((v, j) => (j === i ? { ...v, hl: !v.hl } : v)));
  /** Move a row one place from its menu; the "…" button of the moved row gets focus back. */
  const shift = (i: number, by: -1 | 1) => {
    const to = i + by;
    if (to < 0 || to >= values.length) return;
    menuFocus.current = to;
    commit(moveItem(values, i, to));
  };
  const removeFromMenu = (i: number) => {
    const gone = values[i];
    if (!gone) return;
    menuFocus.current = Math.min(i, values.length - 2);
    commit(values.filter((_, j) => j !== i));
    rowMenu?.onRemoved?.(gone, i);
  };
  const rowItems = (v: ChipValue, i: number): MenuItem[] =>
    rowMenu
      ? [
          { label: rowMenu.edit, icon: <Pencil aria-hidden />, onSelect: () => startEdit(i) },
          ...(rowMenu.extra?.(v, i) ?? []),
          ...(rowMenu.up ? [{ label: rowMenu.up, icon: <ArrowUp aria-hidden />, onSelect: () => shift(i, -1), disabled: i === 0 }] : []),
          ...(rowMenu.down ? [{ label: rowMenu.down, icon: <ArrowDown aria-hidden />, onSelect: () => shift(i, 1), disabled: i === values.length - 1 }] : []),
          { label: rowMenu.remove, icon: <Trash2 aria-hidden />, onSelect: () => removeFromMenu(i), danger: true, separatorBefore: true },
        ]
      : [];
  /** Rows with something under them (a diagnosis point): in a narrow box the words take the first line and the buttons the one below, so the words are never squeezed to a few letters. */
  const wrapActions = !!asRows && !!renderChipBelow;
  // Rows that carry something in front of the name (the treatment steps with their teeth badge): they wrap, so the badge drops above the name and the buttons under it before the name is squeezed.
  const stepRows = !!asRows && !!renderChipExtra;
  const toggle = onToggle ?? (highlightable ? toggleHl : undefined);
  const on = (v: ChipValue, i: number) => (isOn ? isOn(v, i) : !!v.hl);

  const startEdit = (i: number) => {
    editDone.current = false;
    setDupErr(false);
    setEditing({ i, draft: values[i] ? shownOf(values[i]!) : '' });
  };
  const finishEdit = () => {
    editDone.current = true;
    setEditing(null);
    setDupErr(false);
  };
  /** Enter / leaving the field saves; empty or unchanged text keeps the old chip; a duplicate is refused. */
  const commitEdit = (fromBlur = false) => {
    if (!editing || editDone.current) return;
    const { i, draft } = editing;
    const old = values[i];
    const next = draft.trim();
    if (!old || !next || next === old.text || next === shownOf(old)) return finishEdit();
    if (values.some((x, j) => j !== i && (eqi(x.text, next) || eqi(shownOf(x), next)))) {
      if (fromBlur) return finishEdit();
      setDupErr(true);
      return;
    }
    editDone.current = true;
    commit(values.map((x, j) => (j === i ? { ...x, text: next } : x)));
    recordUse(field, next, presets);
    finishEdit();
  };

  // A page that moves items between lists asks each one for its elements (read when it needs them, once per frame at most).
  useEffect(() => {
    if (!register) return;
    register({ list: () => ulRef.current, item: (i) => liEls.current[i] ?? null, placeholder: () => slotEl.current, count: () => count.current });
    return () => register(null);
  }, [register]);

  const { drag, order, announce, floatRef, onPointerDown, onKeyDown, onClickCapture, onContextMenu } = useReorderGesture<A>({
    enabled: !!reorderable,
    paused: !!editing,
    away,
    count: values.length,
    getItem: (i) => liEls.current[i] ?? null,
    getContainer: () => ulRef.current,
    // The outer box is always mounted (the <ul> only exists once there are chips), so it carries the touch scroll blocker.
    getBox: () => boxRef.current,
    onMove: (from, to, via) => {
      if (via === 'key') focusIndex.current = to; // React re-inserts the moved chip, which drops focus: it is given back after the render
      commit(moveItem(values, from, to));
    },
    describeMove: (pos, total) => t('chips.moved', { pos, total }),
  });

  const onInput = (raw: string) => {
    const known = ranked.some((s) => eqi(s.value, raw));
    if (/[,،]/.test(raw) && !known) {
      // Everything before the last comma is finished; what follows it is still being typed.
      const cut = Math.max(raw.lastIndexOf(','), raw.lastIndexOf('،'));
      addExact(splitChipText(raw.slice(0, cut + 1)));
      setText(raw.slice(cut + 1).trimStart());
    } else setText(raw);
    setOpen(true);
    setActive(0);
    arrowed.current = false;
  };

  /** Leaving the field never loses typed text, unless focus only moved to a control of this same field. */
  const onBlur = (e: FocusEvent<HTMLInputElement>) => {
    if (!boxRef.current?.contains(e.relatedTarget as Node | null)) addTyped(text);
    setTimeout(() => setOpen(false), 120);
  };
  /** Clicking a suggestion, "Add" or a chip control must not move focus out of the input (which would commit the text). */
  const keepFocus = (e: MouseEvent<HTMLElement>) => {
    // On a touch screen a tap must never move focus (and so open the keyboard); when the field already has focus it keeps it.
    if (isCoarsePointer() && document.activeElement !== inputRef.current) return;
    if ((e.target as HTMLElement).closest('button,[role="option"]')) e.preventDefault();
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      // a match is taken by Enter when something was typed, or when the dentist chose it with the arrow keys in the list that opens on an empty field
      if (open && matches[active] && (q || arrowed.current)) add(matches[active].value);
      else addTyped(text);
    } else if (e.key === 'ArrowDown' && matches.length) {
      e.preventDefault();
      setOpen(true);
      arrowed.current = true;
      setActive((a) => (a + 1) % matches.length);
    } else if (e.key === 'ArrowUp' && matches.length) {
      e.preventDefault();
      arrowed.current = true;
      setActive((a) => (a - 1 + matches.length) % matches.length);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const isPicked = (value: string) => values.some((v) => eqi(v.text, value));
  // `frozen` is a ref that only ever changes together with `values`.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ordered = useMemo(() => stableOrder(ranked, frozen.current), [ranked, values]);
  const list = ordered.filter((s) => !isPicked(s.value) || sticky.current.has(s.value.toLowerCase()));
  const shown = expanded ? list : list.slice(0, visible);

  /** Tap a suggestion: pick it, or take it back out if it is already picked. It never changes position. */
  const tapSuggestion = (value: string) => {
    if (!frozen.current) frozen.current = ordered.map((s) => s.value.toLowerCase());
    const at = values.findIndex((v) => eqi(v.text, value));
    if (at >= 0) remove(at);
    else {
      sticky.current.add(value.toLowerCase());
      add(value);
    }
  };

  /** Stable per-chip keys (text + n-th occurrence), so a chip keeps its element, and focus, when it changes place. */
  const keys = useMemo(() => {
    const seen = new Map<string, number>();
    return values.map((v) => {
      const k = v.text.toLowerCase();
      const n = seen.get(k) ?? 0;
      seen.set(k, n + 1);
      return `${k}#${n}`;
    });
  }, [values]);
  /** Another list's item is over this one: its dashed slot goes in at the place it would take (the items around it make room). */
  const withSlot = (items: ReactNode[]): ReactNode[] => {
    if (!incoming) return items;
    const at = Math.max(0, Math.min(items.length, Math.trunc(incoming.slot)));
    const slot = (
      <li
        key="drop-slot"
        ref={slotEl}
        aria-hidden
        data-drop-slot
        style={asRows ? { height: incoming.h } : { width: incoming.w, height: incoming.h }}
        className={cx('max-w-full border-2 border-dashed border-accent/60 bg-accent-soft/30', asRows ? 'w-full rounded-xl' : 'rounded-full')}
      />
    );
    return [...items.slice(0, at), slot, ...items.slice(at)];
  };
  return (
    <div ref={boxRef} className="flex flex-col gap-2.5" onMouseDown={keepFocus}>
      {(values.length > 0 || !!incoming) && (
        <ul ref={ulRef} className={cx('flex gap-1.5', asRows ? 'flex-col' : 'flex-wrap')} aria-label={t('chips.selected')}>
          {withSlot(order.map((i) => {
            const v = values[i]!;
            const tone = chipTone?.(v);
            const flag = tone === 'flag';
            const pressed = on(v, i);
            const label = toggleLabel ?? t('chips.highlight');
            const isEditing = editing?.i === i;
            const lifted = drag?.from === i;
            // The item that is over another list leaves this one (the gap closes), but its element stays: a touch drag would stop sending its events to a removed element.
            const gone = lifted && drag?.away === true;
            const status = statusOf && onStatus ? statusOf(v.text, v) : undefined;
            const below = asRows ? renderRowBelow?.(v, i) : null;
            const body = (
              <>
                {renderChipExtra?.(v, i)}
                <span data-chip-name className={cx('py-1 text-start', asRows && cx('min-w-0 break-words', stepRows && 'flex-1 basis-[min(9rem,100%)]'), status === 'skipped' && 'line-through')}>{labelOf ? <bdi>{shownOf(v)}</bdi> : v.text}</span>
                {/* A strike-through is only visual: say it in words too. */}
                {status === 'skipped' && <span className="sr-only">{t('journey.chipSkippedWord')}</span>}
              </>
            );
            return (
              <li key={keys[i]} ref={(el) => void (liEls.current[i] = el)} className={gone ? 'absolute size-0 overflow-hidden' : cx(lifted && 'relative', asRows && 'w-full')}>
                <span
                  onPointerDown={reorderable ? (e) => onPointerDown(e, i) : undefined}
                  onKeyDown={reorderable ? (e) => onKeyDown(e, i) : undefined}
                  onClickCapture={onClickCapture}
                  onContextMenu={reorderable ? onContextMenu : undefined}
                  className={cx(
                    chipCls(v, flag, status, asRows, tone === 'next', wrapActions, stepRows),
                    // With something under the line the card wraps: the line is the first row of it, and what is under it the second (it asks for the whole width)
                    asRows && renderRowBelow && 'flex-wrap',
                    reorderable && 'reorder-handle touch-pan-y select-none [-webkit-touch-callout:none]',
                    isEditing && (dupErr ? 'ring-2 ring-danger' : 'ring-2 ring-ink/40'),
                    lifted && 'opacity-0',
                  )}
                >
                  {isEditing && editing ? (
                    <input
                      ref={editRef}
                      value={editing.draft}
                      onChange={(e) => {
                        setEditing({ i, draft: e.target.value });
                        setDupErr(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitEdit();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          finishEdit();
                        }
                      }}
                      onBlur={() => commitEdit(true)}
                      enterKeyHint="done"
                      aria-label={t('chips.edit')}
                      aria-invalid={dupErr || undefined}
                      autoComplete="off"
                      style={{ width: `${Math.max(8, editing.draft.length + 2)}ch` }}
                      className="min-w-0 max-w-full bg-transparent py-1 ps-3 pe-3 text-[13.5px] font-semibold text-inherit outline-none"
                    />
                  ) : (
                    <>
                      {status && onStatus && (
                        <button
                          type="button"
                          data-chip-action
                          data-chip-status={status}
                          aria-pressed={status === 'done' ? true : status === 'skipped' ? 'mixed' : false}
                          aria-label={`${t(`journey.chip.${status}`)} · ${shownOf(v)}`}
                          title={t(`journey.chip.${status}`)}
                          onClick={() => onStatus(v.text, v)}
                          className={cx('ms-0.5 grid shrink-0 place-items-center rounded-full hover:bg-black/10 pointer-coarse:size-11', asRows ? 'size-9' : 'size-7')}
                        >
                          {status === 'done' ? (
                            <Check className={cx('text-ok', asRows ? 'size-5' : 'size-4')} aria-hidden />
                          ) : status === 'skipped' ? (
                            <CircleSlash className={asRows ? 'size-5' : 'size-4'} aria-hidden />
                          ) : (
                            <Circle className={asRows ? 'size-5' : 'size-4'} aria-hidden />
                          )}
                        </button>
                      )}
                      {toggle ? (
                        <button
                          type="button"
                          data-chip-main
                          aria-pressed={pressed}
                          aria-keyshortcuts={reorderable ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
                          title={label}
                          onClick={() => toggle(i)}
                          className={cx('inline-flex cursor-pointer items-center gap-1 pe-1', wrapActions ? 'min-h-10 basis-full @[28rem]:min-h-[inherit] @[28rem]:basis-0' : 'min-h-[inherit]', asRows && cx('min-w-0 flex-1 text-start', stepRows && 'flex-wrap gap-y-0.5', stepRows && !wrapActions && 'basis-[7.5rem]'), status ? 'ps-1' : asRows ? 'rounded-s-xl ps-3' : 'rounded-s-full ps-3')}
                        >
                          {body}
                        </button>
                      ) : (
                        <span
                          data-chip-main
                          tabIndex={reorderable ? 0 : undefined}
                          aria-keyshortcuts={reorderable ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
                          className={cx('inline-flex items-center gap-1 pe-1', asRows && cx('min-w-0 flex-1', stepRows && 'flex-wrap gap-y-0.5', stepRows && !wrapActions && 'basis-[7.5rem]'), wrapActions && 'basis-full py-1 @[28rem]:basis-0 @[28rem]:py-0', status ? 'ps-1' : 'ps-3')}
                        >
                          {body}
                        </span>
                      )}
                      {chipAction?.(v, i)}
                      {editable && (
                        <button
                          type="button"
                          data-chip-action
                          title={t('chips.edit')}
                          aria-label={`${t('chips.edit')} ${shownOf(v)}`}
                          onClick={() => startEdit(i)}
                          className="grid h-7 w-7 shrink-0 place-items-center rounded-full opacity-70 hover:bg-black/10 hover:opacity-100 pointer-coarse:h-11 pointer-coarse:w-11"
                        >
                          <Pencil className="size-3.5" />
                        </button>
                      )}
                      {!noRemove && (
                        <button
                          type="button"
                          data-chip-action
                          aria-label={`${t('common.remove')} ${shownOf(v)}`}
                          onClick={() => remove(i)}
                          className="me-1 grid size-7 shrink-0 place-items-center rounded-full opacity-70 hover:bg-black/10 hover:opacity-100 pointer-coarse:size-11"
                        >
                          <X className="size-3.5" />
                        </button>
                      )}
                      {asRows && rowMenu && (
                        <Menu
                          align={i18n.language === 'ar' ? 'start' : 'end'}
                          trigger={
                            <button
                              type="button"
                              data-chip-action
                              data-chip-menu
                              aria-label={rowMenu.label(v)}
                              title={rowMenu.label(v)}
                              className="me-0.5 grid size-11 shrink-0 place-items-center rounded-full text-ink-3 outline-none transition-colors duration-150 hover:bg-black/10 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-accent/40"
                            >
                              <MoreHorizontal className="size-[18px]" aria-hidden />
                            </button>
                          }
                          items={rowItems(v, i)}
                        />
                      )}
                    </>
                  )}
                  {below ? <span className="order-last block min-w-0 basis-full">{below}</span> : null}
                </span>
                {asRows && !isEditing && renderChipBelow && <div className={lifted ? 'invisible' : undefined}>{renderChipBelow(v, i)}</div>}
                {lifted && <span aria-hidden className={cx('pointer-events-none absolute inset-0 border-2 border-dashed border-accent/50', asRows ? 'rounded-xl' : 'rounded-full')} />}
              </li>
            );
          }))}
        </ul>
      )}
      {dupErr && (
        <p role="alert" className="text-[12.5px] font-medium text-danger">
          {t('chips.duplicate')}
        </p>
      )}
      {reorderable && values.length >= (away ? 1 : 2) && !editing && <p className={quietHint ? 'sr-only' : 'text-[12px] text-ink-3'}>{reorderHint ?? t('chips.reorderHint')}</p>}
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>
      {drag && values[drag.from] && typeof document !== 'undefined'
        ? createPortal(
            // The outer box is moved by the hook (a transform written to it, never React state); the lift scale is on the inner chip.
            <span aria-hidden ref={floatRef} className="pointer-events-none fixed left-0 top-0 z-[var(--z-toast)] flex will-change-transform" style={{ width: drag.w }}>
              <span className={cx(chipCls(values[drag.from]!, chipTone?.(values[drag.from]!) === 'flag', undefined, asRows), 'w-full scale-105 cursor-grabbing shadow-lg motion-reduce:scale-100')}>
                <span className="inline-flex items-center gap-1 px-3 py-1">
                  {renderChipExtra?.(values[drag.from]!, drag.from)}
                  {shownOf(values[drag.from]!)}
                </span>
              </span>
            </span>,
            document.body,
          )
        : null}

      {!noAdd && (
      <div ref={fieldRef} className="relative">
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => onInput(e.target.value)}
          onKeyDown={onKey}
          onFocus={() => setOpen(true)}
          onBlur={onBlur}
          placeholder={placeholder ?? t('chips.typeEnter')}
          aria-label={label}
          className={cx(inputCls, 'h-11', text.trim() && 'pe-24')}
          role="combobox"
          aria-expanded={open && matches.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
        />
        {text.trim() && (
          <button
            type="button"
            onClick={() => {
              addTyped(text);
              inputRef.current?.focus();
            }}
            className="absolute inset-y-0 end-0 inline-flex items-center gap-1 rounded-e-[10px] px-3.5 text-[13.5px] font-semibold text-accent-text transition-colors duration-150 hover:bg-accent-soft"
          >
            <Plus className="size-4" />
            {t('chips.add')}
          </button>
        )}
        {open && matches.length > 0 && (
          <ul
            id={listId}
            role="listbox"
            className="absolute inset-x-0 top-full z-[var(--z-popover)] mt-1.5 overflow-hidden rounded-xl border border-line bg-surface p-1 shadow-lg"
          >
            {matches.map((m, i) => (
              <li
                key={m.value}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  add(m.value);
                }}
                onMouseEnter={() => setActive(i)}
                className={cx('flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-[14px]', i === active ? 'bg-surface-2 text-ink' : 'text-ink-2')}
              >
                <span className="flex-1">{labelOf ? <bdi>{highlight(labelOf({ text: m.value }), q)}</bdi> : highlight(m.value, q)}</span>
                {m.learned && <Sparkles className="size-3.5 text-accent" aria-label={t('chips.learnedHint')} />}
              </li>
            ))}
          </ul>
        )}
      </div>
      )}

      {!noAdd && !noChips && shown.length > 0 && (
        <div ref={blockRef} className="flex flex-wrap gap-1.5">
          {shown.map((s) => {
            const picked = isPicked(s.value);
            return (
              <span key={s.value} className="group relative inline-flex">
                <button
                  type="button"
                  aria-pressed={picked}
                  title={picked ? t('chips.pickedTap') : undefined}
                  onClick={() => tapSuggestion(s.value)}
                  className={cx(
                    'inline-flex min-h-9 items-center gap-1 rounded-full border px-3 text-[13px] font-medium pointer-coarse:min-h-11',
                    'transition-[background-color,border-color,color] duration-150',
                    picked
                      ? 'border-accent bg-accent text-on-accent'
                      : s.learned
                        ? 'border-accent/35 bg-accent-soft text-accent-text hover:border-accent'
                        : 'border-line bg-surface text-ink-2 hover:border-accent hover:text-accent-text',
                  )}
                >
                  {picked ? (
                    <Check className="size-3.5" aria-hidden />
                  ) : s.pinned ? (
                    <Pin className="size-3" />
                  ) : (
                    <Plus className="size-3.5 opacity-60" />
                  )}
                  {labelOf ? <bdi>{labelOf({ text: s.value })}</bdi> : s.value}
                </button>
                {(s.learned || s.pinned) && (
                  <span className="absolute -top-2 end-[-6px] hidden gap-0.5 group-focus-within:flex group-hover:flex">
                    <button
                      type="button"
                      title={s.pinned ? t('chips.unpin') : t('chips.pin')}
                      aria-label={s.pinned ? t('chips.unpin') : t('chips.pin')}
                      onClick={() => setFlag(field, s.value, 'pinned', !s.pinned)}
                      className="grid size-5 place-items-center rounded-full border border-line bg-surface text-ink-3 shadow-sm hover:text-accent"
                    >
                      <Pin className="size-3" />
                    </button>
                    <button
                      type="button"
                      title={t('chips.hide')}
                      aria-label={t('chips.hide')}
                      onClick={() => setFlag(field, s.value, 'hidden', true)}
                      className="grid size-5 place-items-center rounded-full border border-line bg-surface text-ink-3 shadow-sm hover:text-danger"
                    >
                      <EyeOff className="size-3" />
                    </button>
                  </span>
                )}
              </span>
            );
          })}
          {list.length > visible && (
            <button
              type="button"
              onClick={() => setExpanded((x) => !x)}
              className="min-h-9 rounded-full px-3 text-[13px] font-semibold text-accent-text hover:bg-accent-soft pointer-coarse:min-h-11"
            >
              {expanded ? t('chips.showLess') : t('chips.showMore', { count: list.length - visible })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function chipCls(v: ChipValue, flag: boolean, status?: ChipStatus, rows = false, next = false, wrap = false, wrapAlways = false) {
  return cx(
    'group inline-flex items-center border text-[13.5px] font-semibold',
    'transition-[background-color,border-color,color] duration-150',
    rows ? cx('min-h-11 w-full rounded-xl', wrap ? 'flex-wrap @[28rem]:flex-nowrap' : wrapAlways && 'flex-wrap') : 'min-h-9 rounded-full pointer-coarse:min-h-11',
    // A settled step (done or skipped) looks quiet: muted text on a plain surface, the highlight kept as a soft tint. The check, the strike-through and the words keep it readable without colour.
    status === 'done' || status === 'skipped'
      ? cx('border-line text-ink-2', v.hl ? 'bg-hl/40' : 'bg-surface-2')
      : v.hl
        ? 'border-transparent bg-hl text-hl-text'
        : flag
          ? 'border-danger/30 bg-danger-soft text-danger'
          : next
            ? 'border-accent bg-accent-soft text-ink'
            : rows
              ? 'border-line bg-surface text-ink'
              : 'border-transparent bg-accent text-on-accent',
  );
}

function highlight(text: string, q: string) {
  if (!q) return text;
  const i = text.toLowerCase().indexOf(q);
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-sm bg-accent-soft text-accent-text">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}
