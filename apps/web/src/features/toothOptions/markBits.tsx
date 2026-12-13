import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '@/ui/primitives';

/** Small pieces of the mark editor that the tooth pop-up's "Add your own" form shares (kept free of the console's editor code). */

/** One to two letters of a name, as a first guess for a badge. */
export function suggestBadge(name: string): string {
  const letters = (name.match(/[\p{L}\p{N}]/gu) ?? []).slice(0, 2).join('');
  return (letters || 'X').toUpperCase();
}

/** A row of buttons that is one stop of the tab key: arrows move the choice (a radio group). */
export function RadioRow<T extends string>({ label, value, options, onPick, className, dataAttr }: { label: string; value: T | undefined; options: { value: T; label: string; content: ReactNode }[]; onPick: (v: T) => void; className?: string; dataAttr: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
  const at = Math.max(0, options.findIndex((o) => o.value === value));
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = options.length;
    let to = -1;
    if (e.key === 'ArrowRight') to = (i + (rtl ? -1 : 1) + n) % n;
    else if (e.key === 'ArrowLeft') to = (i + (rtl ? 1 : -1) + n) % n;
    else if (e.key === 'ArrowDown') to = Math.min(i + 5, n - 1);
    else if (e.key === 'ArrowUp') to = Math.max(i - 5, 0);
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = n - 1;
    if (to < 0) return;
    e.preventDefault();
    onPick(options[to]!.value);
    refs.current[to]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className={className}>
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          aria-label={o.label}
          title={o.label}
          tabIndex={i === at ? 0 : -1}
          {...{ [dataAttr]: o.value }}
          onClick={() => onPick(o.value)}
          onKeyDown={(e) => onKey(e, i)}
          className={cx(
            'grid min-h-11 min-w-11 place-items-center rounded-xl border p-1 outline-none transition-[background-color,border-color] duration-150',
            'focus-visible:ring-[3px] focus-visible:ring-accent/50',
            o.value === value ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2',
          )}
        >
          {o.content}
        </button>
      ))}
    </div>
  );
}
