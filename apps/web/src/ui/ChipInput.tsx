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
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Check, Plus, X, Pin, EyeOff, Sparkles, Pencil } from 'lucide-react';
import { useLearning, useSuggestions, type RankOpts } from '@/features/learning/engine';
import { eqi, splitChipText } from '@/lib/text';
import { isCoarsePointer } from '@/lib/hooks';
import { applyScrollDelta, findScrollParent, scrollDelta, stableOrder } from './scrollStable';
import { cx, inputCls } from './primitives';
import { LONG_PRESS_MS, autoScrollDelta, cancelsLongPress, indexFromPoint, keyboardTarget, moveItem, resolveSlot, shouldStartDrag, type Rest } from './chipReorder';

export interface ChipValue {
  text: string;
  hl?: boolean;
}

interface Props {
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
  chipTone?: (v: ChipValue) => 'default' | 'flag';
  /** Picked chips can be dragged (mouse) or long-pressed and dragged (touch) to change their order; Alt+Arrow also moves one. */
  reorderable?: boolean;
  /** Each picked chip gets a pencil button that turns it into a text field. */
  editable?: boolean;
}

interface DragView {
  from: number;
  to: number;
  x: number;
  y: number;
  offX: number;
  offY: number;
  w: number;
}
interface Session {
  id: number;
  type: string;
  x0: number;
  y0: number;
  px: number;
  py: number;
  i: number;
  to: number;
  /** Where the pointer was when `to` last changed (see resolveSlot). */
  rest: Rest | null;
  active: boolean;
  timer: number | undefined;
  raf: number | undefined;
  offX: number;
  offY: number;
  w: number;
  finish: (drop: boolean) => void;
}

const isRtlAt = (el: Element | null) => {
  if (typeof getComputedStyle === 'function' && el && getComputedStyle(el).direction === 'rtl') return true;
  return (el?.closest('[dir]') ?? document.documentElement).getAttribute('dir') === 'rtl';
};

/** The space (px) between two chips on one row of the list: its column gap, or 0 when the browser reports none. */
const columnGapOf = (el: Element | null) => (typeof getComputedStyle === 'function' && el ? Number.parseFloat(getComputedStyle(el).columnGap) || 0 : 0);

