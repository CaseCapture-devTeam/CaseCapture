import { useId, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, X, Pin, EyeOff, Sparkles } from 'lucide-react';
import { useLearning, useSuggestions, type RankOpts } from '@/features/learning/engine';
import { splitChipText } from '@/lib/text';
import { cx, inputCls } from './primitives';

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
  /** How many suggestion chips to show before "show more". */
  visible?: number;
  /** Render chips with a flag style (findings). */
  renderChipExtra?: (v: ChipValue, i: number) => ReactNode;
  chipTone?: (v: ChipValue) => 'default' | 'flag';
}

export function ChipInput({ field, presets, values, onChange, highlightable, onToggle, isOn, toggleLabel, suggest, context, placeholder, visible = 10, renderChipExtra, chipTone }: Props) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const recordUse = useLearning((s) => s.use);
  const setFlag = useLearning((s) => s.setFlag);

  const exclude = useMemo(() => values.map((v) => v.text), [values]);
  const ranked = useSuggestions(field, presets, { exclude, context, ...suggest });
  const q = text.trim().toLowerCase();
  const matches = useMemo(
    () => (q ? ranked.filter((s) => s.value.toLowerCase().includes(q)).slice(0, 8) : []),
    [ranked, q],
  );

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
    if (changed) onChange(next);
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
  const remove = (i: number) => onChange(values.filter((_, j) => j !== i));
  const toggleHl = (i: number) => onChange(values.map((v, j) => (j === i ? { ...v, hl: !v.hl } : v)));
  const toggle = onToggle ?? (highlightable ? toggleHl : undefined);
  const on = (v: ChipValue, i: number) => (isOn ? isOn(v, i) : !!v.hl);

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
    } else if (e.key === 'Backspace' && !text && values.length) {
      remove(values.length - 1);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const shown = expanded ? ranked : ranked.slice(0, visible);

  return (
    <div ref={boxRef} className="flex flex-col gap-2.5" onMouseDown={keepFocus}>
      {values.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={t('chips.selected')}>
          {values.map((v, i) => {
            const flag = chipTone?.(v) === 'flag';
            const pressed = on(v, i);
            const label = toggleLabel ?? t('chips.highlight');
            const body = (
              <>
                {renderChipExtra?.(v, i)}
                <span className="py-1 text-start">{v.text}</span>
              </>
            );
            return (
              <li key={v.text + i}>
                <span
                  className={cx(
                    'group inline-flex min-h-9 items-center rounded-full border text-[13.5px] font-semibold pointer-coarse:min-h-11',
                    'transition-[background-color,border-color,color] duration-150',
                    v.hl
                      ? 'border-transparent bg-hl text-hl-text'
                      : flag
                        ? 'border-danger/30 bg-danger-soft text-danger'
                        : 'border-transparent bg-accent text-on-accent',
                  )}
                >
                  {toggle ? (
                    <button
                      type="button"
                      aria-pressed={pressed}
                      title={label}
                      onClick={() => toggle(i)}
                      className="inline-flex min-h-[inherit] cursor-pointer items-center gap-1 rounded-s-full ps-3 pe-1"
                    >
                      {body}
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 ps-3 pe-1">{body}</span>
                  )}
                  <button
                    type="button"
                    aria-label={`${t('common.remove')} ${v.text}`}
                    onClick={() => remove(i)}
                    className="me-1 grid size-7 shrink-0 place-items-center rounded-full opacity-70 hover:bg-black/10 hover:opacity-100 pointer-coarse:size-9"
                  >
                    <X className="size-3.5" />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <div className="relative">
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => onInput(e.target.value)}
          onKeyDown={onKey}
          onFocus={() => setOpen(true)}
          onBlur={onBlur}
          placeholder={placeholder ?? t('chips.typeEnter')}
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
        <div className="flex flex-wrap gap-1.5">
          {shown.map((s) => (
            <span key={s.value} className="group relative inline-flex">
              <button
                type="button"
                onClick={() => add(s.value)}
                className={cx(
                  'inline-flex min-h-9 items-center gap-1 rounded-full border px-3 text-[13px] font-medium pointer-coarse:min-h-11',
                  'transition-[background-color,border-color,color] duration-150',
                  s.learned
                    ? 'border-accent/35 bg-accent-soft text-accent-text hover:border-accent'
                    : 'border-line bg-surface text-ink-2 hover:border-accent hover:text-accent-text',
                )}
              >
                {s.pinned ? <Pin className="size-3" /> : <Plus className="size-3.5 opacity-60" />}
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
          ))}
          {ranked.length > visible && (
            <button type="button" onClick={() => setExpanded((x) => !x)} className="min-h-9 rounded-full px-3 text-[13px] font-semibold text-accent-text hover:bg-accent-soft pointer-coarse:min-h-11">
              {expanded ? t('chips.showLess') : t('chips.showMore', { count: ranked.length - visible })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function highlight(text: string, q: string) {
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
