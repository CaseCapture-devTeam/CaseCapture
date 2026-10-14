/**
 * The anatomy of a form field, shared by every clinical form (the "measurement rows" look).
 *
 * - A number is one calm row, like a lab sheet: name (the norm quietly under it), value box with its unit inside, the reading (one
 *   sentence, its space reserved before anything is typed), and the status chip in ONE column at the end edge, so the eye can run down it.
 *   On a narrow form the row is two lines: name and chip, then the box with the norm and the reading beside it.
 * - A row that is outside its norm has a tinted start edge; colour is never the only signal (the chip words stay).
 * - Choices sit on an even grid, a segmented control, or (right / left pairs with the same answers) one matrix of radio columns.
 * - Everything follows the form's own width (container queries, see `styles/forms.css`), not the screen's.
 *
 * Pure presentation: no clinical rules, no storage.
 */
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { ArrowDown, ArrowUp, Check, Flag } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { isCoarsePointer } from '@/lib/hooks';
import { STATUS_WORDS, pick, rowTone, type FieldResult, type Lang } from '@/features/specialties/widgets/schema';

/* ------------------------------------------------------------------ breakpoints (mirrored in styles/forms.css) */

/** Form width, in pixels, from which a measurement row is on one line. The CSS holds the same number, and a test keeps them in step. */
export const MEASURE_ROW_WIDE_AT = 560;
/** From this form width a checklist (score field) is in two columns. */
export const CHECKLIST_TWO_COLUMNS_AT = 560;
/** An option label longer than this keeps a pair of choices out of the matrix (it would wrap into many lines). */
export const MATRIX_MAX_LABEL = 28;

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

/** The text of a label: the name, and the qualifier quieter on a line of its own. Words are never cut: a long name wraps to a second line. */
export function LabelText({ text }: { text: string }) {
  const { name, qualifier } = splitLabel(text);
  if (!qualifier) return <span className="min-w-0 break-words [text-wrap:balance]">{text}</span>;
  return (
    <span className="min-w-0">
      <span className="break-words [text-wrap:balance]">{name}</span>{' '}
      <span data-qualifier className="block break-words text-[12px] font-normal leading-snug text-ink-3">
        {qualifier}
      </span>
    </span>
  );
}