export function ChipInput({ field, presets, values, onChange, highlightable, onToggle, isOn, toggleLabel, suggest, context, placeholder, label, visible = 10, renderChipExtra, chipTone, reorderable, editable }: Props) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const ulRef = useRef<HTMLUListElement>(null);
  const liEls = useRef<(HTMLLIElement | null)[]>([]);
  const editRef = useRef<HTMLInputElement>(null);
  const editDone = useRef(true);
  const [editing, setEditing] = useState<{ i: number; draft: string } | null>(null);
  const [dupErr, setDupErr] = useState(false);
  const [drag, setDrag] = useState<DragView | null>(null);
  const [announce, setAnnounce] = useState('');
  const session = useRef<Session | null>(null);
  const suppressClick = useRef(false);
  const focusIndex = useRef<number | null>(null);
  const listId = useId();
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
  const q = text.trim().toLowerCase();
  const matches = useMemo(
    () => (q ? ranked.filter((s) => s.value.toLowerCase().includes(q)).slice(0, 8) : []),
    [ranked, q],
  );

  /** Remember where the suggestions sit now, so a layout change above them can be scrolled away (see scrollStable). */
  const captureTop = () => {
    beforeTop.current = blockRef.current ? blockRef.current.getBoundingClientRect().top : null;
  };
  const commit = (next: ChipValue[]) => {
    captureTop();
    onChange(next);
  };
  useLayoutEffect(() => {
    const before = beforeTop.current;
    beforeTop.current = null;
    if (before === null || !blockRef.current) return;
    const delta = scrollDelta(before, blockRef.current.getBoundingClientRect().top);
    if (delta) applyScrollDelta(findScrollParent(blockRef.current), delta);
  }, [values]);

  // After a keyboard move React re-inserts the chip, which drops focus: give it back to the moved chip.
  useLayoutEffect(() => {
    const at = focusIndex.current;
    focusIndex.current = null;
    if (at !== null) liEls.current[at]?.querySelector<HTMLElement>('[data-chip-main]')?.focus();
  }, [values]);
  useLayoutEffect(() => {
    if (editing) {
      editRef.current?.focus();
      editRef.current?.select();
    }
    // Only when a chip enters edit mode, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?.i]);
  const live = useRef({ values, commit });
  live.current = { values, commit };
  useEffect(() => () => session.current?.finish(false), []);

  // While a chip is being dragged by touch, the page must not scroll under the finger. The blocker is registered ONCE,
  // up front, on the outer box (always mounted, unlike the <ul>, which only exists once there are chips), and not
  // when the long press fires: iOS Safari decides at touchstart whether a touch can still be cancelled, so a
  // touchmove listener added later (a window listener inside activate(), as this used to be) is ignored, the page
  // scrolls, pointercancel ends the drag, and dragging straight down does nothing. It must be a native listener with
  // { passive: false } (React's onTouchMove is passive), and it only cancels once the drag is active, so a quick swipe
  // that starts on a chip (touch-pan-y) still scrolls the page. Do not "simplify" this back to a late listener.
  useEffect(() => {
    const box = boxRef.current;
    if (!reorderable || !box) return;
    const blockScroll = (e: TouchEvent) => {
      if (session.current?.active && e.cancelable) e.preventDefault();
    };
    box.addEventListener('touchmove', blockScroll, { passive: false });
    return () => box.removeEventListener('touchmove', blockScroll);
  }, [reorderable]);

  /** Add ready-made values (suggestions): never split, so a preset that contains a comma stays whole. */
  const addExact = (raws: string[]) => {
    const next = [...values];
    let changed = false;
    for (const raw of raws) {
      const v = raw.trim();
      if (!v) continue;
      if (!next.some((x) => x.text.toLowerCase() === v.toLowerCase())) {
        next.push({ text: v, hl: false });
        changed = true;
      }
      recordUse(field, v, presets);
    }
    if (changed) commit(next);
    setText('');
    setActive(0);
  };
  const add = (raw: string) => addExact([raw]);
  /** Add what the person typed: commas separate several values, unless the whole text is a known suggestion. */
  const addTyped = (raw: string) => {
    const whole = raw.trim();
    if (!whole) return;
    const known = ranked.find((s) => s.value.toLowerCase() === whole.toLowerCase());
    addExact(known ? [known.value] : splitChipText(whole));
  };
  const remove = (i: number) => commit(values.filter((_, j) => j !== i));
  const toggleHl = (i: number) => commit(values.map((v, j) => (j === i ? { ...v, hl: !v.hl } : v)));
  const toggle = onToggle ?? (highlightable ? toggleHl : undefined);
  const on = (v: ChipValue, i: number) => (isOn ? isOn(v, i) : !!v.hl);

  const startEdit = (i: number) => {
    editDone.current = false;
    setDupErr(false);
    setEditing({ i, draft: values[i]?.text ?? '' });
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
    if (!old || !next || next === old.text) return finishEdit();
    if (values.some((x, j) => j !== i && eqi(x.text, next))) {
      if (fromBlur) return finishEdit();
      setDupErr(true);
      return;
    }
    editDone.current = true;
    commit(values.map((x, j) => (j === i ? { ...x, text: next } : x)));
    recordUse(field, next, presets);
    finishEdit();
  };

  /** Alt+Arrow moves the focused chip one place in reading order (mirrored in right-to-left). */
  const onChipKey = (e: KeyboardEvent<HTMLElement>, i: number) => {
    if (!reorderable || !e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || (e.target as HTMLElement).tagName === 'INPUT') return;
    e.preventDefault();
    const rtl = isRtlAt(ulRef.current);
    const dir = (e.key === 'ArrowRight') !== rtl ? 1 : -1;
    const to = keyboardTarget(i, dir, values.length);
    if (to === null) return;
    focusIndex.current = to;
    commit(moveItem(values, i, to));
    setAnnounce(t('chips.moved', { pos: to + 1, total: values.length }));
  };

  /** Mouse: drag after a few px. Touch: hold ~350 ms (a swipe before that still scrolls), then drag. */
  const onChipPointerDown = (e: ReactPointerEvent<HTMLElement>, i: number) => {
    if (!reorderable || editing || session.current || values.length < 2) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-chip-action],input')) return;
    const box = liEls.current[i]?.getBoundingClientRect();
    if (!box) return;
    const rtl = isRtlAt(ulRef.current);
    const count = values.length;
    const range = values.map((_, k) => k);
    const s: Session = {
      id: e.pointerId, type: e.pointerType, x0: e.clientX, y0: e.clientY, px: e.clientX, py: e.clientY,
      i, to: i, rest: null, active: false, timer: undefined, raf: undefined,
      offX: e.clientX - box.left, offY: e.clientY - box.top, w: box.width, finish: () => undefined,
    };
    session.current = s;

    const update = () => {
      const others = moveItem(range, s.i, s.to).filter((k) => k !== s.i);
      const rects = others.flatMap((k) => liEls.current[k]?.getBoundingClientRect() ?? []);
      // The dragged chip's own placeholder, the list's width and the gap between chips tell indexFromPoint which rows the
      // chip could share (two chips fit one row only with the gap between them counted).
      const list = ulRef.current?.getBoundingClientRect();
      const proposed = indexFromPoint(rects, s.px, s.py, rtl, liEls.current[s.i]?.getBoundingClientRect(), list?.width, columnGapOf(ulRef.current));
      // A pointer that rests must not make the chip flip between two places as the list re-flows (see resolveSlot).
      const settled = resolveSlot(s.to, proposed, { x: s.px - (list?.left ?? 0), y: s.py - (list?.top ?? 0) }, s.rest);
      s.to = settled.slot;
      s.rest = settled.rest;
      setDrag({ from: s.i, to: s.to, x: s.px, y: s.py, offX: s.offX, offY: s.offY, w: s.w });
    };
    const tick = () => {
      if (session.current !== s || !s.active) return;
      const sc = findScrollParent(ulRef.current);
      const doc = !sc || sc === document.scrollingElement || sc === document.documentElement;
      const r = doc ? null : sc.getBoundingClientRect();
      const d = autoScrollDelta(s.py, r ? r.top : 0, r ? r.bottom : window.innerHeight);
      if (d && applyScrollDelta(sc, d)) update();
      s.raf = requestAnimationFrame(tick);
    };
    const activate = () => {
      s.active = true;
      window.clearTimeout(s.timer);
      if (s.type === 'touch') navigator.vibrate?.(10);
      document.body.style.userSelect = 'none';
      window.getSelection()?.removeAllRanges();
      update();
      s.raf = requestAnimationFrame(tick);
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== s.id) return;
      s.px = ev.clientX;
      s.py = ev.clientY;
      if (s.active) {
        ev.preventDefault();
        update();
      } else if (s.type === 'touch') {
        if (cancelsLongPress(s.px - s.x0, s.py - s.y0)) s.finish(false); // it is a scroll
      } else if (shouldStartDrag(s.type, s.px - s.x0, s.py - s.y0)) activate();
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId === s.id) s.finish(true);
    };
    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId === s.id) s.finish(false);
    };
    const onEsc = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === 'Escape') s.finish(false);
    };
    s.finish = (drop) => {
      window.clearTimeout(s.timer);
      if (s.raf !== undefined) cancelAnimationFrame(s.raf);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onEsc);
      document.body.style.userSelect = '';
      if (session.current === s) session.current = null;
      if (!s.active) return;
      s.active = false;
      suppressClick.current = true; // the click that follows the release must not toggle the highlight
      window.setTimeout(() => (suppressClick.current = false), 60);
      setDrag(null);
      if (drop && s.to !== s.i) {
        live.current.commit(moveItem(live.current.values, s.i, s.to));
        setAnnounce(t('chips.moved', { pos: s.to + 1, total: count }));
      }
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onEsc);
    if (s.type === 'touch') s.timer = window.setTimeout(activate, LONG_PRESS_MS);
  };

  const onInput = (raw: string) => {
    const known = ranked.some((s) => s.value.toLowerCase() === raw.trim().toLowerCase());
    if (/[,،]/.test(raw) && !known) {
      // Everything before the last comma is finished; what follows it is still being typed.
      const cut = Math.max(raw.lastIndexOf(','), raw.lastIndexOf('،'));
      addExact(splitChipText(raw.slice(0, cut + 1)));
      setText(raw.slice(cut + 1).trimStart());
    } else setText(raw);
    setOpen(true);
    setActive(0);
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
      if (open && matches[active] && q) add(matches[active].value);
      else addTyped(text);
    } else if (e.key === 'ArrowDown' && matches.length) {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (a + 1) % matches.length);
    } else if (e.key === 'ArrowUp' && matches.length) {
      e.preventDefault();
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
  /** Indexes of the picked chips in display order: while one is dragged, the others make room where it would land. */
  const order = values.map((_, i) => i);
  if (drag) order.splice(0, order.length, ...moveItem(order, drag.from, drag.to));

  return (
    <div ref={boxRef} className="flex flex-col gap-2.5" onMouseDown={keepFocus}>
      {values.length > 0 && (
        <ul ref={ulRef} className="flex flex-wrap gap-1.5" aria-label={t('chips.selected')}>
          {order.map((i) => {
            const v = values[i]!;
            const flag = chipTone?.(v) === 'flag';
            const pressed = on(v, i);
            const label = toggleLabel ?? t('chips.highlight');
            const isEditing = editing?.i === i;
            const lifted = drag?.from === i;
            const body = (
              <>
                {renderChipExtra?.(v, i)}
                <span className="py-1 text-start">{v.text}</span>
              </>
            );
            return (
              <li key={keys[i]} ref={(el) => void (liEls.current[i] = el)} className={lifted ? 'relative' : undefined}>
                <span
                  onPointerDown={reorderable ? (e) => onChipPointerDown(e, i) : undefined}
                  onKeyDown={reorderable ? (e) => onChipKey(e, i) : undefined}
                  onClickCapture={(e) => {
                    if (suppressClick.current) {
                      e.stopPropagation();
                      e.preventDefault();
                    }
                  }}
                  onContextMenu={reorderable ? (e) => isCoarsePointer() && e.preventDefault() : undefined}
                  className={cx(
                    chipCls(v, flag),
                    reorderable && 'touch-pan-y select-none [-webkit-touch-callout:none]',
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
                      {toggle ? (
                        <button
                          type="button"
                          data-chip-main
                          aria-pressed={pressed}
                          aria-keyshortcuts={reorderable ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
                          title={label}
                          onClick={() => toggle(i)}
                          className="inline-flex min-h-[inherit] cursor-pointer items-center gap-1 rounded-s-full ps-3 pe-1"
                        >
                          {body}
                        </button>
                      ) : (
                        <span
                          data-chip-main
                          tabIndex={reorderable ? 0 : undefined}
                          aria-keyshortcuts={reorderable ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
                          className="inline-flex items-center gap-1 ps-3 pe-1"
                        >
                          {body}
                        </span>
                      )}
                      {editable && (
                        <button
                          type="button"
                          data-chip-action
                          title={t('chips.edit')}
                          aria-label={`${t('chips.edit')} ${v.text}`}
                          onClick={() => startEdit(i)}
                          className="grid h-7 w-7 shrink-0 place-items-center rounded-full opacity-70 hover:bg-black/10 hover:opacity-100 pointer-coarse:h-11 pointer-coarse:w-11"
                        >
                          <Pencil className="size-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        data-chip-action
                        aria-label={`${t('common.remove')} ${v.text}`}
                        onClick={() => remove(i)}
                        className="me-1 grid size-7 shrink-0 place-items-center rounded-full opacity-70 hover:bg-black/10 hover:opacity-100 pointer-coarse:size-11"
                      >
                        <X className="size-3.5" />
                      </button>
                    </>
                  )}
                </span>
                {lifted && <span aria-hidden className="pointer-events-none absolute inset-0 rounded-full border-2 border-dashed border-accent/50" />}
              </li>
            );
          })}
        </ul>
      )}
      {dupErr && (
        <p role="alert" className="text-[12.5px] font-medium text-danger">
          {t('chips.duplicate')}
        </p>
      )}
      {reorderable && values.length >= 2 && !editing && <p className="text-[12px] text-ink-3">{t('chips.reorderHint')}</p>}
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>
      {drag && values[drag.from] && typeof document !== 'undefined'
        ? createPortal(
            <span
              aria-hidden
              className={cx(chipCls(values[drag.from]!, chipTone?.(values[drag.from]!) === 'flag'), 'pointer-events-none fixed z-[var(--z-toast)] scale-105 cursor-grabbing shadow-lg')}
              style={{ left: drag.x - drag.offX, top: drag.y - drag.offY, width: drag.w }}
            >
              <span className="inline-flex items-center gap-1 px-3 py-1">
                {renderChipExtra?.(values[drag.from]!, drag.from)}
                {values[drag.from]!.text}
              </span>
            </span>,
            document.body,
          )
        : null}

      <div className="relative">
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
                <span className="flex-1">{highlight(m.value, q)}</span>
                {m.learned && <Sparkles className="size-3.5 text-accent" aria-label={t('chips.learnedHint')} />}
              </li>
            ))}
          </ul>
        )}
      </div>

      {shown.length > 0 && (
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
                  {s.value}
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

function chipCls(v: ChipValue, flag: boolean) {
  return cx(
    'group inline-flex min-h-9 items-center rounded-full border text-[13.5px] font-semibold pointer-coarse:min-h-11',
    'transition-[background-color,border-color,color] duration-150',
    v.hl ? 'border-transparent bg-hl text-hl-text' : flag ? 'border-danger/30 bg-danger-soft text-danger' : 'border-transparent bg-accent text-on-accent',
  );
}

export function highlight(text: string, q: string) {
  if (!q) return text;
  const i = text.toLowerCase().indexOf(q);
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded bg-accent-soft px-0.5 text-accent-text">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}
