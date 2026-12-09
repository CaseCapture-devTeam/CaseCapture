/**
 * The "Add your own" form, a level of the option picker: a name, an icon (letters or one of eight plain shapes), one of six colours, how it will
 * look on the mouth chart, and Save. It is small on purpose, so it fits a phone sheet with the on-screen keyboard open; the sheet scrolls inside.
 * The same form edits an item that exists (the pencil in the Other group): rename it, change its icon or colour, or stop offering it.
 * The form checks the draft; the list's own rules (the 40 limit, an unfinished item elsewhere) are answered by `onSave` with a problem to show.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, EyeOff } from 'lucide-react';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { BADGE_RE, MARK_COLORS, type MarkShape, type ToothMark, type ToothOptionSide } from '@casecapture/shared';
import { Button, Input, Segmented, cx } from '@/ui/primitives';
import { RadioRow } from '@/features/toothOptions/markBits';
import { treeOfMark } from '@/features/toothOptions/preview';
import { OcclusalSwatch } from './MouthChart';
import { OWN_BADGE_MAX, OWN_COLORS, OWN_NAME_MAX, OWN_SHAPES, checkDraft, markOfDraft, ownLimit, suggestFor, type OwnDraft, type OwnProblem } from './ownItems';

export interface OwnItemFormProps {
  side: ToothOptionSide;
  initial: OwnDraft;
  /** An item that exists is being changed (Save instead of Save and use, and it can be stopped). */
  editing?: boolean;
  /** Tries to save; answers what is wrong, or null when it worked (the picker then leaves the form). `row`: the plan group chosen in `where`. */
  onSave: (draft: OwnDraft, row?: string) => OwnProblem | null;
  /** A treatment for problems that are not on a tooth also says which plan group it goes in ("Appliance", "Special procedure"...); its preview is the plain mark, not a tooth. */
  where?: { options: readonly string[]; initial: string };
  onCancel: () => void;
  onRetire?: () => void;
}

/** A colour that follows the name (the same name always gets the same colour), for a new item whose colour was not chosen by hand. */
export function colourForName(name: string): string {
  let h = 0;
  for (const ch of name.trim().toLowerCase()) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return OWN_COLORS[h % OWN_COLORS.length]!;
}

const colorToken = (id: string) => MARK_COLORS.find((c) => c.id === id)?.token ?? '--accent';
/** What the drawing code reads to draw a mark that is not in any list yet. */
const ctxOf = (side: ToothOptionSide, m: ToothMark) => ({ tree: treeOfMark(side, m) });

