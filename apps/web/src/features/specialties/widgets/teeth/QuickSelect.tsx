/**
 * The quick-select buttons in the header of a tooth chart: Whole mouth, Upper, Lower and Clear. They REPLACE the selection, follow the
 * dentition that is drawn (permanent, primary or mixed rows), and the one that matches the selection exactly shows as pressed; tapping the
 * pressed one clears. Shared by the findings chart, the planning chart and the step-teeth dialog.
 */
import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';
import { isUpper } from './numbering';

export type QuickScope = 'whole' | 'upper' | 'lower';
const SCOPES: readonly QuickScope[] = ['whole', 'upper', 'lower'];

/** The teeth a quick-select button stands for, in the rows that are drawn. */
export function scopeTeeth(rows: readonly (readonly string[])[], scope: QuickScope): string[] {
  return rows.filter((r) => scope === 'whole' || (scope === 'upper') === isUpper(r[0])).flat();
}

/** Which quick-select button matches the selection exactly (or none). */
export function scopeOf(rows: readonly (readonly string[])[], selected: ReadonlySet<string>): QuickScope | null {
  if (!selected.size) return null;
  return SCOPES.find((s) => {
    const teeth = scopeTeeth(rows, s);
    return teeth.length === selected.size && teeth.every((f) => selected.has(f));
  }) ?? null;
}

const pill = (on: boolean) =>
  cx(
    'rounded-[9px] px-2.5 py-1 text-[12.5px] font-semibold outline-none transition-[background-color,color,box-shadow] duration-150 pointer-coarse:min-h-11 pointer-coarse:min-w-11',
    'focus-visible:ring-[3px] focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-45',
    on ? 'bg-surface text-ink shadow-sm' : 'text-ink-3 hover:text-ink',
  );

export function QuickSelect({
  rows,
  selected,
  onSelect,
  onClear,
  withClear = true,
  className,
}: {
  rows: readonly (readonly string[])[];
  selected: ReadonlySet<string>;
  onSelect: (teeth: string[]) => void;
  onClear: () => void;
  /** The host has its own Clear button (the step-teeth dialog's footer). */
  withClear?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const now = scopeOf(rows, selected);
  return (
    <div role="group" aria-label={t('widgets.teeth.quick.group')} className={cx('inline-flex flex-wrap gap-1 rounded-xl bg-surface-2 p-1', className)} data-quick-select>
      {SCOPES.map((s) => (
        <button key={s} type="button" aria-pressed={now === s} onClick={() => (now === s ? onClear() : onSelect(scopeTeeth(rows, s)))} className={pill(now === s)} data-quick={s}>
          {t(`widgets.teeth.quick.${s}`)}
        </button>
      ))}
      {withClear && (
        <button type="button" disabled={!selected.size} onClick={onClear} className={pill(false)} data-quick="clear">
          {t('widgets.teeth.quick.clear')}
        </button>
      )}
    </div>
  );
}
