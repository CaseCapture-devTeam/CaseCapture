import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban } from 'lucide-react';
import { BADGE_RE, MARK_COLORS, shapesFor, type MarkColorId, type MarkShape, type ToothMark, type ToothOptionSide } from '@casecapture/shared';
import { Field, Input, Segmented, cx } from '@/ui/primitives';
import { IssueLine } from '@/features/admin/content/ui';
import { MarkChoiceSwatch } from './preview';

/**
 * Chooses the mark of one option: the same as its parent's (sub-options only), one of the shapes the chart really draws (only the
 * ones valid for this chart), or one to three letters or digits on a small pill; and a colour. Every choice is drawn with the chart's own
 * drawing code, so the owner or the dentist sees what the tooth will look like. The picker writes the mark as the editor stores it:
 * `undefined` (inherit) or `{ shape, color? }` or `{ badge, color? }`.
 */

type Kind = 'inherit' | 'shape' | 'badge';

const kindOf = (m: ToothMark | undefined): Kind => (!m ? 'inherit' : 'badge' in m ? 'badge' : 'shape');

/** One to two letters of a name, as a first guess for a badge. */
export function suggestBadge(name: string): string {
  const letters = (name.match(/[\p{L}\p{N}]/gu) ?? []).slice(0, 2).join('');
  return (letters || 'X').toUpperCase();
}

/** A row of buttons that is one stop of the tab key: arrows move the choice (a radio group). */
function RadioRow<T extends string>({ label, value, options, onPick, className, dataAttr }: { label: string; value: T | undefined; options: { value: T; label: string; content: ReactNode }[]; onPick: (v: T) => void; className?: string; dataAttr: string }) {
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

export interface MarkPickerProps {
  side: ToothOptionSide;
  /** The node's own mark (undefined = it has none, so it inherits its parent's). */
  value: ToothMark | undefined;
  onChange: (mark: ToothMark | null) => void;
  /** The name of the parent when the node has one: the "same as ..." choice and the inherited colour are offered. */
  parentName?: string;
  /** The node's name, to suggest letters for a badge. */
  nodeName: string;
  /** The field path of the node's mark in the document (for the problem lines and `data-path`). */
  path: string;
  issues?: Record<string, string>;
  /** Unique within the page. */
  id: string;
}

export function MarkPicker({ side, value, onChange, parentName, nodeName, path, issues, id }: MarkPickerProps) {
  const { t } = useTranslation();
  const uid = useId();
  const kind = kindOf(value);
  const color = value?.color;
  const shapes = shapesFor(side);
  const shape = value && 'shape' in value ? value.shape : undefined;
  const badge = value && 'badge' in value ? value.badge : '';

  const withColor = (m: ToothMark, c: MarkColorId | undefined): ToothMark => ({ ...m, ...(c ? { color: c } : {}) }) as ToothMark;
  const setKind = (k: Kind) => {
    if (k === kind) return;
    if (k === 'inherit') onChange(null);
    else if (k === 'shape') onChange(withColor({ shape: shapes.includes('dot' as MarkShape) ? 'dot' : shapes[0]! }, color));
    else onChange(withColor({ badge: suggestBadge(nodeName) }, color));
  };
  const setShape = (s: MarkShape) => onChange(withColor({ shape: s }, color));
  const setColor = (c: MarkColorId | undefined) => {
    if (!value) return;
    const { color: _old, ...rest } = value;
    onChange(withColor(rest as ToothMark, c));
  };

  const kinds: { value: Kind; label: ReactNode; ariaLabel: string }[] = [
    ...(parentName ? [{ value: 'inherit' as const, label: t('toothOptions.editor.markInherit'), ariaLabel: t('toothOptions.editor.markInheritAria', { name: parentName }) }] : []),
    { value: 'shape', label: t('toothOptions.editor.markShape'), ariaLabel: t('toothOptions.editor.markShapeAria') },
    { value: 'badge', label: t('toothOptions.editor.markBadge'), ariaLabel: t('toothOptions.editor.markBadgeAria') },
  ];

  const colorOptions = [
    { value: '' as const, label: parentName ? t('toothOptions.editor.colorInherit') : t('toothOptions.editor.colorDefault'), content: <Ban className="size-5 text-ink-3" aria-hidden /> },
    ...MARK_COLORS.map((c) => ({
      value: c.id as string,
      label: t(`toothOptions.editor.colors.${c.id}`),
      content: <span aria-hidden className="size-6 rounded-full border border-black/10" style={{ background: `var(${c.token})` }} />,
    })),
  ];

  const badgeCode = issues?.[`${path}.badge`] ?? (kind === 'badge' && badge !== '' && !BADGE_RE.test(badge) ? 'invalid_value' : undefined);
  const markCode = issues?.[path] ?? issues?.[`${path}.shape`] ?? issues?.[`${path}.color`];

  return (
    <div data-path={path} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <span id={`${uid}-kind`} className="text-[13px] font-semibold text-ink-2">
          {t('toothOptions.editor.markTitle')}
        </span>
        <Segmented value={kind} options={kinds} onChange={setKind} size="lg" />
        {kind === 'inherit' && parentName && <p className="text-[12.5px] leading-snug text-ink-3">{t('toothOptions.editor.markInheritHint', { name: parentName })}</p>}
      </div>

      {kind === 'shape' && (
        <RadioRow
          label={t('toothOptions.editor.shapeGroup')}
          dataAttr="data-shape"
          value={shape}
          onPick={setShape}
          className="grid grid-cols-5 gap-1.5 sm:grid-cols-7"
          options={shapes.map((s) => ({ value: s, label: t(`toothOptions.editor.shapes.${s}`), content: <MarkChoiceSwatch side={side} mark={withColor({ shape: s }, color)} className="h-10 w-6" /> }))}
        />
      )}

      {kind === 'badge' && (
        <Field label={t('toothOptions.editor.badgeLabel')} htmlFor={`${id}-badge`} hint={t('toothOptions.editor.badgeHint')} aside={<MarkChoiceSwatch side={side} mark={withColor({ badge: badge || '·' }, color)} className="h-9 w-[22px]" />}>
          <Input
            id={`${id}-badge`}
            data-path={`${path}.badge`}
            value={badge}
            dir="auto"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={!!badgeCode || undefined}
            onChange={(e) => onChange(withColor({ badge: e.target.value.trim().slice(0, 12) }, color))}
            className={cx('w-28 text-center font-bold tnum', badgeCode && '!border-danger')}
          />
          <IssueLine code={badgeCode} />
        </Field>
      )}

      {kind !== 'inherit' && (
        <RadioRow
          label={t('toothOptions.editor.colorGroup')}
          dataAttr="data-color"
          value={color ?? ''}
          onPick={(v) => setColor(v === '' ? undefined : (v as MarkColorId))}
          className="flex flex-wrap gap-1.5"
          options={colorOptions}
        />
      )}
      <IssueLine code={markCode} />
    </div>
  );
}