export function OwnItemForm({ side, initial, editing, onSave, onCancel, onRetire, where }: OwnItemFormProps) {
  const { t } = useTranslation();
  const uid = useId();
  const [d, setD] = useState<OwnDraft>(initial);
  const [problem, setProblem] = useState<OwnProblem | null>(null);
  const [row, setRow] = useState(where?.initial ?? '');
  const nameRef = useRef<HTMLInputElement>(null);
  // New design, a new item: only the name shows; the letters and the colour follow it, and "Change look" opens them.
  const simple = readDiagnoseProto() !== null && !editing;
  const [lookOpen, setLookOpen] = useState(!simple);
  const [colorTouched, setColorTouched] = useState(!simple);
  useEffect(() => {
    if (simple) nameRef.current?.focus({ preventScroll: true });
  }, [simple]);
  const badgeRef = useRef<HTMLInputElement>(null);
  const patch = (p: Partial<OwnDraft>) => {
    setD((cur) => ({ ...cur, ...p }));
    setProblem(null);
  };

  // A colour or a shape the item already has from My templates stays selectable, so editing never changes it by accident.
  const colors = OWN_COLORS.includes(d.color) ? OWN_COLORS : [...OWN_COLORS, d.color];
  const shapes = OWN_SHAPES.includes(d.shape) ? OWN_SHAPES : [...OWN_SHAPES, d.shape];

  const mark: ToothMark = useMemo(() => (d.kind === 'badge' ? { badge: BADGE_RE.test(d.badge.trim()) ? d.badge.trim() : '·', color: d.color } : markOfDraft(d)), [d]);
  const previewMarks = useMemo(() => ctxOf(side, mark), [side, mark]);
  const shapeKey = shapes.join(',');
  const shapeMarks = useMemo(() => Object.fromEntries(shapeKey.split(',').map((s) => [s, ctxOf(side, { shape: s as MarkShape, color: d.color })])), [side, shapeKey, d.color]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const own = checkDraft(d);
    const found = own ?? onSave(d, where ? row : undefined);
    setProblem(found);
    if (found === 'name') nameRef.current?.focus();
    else if (found === 'badge') badgeRef.current?.focus();
  };

  const message = problem ? t(`toothOptions.own.problem.${problem}`, { count: ownLimit() }) : null;
  const nameName = d.name.trim() || t('toothOptions.own.unnamed');

  return (
    <form onSubmit={submit} noValidate data-own-form="" aria-label={t(editing ? 'toothOptions.own.editTitle' : 'toothOptions.own.title')} className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-1">
        <label htmlFor={`${uid}-name`} className="text-[13px] font-semibold text-ink-2">
          {t('toothOptions.own.name')}
        </label>
        <Input
          id={`${uid}-name`}
          ref={nameRef}
          data-own-name=""
          value={d.name}
          maxLength={OWN_NAME_MAX}
          autoComplete="off"
          aria-invalid={problem === 'name' || undefined}
          aria-describedby={problem === 'name' ? `${uid}-err` : undefined}
          className={cx(problem === 'name' && '!border-danger')}
          onChange={(e) => {
            const name = e.target.value;
            patch({ name, ...(d.badgeTouched ? {} : { badge: suggestFor(name) }), ...(colorTouched ? {} : { color: colourForName(name) }) });
          }}
        />
      </div>

      {simple && (
        <button type="button" aria-expanded={lookOpen} onClick={() => setLookOpen((o) => !o)} className="inline-flex min-h-11 items-center gap-1 self-start text-[13px] font-semibold text-accent-text" data-own-look="">
          <ChevronDown aria-hidden className={cx('size-4 transition-transform duration-150 motion-reduce:transition-none', lookOpen && 'rotate-180')} />
          {t('toothOptions.own.changeLook')}
        </button>
      )}
      {lookOpen && (<>
      <div className="flex flex-col gap-1.5">
        <span id={`${uid}-icon`} className="text-[13px] font-semibold text-ink-2">
          {t('toothOptions.own.icon')}
        </span>
        <div role="group" aria-labelledby={`${uid}-icon`} className="flex flex-col gap-2">
          <Segmented
            size="lg"
            className="self-start"
            value={d.kind}
            onChange={(kind) => patch({ kind })}
            options={[
              { value: 'badge', label: t('toothOptions.editor.markBadge') },
              { value: 'shape', label: t('toothOptions.editor.markShape') },
            ]}
          />
          {d.kind === 'badge' ? (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${uid}-badge`} className="text-[12.5px] font-medium text-ink-3">
                {t('toothOptions.editor.badgeLabel')}
              </label>
              <Input
                id={`${uid}-badge`}
                ref={badgeRef}
                data-own-badge=""
                value={d.badge}
                maxLength={OWN_BADGE_MAX}
                dir="auto"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={problem === 'badge' || undefined}
                aria-describedby={problem === 'badge' ? `${uid}-err` : undefined}
                className={cx('w-28 text-center font-bold tabular-nums', problem === 'badge' && '!border-danger')}
                onChange={(e) => patch({ badge: e.target.value.replace(/\s/g, '').slice(0, OWN_BADGE_MAX), badgeTouched: true })}
              />
            </div>
          ) : (
            <RadioRow
              label={t('toothOptions.editor.shapeGroup')}
              dataAttr="data-own-shape"
              value={d.shape}
              onPick={(shape) => patch({ shape })}
              className="grid grid-cols-4 gap-1.5"
              options={shapes.map((s) => ({
                value: s,
                label: t(`toothOptions.editor.shapes.${s}`),
                content: <OcclusalSwatch side={side} id="preview" marks={shapeMarks[s]} className="size-8" />,
              }))}
            />
          )}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-semibold text-ink-2">{t('toothOptions.own.colour')}</span>
        <RadioRow
          label={t('toothOptions.editor.colorGroup')}
          dataAttr="data-own-color"
          value={d.color}
          onPick={(color) => {
            setColorTouched(true);
            patch({ color });
          }}
          className="flex flex-wrap gap-1.5"
          options={colors.map((c) => ({
            value: c,
            label: t(`toothOptions.editor.colors.${c}`),
            content: (
              <span className="relative grid size-7 place-items-center">
                <span aria-hidden className="size-6 rounded-full border border-black/10" style={{ background: `var(${colorToken(c)})` }} />
                {c === d.color && (
                  <span aria-hidden className="absolute -bottom-0.5 -end-0.5 grid size-3.5 place-items-center rounded-full bg-ink text-surface">
                    <Check className="size-2.5" strokeWidth={3.5} />
                  </span>
                )}
              </span>
            ),
          }))}
        />
      </div>

      </>)}

      {where && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold text-ink-2">{t('toothOptions.own.goesIn')}</span>
          <RadioRow
            label={t('toothOptions.own.goesIn')}
            dataAttr="data-own-row"
            value={row}
            onPick={setRow}
            className="flex flex-wrap gap-1.5"
            options={where.options.map((o) => ({ value: o, label: o, content: <span className="px-2 text-[13px] font-semibold text-ink">{o}</span> }))}
          />
        </div>
      )}

      {lookOpen && <div className="flex items-center gap-3 rounded-lg border border-line bg-surface-2 px-3 py-2" data-own-preview="">
        <OcclusalSwatch side={side} id="preview" marks={previewMarks} className="size-14 shrink-0" />
        <div className="min-w-0">
          <p className="text-[12px] font-semibold text-ink-3">{t('toothOptions.own.preview')}</p>
          <p className="truncate text-[13.5px] font-bold text-ink">{nameName}</p>
        </div>
      </div>}

      {message && (
        <p id={`${uid}-err`} role="alert" data-own-problem={problem} className="text-[13px] font-semibold text-danger">
          {message}
        </p>
      )}
      <p className="text-[12.5px] leading-snug text-ink-3">{t(where ? 'toothOptions.own.hintWhole' : 'toothOptions.own.hint')}</p>

      {/* the new design keeps the buttons in sight at the bottom of the pop-up, so Save is never below the fold */}
      <div className={cx('flex flex-wrap items-center gap-2', simple && 'sticky bottom-0 z-10 -mx-1 border-t border-line bg-surface px-1 pb-1 pt-3')}>
        <Button type="submit" variant="primary" data-own-save="" className={cx('min-h-11', simple && 'flex-1')}>
          {t(editing ? 'toothOptions.own.saveEdit' : 'toothOptions.own.save')}
        </Button>
        <Button variant="secondary" data-own-cancel="" onClick={onCancel} className="min-h-11">
          {t('toothOptions.own.cancel')}
        </Button>
        {editing && onRetire && (
          <Button variant="ghost" data-own-retire="" icon={<EyeOff className="size-4" aria-hidden />} onClick={onRetire} className="min-h-11 text-ink-2 sm:ms-auto">
            {t('toothOptions.own.retire')}
          </Button>
        )}
      </div>
    </form>
  );
}
