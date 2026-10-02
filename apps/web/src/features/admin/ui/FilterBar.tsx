import { useEffect, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, X } from 'lucide-react';
import { Button, cx, inputCls } from '@/ui/primitives';
import { useDebounced } from './hooks';

/** The row of controls above a table: a search box, dropdowns, quick filters and a "Clear filters" button. */
export function FilterBar({ children, activeCount = 0, onClear, actions, className }: { children: ReactNode; activeCount?: number; onClear?: () => void; actions?: ReactNode; className?: string }) {
  const { t } = useTranslation();
  return (
    <div className={cx('flex flex-wrap items-end gap-3', className)} role="search">
      {children}
      {activeCount > 0 && onClear && (
        <Button variant="ghost" size="md" icon={<X className="size-4" aria-hidden />} onClick={onClear} className="self-end">
          {t('console.filters.clear')} <span className="tnum text-ink-3">({activeCount})</span>
        </Button>
      )}
      {actions && <div className="ms-auto flex flex-wrap items-center gap-2 self-end">{actions}</div>}
    </div>
  );
}

/** Search box that reports its text after the typing pauses. `value` is the committed value (kept in sync from outside). */
export function SearchInput({ value, onChange, placeholder, label, className, delay = 350 }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; className?: string; delay?: number }) {
  const [text, setText] = useState(value);
  const debounced = useDebounced(text, delay);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (debounced !== value) onChange(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  return (
    <div className={cx('relative min-w-[14rem] flex-1 sm:max-w-sm', className)}>
      <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
      <input
        type="search"
        aria-label={label}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onChange(text);
        }}
        placeholder={placeholder}
        className={cx(inputCls, 'h-10 pointer-coarse:h-11 ps-9')}
      />
    </div>
  );
}

export interface Option {
  value: string;
  label: ReactNode;
}

/** A labelled dropdown. The first option (value "") means "no filter". */
export function SelectField({
  label,
  value,
  onChange,
  options,
  className,
  compact,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  className?: string;
  compact?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className={cx('flex min-w-[9rem] flex-col gap-1', className)}>
      <label htmlFor={id} className="text-[12px] font-semibold text-ink-3">
        {label}
      </label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={cx(inputCls, compact ? 'h-9 pointer-coarse:h-11' : 'h-10 pointer-coarse:h-11', 'appearance-auto py-0 pe-2')}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function DateField({ label, value, onChange, className }: { label: string; value: string; onChange: (v: string) => void; className?: string }) {
  const id = useId();
  return (
    <div className={cx('flex flex-col gap-1', className)}>
      <label htmlFor={id} className="text-[12px] font-semibold text-ink-3">
        {label}
      </label>
      <input id={id} type="date" value={value} onChange={(e) => onChange(e.target.value)} className={cx(inputCls, 'h-10 pointer-coarse:h-11 py-0')} />
    </div>
  );
}

/** A pill button that is either on or off (quick filters like "Expiring in 7 days"). */
export function ToggleChip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cx(
        'inline-flex h-10 pointer-coarse:h-11 items-center gap-1.5 rounded-[10px] border px-3.5 text-[13.5px] font-semibold transition-colors duration-150',
        pressed ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-surface-2',
      )}
    >
      {children}
    </button>
  );
}