/** The label of a field. Pass `htmlFor` for a text box (a real label), `id` for a group that is labelled by it. `badge` sits at the end. */
export function FieldLabel({ text, htmlFor, id, badge, reserve }: { text: string; htmlFor?: string; id?: string; badge?: ReactNode; /** keep the height of a chip free at the end of the line, so a chip appearing moves nothing */ reserve?: boolean }) {
  const cls = cx('flex items-start justify-between gap-2 text-[13px] font-semibold leading-snug text-ink-2', reserve && 'min-h-6');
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

/** One field that is not a number row (a choice, a text, a date, a tooth picker): a plain column. The root keeps `flex flex-col`. */
export function Cell({ children, className, ...rest }: { children: ReactNode; className?: string } & Record<string, unknown>) {
  return (
    <div data-field className={cx('cc-cell flex flex-col gap-1.5', className)} {...rest}>
      {children}
    </div>
  );
}

/** A line kept free for a chip that may appear, so nothing moves when it does. */
export function StatusLine({ children, reserve = true }: { children?: ReactNode; reserve?: boolean }) {
  return (
    <div data-slot="status" className={cx('flex min-w-0 items-center gap-x-2', reserve && 'min-h-6')}>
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

/** A number box: digits end-aligned, the unit a quiet suffix inside the box, 44 px high. Put the `<Input>` inside; `lead` sits at the start (the ± button). */
export function ValueBox({ children, unit, lead, className }: { children: ReactNode; unit?: string; lead?: ReactNode; className?: string }) {
  return (
    <div dir="ltr" className={cx('cc-valuebox relative', className)}>
      {lead}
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
export function unitPadding(unit?: string, lead?: boolean): CSSProperties | undefined {
  if (!unit && !lead) return undefined;
  return { paddingInlineEnd: unit ? `${Math.max(2.1, unit.length * 0.62 + 1.6).toFixed(2)}rem` : undefined, paddingInlineStart: lead ? '2.5rem' : undefined };
}

/* ------------------------------------------------------------------ measurement row */

export type RowTone = 'warn' | 'danger' | undefined;

/**
 * One measurement as a row of a lab sheet. `tone` tints the start edge (amber low / high, red flag); `state` is what the row holds
 * (`empty` rows are visibly still to do). `ghost` is the longest reading this field can show: it reserves the space for it before anything is
 * typed, so a longer sentence never pushes the next row while the dentist types. `side` is a small choice that belongs to the value
 * ("shifted to Right / Left").
 */
export function MeasureRow({
  name,
  norm,
  value,
  status,
  reading,
  side,
  tone,
  state,
  abnormal,
  ghost,
  reserveStatus = true,
  reserveNorm = true,
  reserveReading = true,
  ...rest
}: {
  name: ReactNode;
  norm: ReactNode;
  value: ReactNode;
  status: ReactNode;
  reading: ReactNode;
  side?: ReactNode;
  tone?: RowTone;
  state: 'empty' | 'normal' | 'low' | 'high' | 'flag';
  abnormal?: boolean;
  ghost?: string;
  /** keep a line free for a chip that may appear (a field with no norm and no bands never has one) */
  reserveStatus?: boolean;
  reserveNorm?: boolean;
  /** keep a line free for a sentence (false for a calculated row: it is never typed, so nothing moves under a finger) */
  reserveReading?: boolean;
} & Record<string, unknown>) {
  return (
    <div data-field data-row data-state={state} data-tone={tone} data-abnormal={abnormal ? 'true' : undefined} data-side={side ? 'true' : undefined} className="cc-row flex flex-col" {...rest}>
      <div className="cc-r-name text-[13px] font-semibold leading-snug text-ink-2">{name}</div>
      <div data-slot="norm" className={cx('cc-r-norm flex min-w-0 items-center gap-x-2 overflow-hidden whitespace-nowrap', reserveNorm && 'min-h-[1.125rem]')}>
        {norm}
      </div>
      <div className="cc-r-value min-w-0">{value}</div>
      {side && <div className="cc-r-side min-w-0">{side}</div>}
      <div data-slot="status" className={cx('cc-r-status', reserveStatus && 'min-h-6')}>
        {status}
      </div>
      <div data-slot="reading" data-ghost={ghost || undefined} className={cx('cc-r-read min-w-0', ghost ? 'cc-ghost' : reserveReading && 'min-h-5')}>
        <div className="cc-ghost-main">{reading}</div>
      </div>
    </div>
  );
}

/** Two or more numbers that are one thing (upper / lower crowding, systolic / diastolic): one name, one box each with a small caption, each with its own chip and reading. */
export function PairRow({ title, titleId, count = 2, tone, children, ...rest }: { title: ReactNode; titleId?: string; count?: number; tone?: RowTone; children: ReactNode } & Record<string, unknown>) {
  return (
    <div data-field data-pair-row data-tone={tone} className="cc-pairrow flex flex-col gap-2" role="group" aria-labelledby={titleId} {...rest}>
      <div id={titleId} className="text-[13px] font-semibold leading-snug text-ink-2">
        {title}
      </div>
      <div className="grid items-start gap-x-3" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
        {children}
      </div>
    </div>
  );
}

/** One number of a pair: caption, box, chip, norm, reading. */
export function PairPart({ caption, label, htmlFor, box, status, norm, reading, ghost, abnormal, state, reserveStatus = true, reserveNorm = true }: { reserveNorm?: boolean; state?: string; caption: string; label: string; htmlFor: string; box: ReactNode; status: ReactNode; norm: ReactNode; reading: ReactNode; ghost?: string; abnormal?: boolean; reserveStatus?: boolean }) {
  return (
    <div data-part data-state={state} data-abnormal={abnormal ? 'true' : undefined} className="cc-part flex min-w-0 flex-col gap-1">
      <label htmlFor={htmlFor} className="text-[12px] font-semibold uppercase leading-snug tracking-wide text-ink-3 rtl:normal-case rtl:tracking-normal">
        <span className="sr-only">{label}</span>
        <span aria-hidden>{caption}</span>
      </label>
      {box}
      <div data-slot="status" className={cx('flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5', reserveStatus && 'min-h-6')}>
        {status}
      </div>
      <div data-slot="norm" className={cx('flex min-w-0 items-center overflow-hidden whitespace-nowrap', reserveNorm && 'min-h-[1.125rem]')}>
        {norm}
      </div>
      <div data-slot="reading" data-ghost={ghost || undefined} className={cx('min-w-0', ghost ? 'cc-ghost' : 'min-h-5')}>
        <div className="cc-ghost-main">{reading}</div>
      </div>
    </div>
  );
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
  /** The expected answer: it reads quieter when chosen (nothing to look at), an abnormal choice reads stronger. */
  normal?: boolean;
}

/** The longest label decides how wide an option must be at least, within a range (at most 132 px) that keeps two options on a phone's row, even inside half a form. The tick of the chosen one is counted, so a two-word answer ("High angle") never wraps into two lines when two columns would fit it. */
export function optionMinWidth(labels: readonly string[]): number {
  const longest = labels.reduce((n, l) => Math.max(n, [...l].length), 0);
  return Math.min(132, Math.max(88, Math.round(longest * 7.4 + 44)));
}

/** A group of 2 or 3 short single-choice options reads best as one segmented control; everything else is an even grid. */
export function optionLayout(labels: readonly string[], multi: boolean): 'segmented' | 'grid' {
  if (multi || labels.length < 2 || labels.length > 3) return 'grid';
  // each segment is a third (or half) of a phone's row and carries a tick when chosen: only short words fit without breaking
  const longest = Math.max(...labels.map((l) => [...l].length));
  return longest <= (labels.length === 2 ? 14 : 9) ? 'segmented' : 'grid';
}

/**
 * The choices of a field. One element (the group itself) so a field's chip can sit next to it. Equal widths within a group; the chosen
 * one is shown with a tick and a stronger edge as well as a colour, never by colour alone. The expected answer reads quieter when chosen.
 */
export function OptionGroup({ items, multi, labelledBy, onToggle, layout = 'auto', className }: { items: readonly OptionItem[]; multi?: boolean; labelledBy: string; onToggle: (value: string) => void; layout?: 'auto' | 'grid' | 'segmented'; className?: string }) {
  const labels = items.map((i) => i.label);
  const mode = layout === 'auto' ? optionLayout(labels, !!multi) : layout;
  const style = (mode === 'segmented' ? { '--seg-n': items.length } : { '--opt-min': `${optionMinWidth(labels)}px` }) as unknown as CSSProperties;
  // a single choice is a radio group: one Tab stop (the chosen answer, else the first), the arrows move AND choose
  const stop = Math.max(0, items.findIndex((i) => i.on || i.soft));
  const arrows = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (multi) return;
    const rtl = document.documentElement.dir === 'rtl';
    const next = e.key === 'ArrowDown' || e.key === (rtl ? 'ArrowLeft' : 'ArrowRight');
    const prev = e.key === 'ArrowUp' || e.key === (rtl ? 'ArrowRight' : 'ArrowLeft');
    if (!next && !prev) return;
    const radios = [...(e.currentTarget.closest('[role="radiogroup"]')?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])];
    const to = radios[(radios.indexOf(e.currentTarget) + (next ? 1 : -1) + radios.length) % radios.length];
    if (!to) return;
    e.preventDefault();
    to.focus();
    to.click();
  };
  return (
    <div role={multi ? 'group' : 'radiogroup'} aria-labelledby={labelledBy} data-layout={mode} style={style} className={cx(mode === 'segmented' ? 'cc-seg max-w-xs rounded-xl bg-surface-2 p-1' : 'cc-opts', className)}>
      {items.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role={multi ? undefined : 'radio'}
          tabIndex={multi || i === stop ? 0 : -1}
          onKeyDown={arrows}
          aria-checked={multi ? undefined : o.on || !!o.soft}
          aria-pressed={multi ? o.on : undefined}
          data-derived={o.soft ? 'true' : undefined}
          data-normal={o.normal ? 'true' : undefined}
          onClick={() => onToggle(o.value)}
          className={cx(
            'inline-flex min-h-9 min-w-0 items-center justify-center gap-1.5 border px-2.5 py-1.5 text-center text-[13px] leading-snug outline-none transition-colors motion-reduce:transition-none pointer-coarse:min-h-11',
            'focus-visible:ring-[3px] focus-visible:ring-accent/50',
            mode === 'segmented' ? 'whitespace-nowrap rounded-[9px] px-1.5' : 'rounded-[10px]',
            o.soft
              ? // soft = filled in by itself, not yet his own choice: a dashed edge and a lighter fill; any tap makes it solid
                'border-dashed border-accent bg-accent-soft/50 font-semibold text-accent-text'
              : o.on
                ? o.flag
                  ? 'border-danger bg-danger-soft font-bold text-danger'
                  : o.normal
                    ? 'border-line-strong bg-surface-2 font-semibold text-ink'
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

/* ------------------------------------------------------------------ the right / left matrix */

export interface MatrixColumn {
  key: string;
  /** The short head of the column ("Right", "Upper"). */
  caption: string;
  /** The full name of the field, which names the column's radio group for a screen reader. */
  groupLabel: string;
  groupId: string;
  current: string | undefined;
  /** What this side says (its status chip), under its column. */
  status: ReactNode;
  abnormal?: boolean;
  onSet: (value: string | undefined) => void;
}

/**
 * Two (or more) single-choice fields with the SAME answers as one grid: the answers down the side, one column of round targets per side
 * (each target is 44 px). Every column is its own radio group; the up and down arrows move within it. `mirror` keeps the patient's right
 * on the viewer's left in a right-to-left page too (the tooth chart does the same: clinical sides are never mirrored).
 */
export function OptionMatrix({ title, titleId, rows, columns, mirror, tone }: { tone?: RowTone; title: string; titleId: string; rows: readonly { value: string; label: string; flag?: boolean; normal?: boolean }[]; columns: readonly MatrixColumn[]; mirror?: boolean }) {
  const n = columns.length;
  const colOf = (i: number) => (mirror ? n + 1 - i : i + 2);
  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    const group = e.currentTarget.closest('[role="radiogroup"]');
    if (!group) return;
    const radios = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    const at = radios.indexOf(e.currentTarget);
    let to = -1;
    if (e.key === 'ArrowDown') to = (at + 1) % radios.length;
    else if (e.key === 'ArrowUp') to = (at - 1 + radios.length) % radios.length;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = radios.length - 1;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      // sideways moves the focus to the same answer of the next column (nothing is chosen by it)
      const mine = [...(e.currentTarget.closest('[data-matrix-grid]')?.querySelectorAll<HTMLElement>('[role="radiogroup"]') ?? [])];
      const g = mine.indexOf(group as HTMLElement);
      const dir = (e.key === 'ArrowRight' ? 1 : -1) * (mirror ? -1 : 1) * (document.documentElement.dir === 'rtl' ? -1 : 1);
      const next = mine[g + dir];
      const target = next?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[at];
      if (target) {
        e.preventDefault();
        target.focus();
      }
      return;
    }
    if (to < 0) return;
    e.preventDefault();
    const target = radios[to]!;
    target.focus();
    target.click();
  };
  return (
    <div data-field data-matrix data-tone={tone} role="group" aria-labelledby={titleId} className="cc-cell flex flex-col gap-1.5">
      <div id={titleId} className="text-[13px] font-semibold leading-snug text-ink-2">
        {title}
      </div>
      <div data-matrix-grid className="grid max-w-[32rem] items-stretch" style={{ gridTemplateColumns: `minmax(0, 1fr) repeat(${n}, 4.75rem)` }}>
        {columns.map((c, i) => (
          <span key={`h-${c.key}`} aria-hidden style={{ gridRow: 1, gridColumn: colOf(i) }} className="pb-1 text-center text-[12px] font-bold uppercase tracking-wide text-ink-3 rtl:normal-case rtl:tracking-normal">
            {c.caption}
          </span>
        ))}
        {rows.map((r, ri) => (
          <span key={`r-${r.value}`} aria-hidden style={{ gridRow: ri + 2, gridColumn: 1 }} className="flex min-h-11 items-center border-t border-line py-1 pe-2 text-[13px] font-semibold leading-snug text-ink">
            {r.label}
          </span>
        ))}
        {columns.map((c, ci) => (
          <div key={c.key} role="radiogroup" aria-labelledby={c.groupId} className="contents">
            <span id={c.groupId} className="sr-only">
              {c.groupLabel}
            </span>
            {rows.map((r, ri) => {
              const on = c.current === r.value;
              // one stop per column for the Tab key: the chosen answer, else the first
              const stop = c.current ? on : ri === 0;
              return (
                <button
                  key={r.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-normal={r.normal ? 'true' : undefined}
                  tabIndex={stop ? 0 : -1}
                  onKeyDown={move}
                  onClick={() => c.onSet(on ? undefined : r.value)}
                  style={{ gridRow: ri + 2, gridColumn: colOf(ci) }}
                  className="group flex min-h-11 items-center justify-center border-t border-line outline-none"
                >
                  <span className="sr-only">{r.label}</span>
                  <span
                    aria-hidden
                    className={cx(
                      'grid size-[26px] place-items-center rounded-full border-2 transition-colors group-focus-visible:ring-[3px] group-focus-visible:ring-accent/50 motion-reduce:transition-none',
                      on ? (r.flag ? 'border-danger bg-danger text-on-danger' : r.normal ? 'border-ink-3 bg-ink-3 text-surface' : 'border-accent bg-accent text-on-accent') : 'border-line-strong bg-surface group-hover:bg-surface-2',
                    )}
                  >
                    {on && (r.flag ? <Flag className="size-3.5" strokeWidth={3} /> : <Check className="size-3.5" strokeWidth={3.5} />)}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
        {columns.map((c, i) => (
          <div key={`s-${c.key}`} data-abnormal={c.abnormal ? 'true' : undefined} style={{ gridRow: rows.length + 2, gridColumn: colOf(i) }} className="flex min-h-8 min-w-0 items-start justify-center border-t border-line px-0.5 pt-1.5">
            {c.status}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ a value that fills itself in, read and not asked */

/**
 * One compact row for a choice that fills itself in from another tool and that the dentist has not pinned: the name, the value as a soft
 * chip, where it came from in two quiet words ("From ceph · FMA 33°") and a "Change" button that opens the answers right under it
 * (`children`). The long sentence (`reason`) is kept for a screen reader and for the opened state; it is not said a second time beside
 * the chip. On a narrow form: two lines (name and chip, then the source and Change). From 560 px of form width: ONE line, in the columns of
 * the number rows.
 */
export function DerivedRow({ name, nameId, valueLabel, badge, basis, reason, changeLabel, open, onToggle, children }: { name: string; nameId: string; valueLabel: string; badge: ReactNode; /** the measure and its value alone; without it the reason is the quiet line */ basis?: string; reason: ReactNode; changeLabel: string; open: boolean; onToggle: () => void; children?: ReactNode }) {
  return (
    <div data-field data-derived-row className="cc-cell cc-drow flex flex-col">
      <span id={nameId} className="cc-d-name min-w-0 text-[13px] font-semibold leading-snug text-ink-2">
        <LabelText text={name} />
      </span>
      <span data-derived="true" className="cc-d-chip inline-flex max-w-full items-center gap-1.5 rounded-full border border-dashed border-accent bg-accent-soft/50 px-2.5 py-1 text-[13px] font-semibold leading-snug text-accent-text">
        <Check className="size-3.5 shrink-0 opacity-70" strokeWidth={3} aria-hidden />
        <span className="min-w-0 break-words">{valueLabel}</span>
      </span>
      <p className="cc-d-basis min-w-0 text-[12.5px] leading-snug text-ink-3">
        {badge}
        {basis ? (
          <>
            <span aria-hidden> · </span>
            <span data-derived-basis>{basis}</span>
            {!open && <span className="sr-only">{reason}</span>}
          </>
        ) : (
          reason
        )}
      </p>
      <button type="button" aria-expanded={open} onClick={onToggle} className="cc-d-change -me-2 inline-flex min-h-9 shrink-0 items-center justify-self-end rounded-lg px-2 text-[13px] font-semibold text-accent-text outline-none hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50 pointer-coarse:min-h-11">
        {changeLabel}
      </button>
      {open && (
        <div className="cc-d-open flex flex-col gap-2 pt-1">
          {basis && <p className="text-[12.5px] leading-snug text-ink-3">{reason}</p>}
          {children}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ an ordinary form: label, control, hint, message in one anatomy */

/**
 * The grid of an ordinary form (profile, settings, a template editor): ONE container whose columns follow ITS OWN width (1 column under
 * 480 px, 2 from 480 px, 3 from 760 px, 4 from 1000 px, never more than `max`), and every `FieldBlock` in it draws its three slots
 * (label, control, note) on shared rows, so boxes line up across a row whatever the labels or hints are. Nothing follows the screen.
 */
export function FormFields({ children, max = 2, min = 1, className }: { children: ReactNode; max?: 1 | 2 | 3 | 4; /** 2: a pair of small boxes (a mean and a spread) that sit side by side even on a phone */ min?: 1 | 2; className?: string }) {
  return (
    <div className={cx('cc-form', className)}>
      <div data-fields data-max={max} data-min={min} className="cc-fields">
        {children}
      </div>
    </div>
  );
}

/**
 * One field of an ordinary form: label (with an optional status at its end), the control, and ONE note line that is the error when there is
 * one, else the hint. The note is where it is, so a message appearing moves nothing but its own line. `wide` takes the whole row.
 */
export function FieldBlock({ label, htmlFor, labelId, hint, hintId, message, messageId, status, wide, children, className, ...rest }: { label: ReactNode; htmlFor?: string; labelId?: string; hint?: ReactNode; /** the id of the hint line, for `aria-describedby` */ hintId?: string; messageId?: string; message?: ReactNode; status?: ReactNode; wide?: boolean; children: ReactNode; className?: string } & Record<string, unknown>) {
  const head = (
    <>
      <span className="min-w-0 break-words [text-wrap:balance]">{label}</span>
      {status}
    </>
  );
  const cls = 'cc-f-label flex items-start justify-between gap-2 text-[13px] font-semibold leading-snug text-ink-2';
  return (
    <div data-field-block className={cx('cc-field flex flex-col', wide && 'cc-wide', className)} {...rest}>
      {htmlFor ? (
        <label htmlFor={htmlFor} className={cls}>
          {head}
        </label>
      ) : (
        <div id={labelId} className={cls}>
          {head}
        </div>
      )}
      <div className="cc-f-control min-w-0">{children}</div>
      <div data-slot="note" className="cc-f-note min-w-0">
        {message ? (
          <p id={messageId} role="alert" className="text-[12.5px] font-semibold leading-snug text-danger">
            {message}
          </p>
        ) : hint ? (
          <p id={hintId} className="text-[12.5px] leading-snug text-ink-3">
            {hint}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ section header and chips */

/** Title on the start side, small quiet chips on the end side. Keep the title and the chips in this one element (tests and readers use it). */
export function SectionHead({ id, title, children }: { id: string; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-line pb-2.5">
      <h4 id={id} className="min-w-0 text-[12.5px] font-bold uppercase tracking-wider text-ink-2 rtl:text-[14px] rtl:normal-case rtl:tracking-normal">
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

/** The amber chip as a button: each tap goes to the next row that is outside its norm. */
export function JumpChip({ children, onJump, label }: { children: ReactNode; onJump: (section: HTMLElement | null) => void; label: string }) {
  return (
    <button type="button" data-jump onClick={(e) => onJump(e.currentTarget.closest('section'))} aria-label={label} className="tnum relative inline-flex min-h-6 items-center gap-1 rounded-full bg-warn-soft px-2.5 py-0.5 text-[12px] font-bold leading-5 text-warn outline-none after:absolute after:-inset-x-1 after:-inset-y-2.5 after:content-[''] hover:brightness-95 active:brightness-90 focus-visible:ring-[3px] focus-visible:ring-accent/50">
      {children}
      <ArrowDown className="size-3.5 shrink-0" strokeWidth={3} aria-hidden />
    </button>
  );
}

/** The two-way "All | Outside the norm" switch for a long tool. */
export function ReviewSwitch({ review, onChange, allLabel, outsideLabel, count, aria }: { review: boolean; onChange: (v: boolean) => void; allLabel: string; outsideLabel: string; count: number; aria: string }) {
  const seg = (on: boolean) => cx('min-h-9 rounded-[9px] px-3 text-[13px] font-semibold outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none pointer-coarse:min-h-11', on ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink');
  return (
    <div data-review-switch role="group" aria-label={aria} className="flex flex-wrap items-center gap-2">
      <div className="inline-flex rounded-xl bg-surface-2 p-1">
        <button type="button" aria-pressed={!review} onClick={() => onChange(false)} className={seg(!review)}>
          {allLabel}
        </button>
        <button type="button" aria-pressed={review} onClick={() => onChange(true)} className={seg(review)}>
          {outsideLabel}
          <span className="tnum ms-1.5 text-warn">{count}</span>
        </button>
      </div>
    </div>
  );
}

/** Fields that read as one thing but cannot be a matrix or a pair row: one soft panel of rows. */
export function Unit({ children }: { children: ReactNode }) {
  return (
    <div data-unit-panel className="cc-unit flex flex-col rounded-2xl border border-line bg-surface-2/50 px-3.5">
      {children}
    </div>
  );
}

/** The rows of a section (or of a repeat group): a hairline between them, nothing else. */
export function RowList({ children }: { children: ReactNode }) {
  return <div className="cc-list flex flex-col">{children}</div>;
}

/* ------------------------------------------------------------------ reading status (shared by the form and the read-only views) */

/** What the status pill and the tint need of a reading: the form's `FieldResult` has all of it, and so has a reading cell of a table. */
export type ReadingState = Pick<FieldResult, 'status' | 'severity' | 'direction'>;

/** Is a reading outside its norm (low, high or flagged)? A value that is normal, or has no norm, is not. */
export const isAbnormal = (r: FieldResult | undefined): boolean => !!r && !r.hidden && r.filled && (r.status === 'low' || r.status === 'high' || r.status === 'flag');

/** The tint of a row's start edge: red for a flag or a marked reading, amber for the rest that are outside the norm. */
export const toneOf = (r: FieldResult | undefined): RowTone => (isAbnormal(r) ? rowTone(r!) : undefined);

/** The strongest tint of several readings. */
export const worstTone = (rs: (FieldResult | undefined)[]): RowTone => (rs.some((r) => toneOf(r) === 'danger') ? 'danger' : rs.some((r) => toneOf(r) === 'warn') ? 'warn' : undefined);

/** Status pill: icon + word, so it never relies on colour alone. */
export function StatusPill({ r, lang, label, compact }: { r: ReadingState; lang: Lang; label?: string; /** inside a narrow column (the matrix): the words may wrap */ compact?: boolean }) {
  if (r.status === 'none') return null;
  const marked = r.severity === 'marked';
  const tone = r.status === 'normal' ? 'bg-ok-soft text-ok' : marked ? 'bg-danger-soft text-danger' : 'bg-warn-soft text-warn';
  // A number that is outside its norm AND flagged by a rule still says which way it is off.
  const shown = r.status === 'flag' && r.direction ? r.direction : r.status;
  const Icon = shown === 'normal' ? Check : shown === 'high' ? ArrowUp : shown === 'low' ? ArrowDown : Flag;
  const word = pick(STATUS_WORDS[shown], lang);
  return (
    <span data-status={r.status} className={cx('inline-flex items-center gap-1 px-2 py-0.5 text-[12px] font-bold', compact ? 'max-w-full whitespace-normal rounded-xl px-1.5 text-center leading-tight' : 'whitespace-nowrap rounded-full', tone)}>
      <Icon className="size-3.5" aria-hidden />
      <span>{label ?? word}</span>
    </span>
  );
}

/** Goes to the next row of a section that is outside its norm: scrolls it to the middle, outlines it for a moment, and puts the keyboard focus on it. */
export function jumpToNext(section: HTMLElement | null, memory: Record<string, number>, key: string): void {
  const targets = [...(section?.querySelectorAll<HTMLElement>('[data-abnormal="true"]') ?? [])];
  if (!targets.length) return;
  const at = ((memory[key] ?? -1) + 1) % targets.length;
  memory[key] = at;
  const el = targets[at]!;
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  el.setAttribute('data-flash', 'true');
  window.setTimeout(() => el.removeAttribute('data-flash'), 1600);
  // a keyboard user lands in the box; on a touch screen the box would open the keyboard, so the row itself takes the focus
  const control = isCoarsePointer() ? null : el.querySelector<HTMLElement>('input, [role="radio"][aria-checked="true"]');
  const target = control ?? el;
  if (target === el) el.tabIndex = -1;
  target.focus({ preventScroll: true });
}

