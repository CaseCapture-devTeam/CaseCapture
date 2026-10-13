/**
 * The anatomy of a form field, shared by every clinical form.
 *
 * A field is four fixed slots, always in the same order and each on its own grid row, so a row of side-by-side fields lines up:
 *   1. label    the name (at most two lines; a long qualifier such as "(% of lower incisor crown)" is a quieter second part)
 *   2. control  the value box with its unit inside, or the option group
 *   3. status   ONE line: the status chip and the norm (the norm shortens before it ever wraps)
 *   4. reading  ONE line reserved for the interpretation, so neighbours stay level when it appears
 * The layout follows the form's own width (container queries, see `styles/forms.css`), not the screen's.
 *
 * Pure presentation: no clinical rules, no storage.
 */
import type { CSSProperties, ReactNode } from 'react';
import { Check } from 'lucide-react';
import { cx } from '@/ui/primitives';

/* ------------------------------------------------------------------ breakpoints (mirrored in styles/forms.css) */

/** Form width, in pixels, from which the grid has 2 columns / 3 columns, and from which a measurement row is on one line. */
export const FORM_TWO_COLUMNS_AT = 420;
export const FORM_THREE_COLUMNS_AT = 760;
export const MEASURE_ROW_WIDE_AT = 560;

/** How many columns a form of this width has. The CSS does the real work; this is the same rule in code, for tests and for callers that need the number. */
export function formColumns(width: number): 1 | 2 | 3 {
  if (width >= FORM_THREE_COLUMNS_AT) return 3;
  if (width >= FORM_TWO_COLUMNS_AT) return 2;
  return 1;
}

/* ------------------------------------------------------------------ labels */

const LETTERS = /[A-Za-z؀-ۿ]/g;

/**
 * Splits "Overbite (% of lower incisor crown)" into the name and a quieter qualifier. Only a closing bracket with real words in it counts
 * ("(lower)", "(Overjet)"): "(mm)" or "(+)" stay where they are. The two parts joined by a space are always exactly the original text.
 */
export function splitLabel(text: string): { name: string; qualifier?: string } {
  const m = /^(.*\S)\s+(\([^()]*\))\s*$/.exec(text);
  if (!m) return { name: text };
  const words = (m[2].match(LETTERS) ?? []).length;
  if (words < 4 || m[1].length < 3) return { name: text };
  return { name: m[1], qualifier: m[2] };
}

