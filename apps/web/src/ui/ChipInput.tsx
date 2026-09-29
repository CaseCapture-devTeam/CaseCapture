import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, X, Pin, EyeOff, Sparkles } from 'lucide-react';
import { useLearning, useSuggestions } from '@/features/learning/engine';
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
  /** Clicking a chip toggles its highlight (yellow in the files). */
  highlightable?: boolean;
  /** Other values in the case, to boost co-occurring suggestions. */
  context?: readonly string[];
  placeholder?: string;
  /** How many suggestion chips to show before "show more". */
  visible?: number;
  /** Render chips with a flag style (findings). */
  renderChipExtra?: (v: ChipValue, i: number) => ReactNode;
  chipTone?: (v: ChipValue) => 'default' | 'flag';
}

export function ChipInput({ field, presets, values, onChange, highlightable, context, placeholder, visible = 10, renderChipExtra, chipTone }: Props) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const recordUse = useLearning((s) => s.use);
  const setFlag = useLearning((s) => s.setFlag);

  const exclude = useMemo(() => values.map((v) => v.text), [values]);
  const ranked = useSuggestions(field, presets, { exclude, context });
  const q = text.trim().toLowerCase();
  const matches = useMemo(
    () => (q ? ranked.filter((s) => s.value.toLowerCase().includes(q)).slice(0, 8) : []),
    [ranked, q],
  );

  const add = (raw: string) => {
    const v = raw.trim();
    if (!v) return;
    if (!values.some((x) => x.text.toLowerCase() === v.toLowerCase())) onChange([...values, { text: v, hl: false }]);
    recordUse(field, v, presets);
    setText('');
    setActive(0);
  };
  const remove = (i: number) => onChange(values.filter((_, j) => j !== i));
  const toggle = (i: number) => onChange(values.map((v, j) => (j === i ? { ...v, hl: !v.hl } : v)));

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      add(open && matches[active] && q ? matches[active].value : text);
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
    <div className="flex flex-col gap-2.5">
      {values.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={t('chips.suggestions')}>
          {values.map((v, i) => {
            const flag = chipTone?.(v) === 'flag';
            return (
              <li key={v.text + i}>
                <span
                  className={cx(
                    'group inline-flex min-h-8 items-center gap-1 rounded-full border ps-3 pe-1 text-[13.5px] font-semibold',
                    'transition-[background-color,border-color,color] duration-150',
                    v.hl
                      ? 'border-transparent bg-hl text-hl-text'
                      : flag
                        ? 'border-danger/30 bg-danger-soft text-danger'
                        : 'border-transparent bg-accent text-on-accent',
                    highlightable && 'cursor-pointer',
                  )}
                  title={highlightable ? t('chips.highlight') : undefined}
                  onClick={highlightable ? () => toggle(i) : undefined}
                >
                  {renderChipExtra?.(v, i)}
                  <span className="py-1">{v.text}</span>
                  <button
                    type="button"
                    aria-label={`${t('common.remove')} ${v.text}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      remove(i);
                    }}
                    className="grid size-6 place-items-center rounded-full opacity-70 hover:bg-black/10 hover:opacity-100"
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
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onKeyDown={onKey}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          placeholder={placeholder ?? t('chips.typeEnter')}
          className={cx(inputCls, 'h-11')}
          role="combobox"
          aria-expanded={open && matches.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
        />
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
                className={cx('flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-[14px]', i === active ? 'bg-surface-2 text-ink' : 'text-ink-2')}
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
                  'inline-flex min-h-8 items-center gap-1 rounded-full border px-3 text-[13px] font-medium',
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
            <button type="button" onClick={() => setExpanded((x) => !x)} className="min-h-8 rounded-full px-3 text-[13px] font-semibold text-accent-text hover:bg-accent-soft">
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
