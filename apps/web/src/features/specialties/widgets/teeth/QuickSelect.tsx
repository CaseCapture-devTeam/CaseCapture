/**
 * The quick-select buttons in the header of a tooth chart: Full mouth, Upper, Lower and Clear. They REPLACE the selection, follow the
 * dentition that is drawn (permanent, primary or mixed rows), and the one that matches the selection exactly shows as pressed; tapping the
 * pressed one clears. Shared by the findings chart, the planning chart and the step-teeth dialog.
 */
import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';
import { QUICK_SCOPES, scopeOf, scopeTeeth, type QuickScope } from './toothGroups';
import { isUpper, positionOf } from './numbering';

export { scopeOf,   };

/** Canine to canine of one arch, in the rows that are drawn (13-23 or 33-43; on baby teeth 53-63 or 73-83). */
export function frontTeeth(rows: readonly (readonly string[])[], upper: boolean): string[] {
  return rows.flat().filter((f) => isUpper(f) === upper && positionOf(f) <= 3);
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
  fronts = false,
  className,
}: {
  /** Also "Upper front 6" and "Lower front 6" (canine to canine of the teeth drawn). */
  fronts?: boolean;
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
      {QUICK_SCOPES.map((s) => (
        <button key={s} type="button" aria-pressed={now === s} onClick={() => (now === s ? onClear() : onSelect(scopeTeeth(rows, s)))} className={pill(now === s)} data-quick={s}>
          {t(`widgets.teeth.quick.${s}`)}
        </button>
      ))}
      {fronts &&
        (['upperFront', 'lowerFront'] as const).map((k) => {
          const teeth = frontTeeth(rows, k === 'upperFront');
          const on = teeth.length > 0 && teeth.length === selected.size && teeth.every((f) => selected.has(f));
          return (
            <button key={k} type="button" aria-pressed={on} onClick={() => (on ? onClear() : onSelect(teeth))} className={pill(on)} data-quick={k}>
              {t(`widgets.teeth.quick.${k}`)}
            </button>
          );
        })}
      {withClear && (
        <button type="button" disabled={!selected.size} onClick={onClear} className={pill(false)} data-quick="clear">
          {t('widgets.teeth.quick.clear')}
        </button>
      )}
    </div>
  );
}