/** The text of a label: the name (two lines at most), and the qualifier quieter on a line of its own. */
export function LabelText({ text }: { text: string }) {
  const { name, qualifier } = splitLabel(text);
  if (!qualifier) {
    return (
      <span title={text} className="line-clamp-2 min-w-0 break-words [text-wrap:balance]">
        {text}
      </span>
    );
  }
  return (
    <span title={text} className="min-w-0">
      <span className="line-clamp-1 break-words">{name}</span>{' '}
      <span data-qualifier className="line-clamp-1 break-words text-[12px] font-normal text-ink-3">
        {qualifier}
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ the four slots */

const rowStart = { 1: 'row-start-1', 2: 'row-start-2', 3: 'row-start-3', 4: 'row-start-4' } as const;

/**
 * One field. The root keeps `flex flex-col` for the browsers without subgrid (and for the tests that find a field's box by them);
 * `styles/forms.css` turns it into a four-row subgrid wherever that is available.
 */
export function Cell({ children, full, className, ...rest }: { children: ReactNode; full?: boolean; className?: string } & Record<string, unknown>) {
  return (
    <div data-field className={cx('cc-cell flex flex-col', full && 'cc-full', className)} {...rest}>
      {children}
    </div>
  );
}

/** Slot 1. Pass `htmlFor` for a text box (a real label), `id` for a group that is labelled by it. `badge` sits at the end of the line. */
export function CellLabel({ text, htmlFor, id, badge }: { text: string; htmlFor?: string; id?: string; badge?: ReactNode }) {
  const cls = cx(rowStart[1], 'cc-label mb-1.5 flex items-start justify-between gap-2 text-[13px] font-semibold leading-snug text-ink-2');
  return htmlFor ? (
    <label htmlFor={htmlFor} className={cls}>
      <LabelText text={text} />
      {badge}
    </label>
  ) : (
    <div className={cls}>
      <span id={id} className="min-w-0">
        <LabelText text={text} />
      </span>
      {badge}
    </div>
  );
}

/** Slot 2 for a single control (a value box, a date). */
export function CellControl({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx(rowStart[2], 'min-w-0', className)}>{children}</div>;
}

/** Slot 3: one line, never wrapping. Reserved (a line high) so a chip appearing moves nothing. */
export function CellStatus({ children, id, reserve = true, wrap }: { children?: ReactNode; id?: string; reserve?: boolean; /** let a message take two lines (an entry error needs all its words) */ wrap?: boolean }) {
  return (
    <div id={id} data-slot="status" className={cx(rowStart[3], 'mt-1.5 flex min-w-0 items-center gap-x-2', reserve && 'min-h-6', wrap ? 'flex-wrap gap-y-1' : 'overflow-hidden whitespace-nowrap')}>
      {children}
    </div>
  );
}

/** Slot 4: one line reserved for the interpretation. */
export function CellReading({ children, reserve = true }: { children?: ReactNode; reserve?: boolean }) {
  return (
    <div data-slot="reading" className={cx(rowStart[4], 'mt-0.5 min-w-0', reserve && 'min-h-5')}>
      {children}
    </div>
  );
}

/** The norm, shortened with an ellipsis before it would wrap. */
export function NormText({ children }: { children: ReactNode }) {
  return (
    <span data-norm className="min-w-0 truncate text-[12.5px] text-ink-3">
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ value box */

/** A number box: digits end-aligned, the unit a quiet suffix inside the box, 44 px high. Put the `<Input>` inside. */
export function ValueBox({ children, unit, className }: { children: ReactNode; unit?: string; className?: string }) {
  return (
    <div dir="ltr" className={cx('relative', className)}>
      {children}
      {unit && (
        <span data-unit className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-[13px] font-semibold text-ink-3">
          {unit}
        </span>
      )}
    </div>
  );
}

/** Room for the unit at the end of the box, so digits never run under it. */
export function unitPadding(unit?: string): CSSProperties | undefined {
  if (!unit) return undefined;
  return { paddingInlineEnd: `${Math.max(2.1, unit.length * 0.62 + 1.6).toFixed(2)}rem` };
}

/* ------------------------------------------------------------------ option group */

export interface OptionItem {
  value: string;
  label: string;
  on: boolean;
  /** Drawn softly selected: filled in by itself, not yet the dentist's own choice. */
  soft?: boolean;
  /** An answer worth a red cell. */
  flag?: boolean;
}

/** The longest label decides how wide an option must be at least, within a range (at most 132 px) that keeps two options on a phone's row, even inside a pair panel. */
export function optionMinWidth(labels: readonly string[]): number {
  const longest = labels.reduce((n, l) => Math.max(n, [...l].length), 0);
  return Math.min(132, Math.max(96, Math.round(longest * 7.4 + 28)));
}

/** A group of 2 or 3 short single-choice options reads best as one segmented control; everything else is an even grid. */
export function optionLayout(labels: readonly string[], multi: boolean): 'segmented' | 'grid' {
  if (multi || labels.length < 2 || labels.length > 3) return 'grid';
  // each segment is a third (or half) of a phone's row and carries a tick when chosen: only short words fit without breaking
  const longest = Math.max(...labels.map((l) => [...l].length));
  return longest <= (labels.length === 2 ? 14 : 9) ? 'segmented' : 'grid';
}

/**
 * The choices of a field. One element (the group itself) so a field's chip can sit next to it. Equal widths within a group; the
 * chosen one is shown with a tick and a stronger edge as well as a colour, never by colour alone.
 */
export function OptionGroup({ items, multi, labelledBy, onToggle, layout = 'auto', className }: { items: readonly OptionItem[]; multi?: boolean; labelledBy: string; onToggle: (value: string) => void; layout?: 'auto' | 'grid' | 'segmented'; className?: string }) {
  const labels = items.map((i) => i.label);
  const mode = layout === 'auto' ? optionLayout(labels, !!multi) : layout;
  const style = (mode === 'segmented' ? { '--seg-n': items.length } : { '--opt-min': `${optionMinWidth(labels)}px` }) as unknown as CSSProperties;
  return (
    <div
      role={multi ? 'group' : 'radiogroup'}
      aria-labelledby={labelledBy}
      data-layout={mode}
      style={style}
      className={cx(rowStart[2], mode === 'segmented' ? 'cc-seg max-w-xs rounded-xl bg-surface-2 p-1' : 'cc-opts', className)}
    >
      {items.map((o) => (
        <button
          key={o.value}
          type="button"
          role={multi ? undefined : 'radio'}
          aria-checked={multi ? undefined : o.on || !!o.soft}
          aria-pressed={multi ? o.on : undefined}
          data-derived={o.soft ? 'true' : undefined}
          onClick={() => onToggle(o.value)}
          className={cx(
            'inline-flex min-h-9 min-w-0 items-center justify-center gap-1.5 border px-2.5 py-1.5 text-center text-[13px] leading-snug outline-none transition-colors motion-reduce:transition-none pointer-coarse:min-h-11',
            'focus-visible:ring-[3px] focus-visible:ring-accent/50',
            mode === 'segmented' ? 'rounded-[9px]' : 'rounded-[10px]',
            o.soft
              ? // soft = filled in by itself, not yet his own choice: a dashed edge and a lighter fill; any tap makes it solid
                'border-dashed border-accent bg-accent-soft/50 font-semibold text-accent-text'
              : o.on
                ? o.flag
                  ? 'border-danger bg-danger-soft font-bold text-danger'
                  : 'border-accent bg-accent-soft font-bold text-accent-text'
                : mode === 'segmented'
                  ? 'border-transparent font-semibold text-ink-2 hover:bg-surface'
                  : 'border-line bg-surface font-semibold text-ink hover:bg-surface-2',
          )}
        >
          {(o.on || o.soft) && <Check className={cx('size-3.5 shrink-0', o.soft && 'opacity-60')} strokeWidth={3} aria-hidden />}
          <span className="min-w-0 break-words">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ section header */

/** Title on the start side, small quiet chips on the end side. Keep the title and the chips in this one element (tests and readers use it). */
export function SectionHead({ id, title, children }: { id: string; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-line pb-2.5">
      <h4 id={id} className="min-w-0 text-[15px] font-bold text-ink">
        {title}
      </h4>
      {children && <p className="flex flex-wrap items-center gap-1.5">{children}</p>}
    </div>
  );
}

/** A small count chip: quiet (neutral) for "3 of 5 filled", amber for "2 outside the norm". */
export function CountChip({ tone = 'quiet', children, ...rest }: { tone?: 'quiet' | 'warn'; children: ReactNode } & Record<string, unknown>) {
  return (
    <span {...rest} className={cx('tnum inline-block rounded-full px-2.5 py-0.5 text-[12px] leading-5', tone === 'warn' ? 'bg-warn-soft font-bold text-warn' : 'bg-surface-2 font-semibold text-ink-3')}>
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ units and grids */

/** The grid of a form (or of a repeat group), driven by the width of the form. */
export function FormGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('cc-grid', className)}>{children}</div>;
}

/**
 * Fields that read as one thing (right / left, a value and its side): one soft panel. Look A puts them side by side when the form is wide
 * enough (they share rows); Look B (`stacked`) keeps them as rows of one panel.
 */
export function Unit({ children, count, stacked }: { children: ReactNode; count: number; stacked?: boolean }) {
  return (
    <div
      data-unit-panel
      style={{ '--cc-n': count } as CSSProperties}
      className={cx('rounded-2xl border border-line bg-surface-2/50 px-3.5', stacked ? 'cc-block my-3 flex flex-col divide-y divide-line !py-0' : 'cc-unit pt-3.5')}
    >
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ Look B: a measurement row */

/**
 * One measurement as a row of a lab sheet: name (with the norm quietly under it), the value box, the status chip, the reading.
 * On a narrow form the row is two lines: name and chip, then the box with the norm and the reading beside it.
 */
export function MeasureRow({ name, norm, value, status, reading, reserveStatus = true, reserveReading = true, ...rest }: { name: ReactNode; norm: ReactNode; value: ReactNode; status: ReactNode; reading: ReactNode; /** keep a line free for a chip / a sentence that may appear (a field with no norm and no bands never has one) */ reserveStatus?: boolean; reserveReading?: boolean } & Record<string, unknown>) {
  return (
    <div data-field data-row className="cc-row flex flex-col" {...rest}>
      <div className="cc-r-name text-[13px] font-semibold leading-snug text-ink-2">{name}</div>
      <div data-slot="norm" className="cc-r-norm flex min-h-[1.125rem] min-w-0 items-center gap-x-2 overflow-hidden whitespace-nowrap">
        {norm}
      </div>
      <div className="cc-r-value min-w-0">{value}</div>
      <div data-slot="status" className={cx('cc-r-status', reserveStatus && 'min-h-6')}>
        {status}
      </div>
      <div data-slot="reading" className={cx('cc-r-read min-w-0', reserveReading && 'min-h-5')}>
        {reading}
      </div>
    </div>
  );
}
