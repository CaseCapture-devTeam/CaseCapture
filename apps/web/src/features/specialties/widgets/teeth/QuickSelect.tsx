/**
 * The quick-select buttons of a tooth chart: Full mouth, Upper and Lower. They REPLACE the selection, follow the dentition that is drawn
 * (permanent, primary or mixed rows), and the one that matches the selection exactly shows as pressed; tapping the pressed one clears.
 * Shared by the findings chart, the planning chart and the step-teeth dialog.
 *
 * Two looks. Today's: text pills in a grey box, with Clear. The new design's (`icons`): three small arch icons in the corner of the chart,
 * in the look of the Permanent | Primary chip, so they take no row of their own; the names show beside the icons where the chart is wide
 * enough (the row that holds them is the `@container`); on a narrow phone they share the line with that chip and stretch to the room left. No Clear there: the pressed one clears, and a tap on a tooth starts again.
 */
import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';
import { QUICK_SCOPES, scopeOf, scopeTeeth, type QuickScope } from './toothGroups';

export { scopeOf };

const pill = (on: boolean) =>
  cx(
    'rounded-[9px] px-2.5 py-1 text-[12.5px] font-semibold outline-none transition-[background-color,color,box-shadow] duration-150 pointer-coarse:min-h-11 pointer-coarse:min-w-11',
    'focus-visible:ring-[3px] focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-45',
    on ? 'bg-surface text-ink shadow-sm' : 'text-ink-3 hover:text-ink',
  );

/** The mouth seen from above, as the chart draws it: the upper arch opens down, the lower arch opens up. The part the button stands for is strong, the rest faint. */
function ArchIcon({ scope }: { scope: QuickScope }) {
  const faint = 0.26;
  return (
    <svg viewBox="0 0 16 16" className="size-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden data-arch-icon={scope}>
      <path d="M3 6.3a5 5 0 0 1 10 0" opacity={scope === 'lower' ? faint : 1} />
      <path d="M3 9.7a5 5 0 0 0 10 0" opacity={scope === 'upper' ? faint : 1} />
    </svg>
  );
}

export function QuickSelect({
  rows,
  selected,
  onSelect,
  onClear,
  withClear = true,
  icons = false,
  className,
}: {
  rows: readonly (readonly string[])[];
  selected: ReadonlySet<string>;
  onSelect: (teeth: string[]) => void;
  onClear: () => void;
  /** The host has its own Clear button (the step-teeth dialog's footer). */
  withClear?: boolean;
  /** The new design's look: three small arch icons (names beside them where there is room), no Clear. */
  icons?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const now = scopeOf(rows, selected);
  if (icons) {
    return (
      <div
        role="group"
        aria-label={t('widgets.teeth.quick.group')}
        className={cx('ms-auto flex min-w-[92px] max-w-[132px] flex-1 rounded-full border border-line bg-surface p-0.5 @[470px]:max-w-none @[470px]:flex-none', className)}
        data-quick-select
        data-quick-icons
      >
        {QUICK_SCOPES.map((s) => {
          const label = t(`widgets.teeth.quick.${s}`);
          return (
            <button
              key={s}
              type="button"
              aria-pressed={now === s}
              aria-label={label}
              title={label}
              onClick={() => (now === s ? onClear() : onSelect(scopeTeeth(rows, s)))}
              data-quick={s}
              className={cx(
                'relative inline-flex h-6 min-w-7 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-full px-1.5 text-[12px] @[470px]:px-2.5 font-semibold leading-5 outline-none transition-colors after:absolute after:inset-x-0 after:-inset-y-3 focus-visible:ring-[3px] focus-visible:ring-accent/50',
                now === s ? 'bg-accent text-on-accent' : 'text-ink-2 hover:text-ink',
              )}
            >
              <ArchIcon scope={s} />
              <span className="hidden @[470px]:inline">{label}</span>
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <div role="group" aria-label={t('widgets.teeth.quick.group')} className={cx('inline-flex flex-wrap gap-1 rounded-xl bg-surface-2 p-1', className)} data-quick-select>
      {QUICK_SCOPES.map((s) => (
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
