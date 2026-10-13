/**
 * The form of any schema-declared clinical widget: numeric readings with a live status pill and the norm as helper text,
 * option chips, yes/no scores, a tooth picker and short text, grouped in sections. Readings that suggest something for the
 * case (a problem-list chip, a plan chip, a key finding) appear in a "Suggested for this case" strip; tapping one adds it
 * to the case once, in a single editor update (so Undo takes it back).
 *
 * Everything the dentist types goes through `onChange`, so it is part of the case's undo history and autosave.
 */
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Check, Flag, Info, Plus, Trash2 } from 'lucide-react';
import { useEditor, useSpecialties, getSpecialty } from '@/app/stores';
import { Button, Checkbox, Input, cx } from '@/ui/primitives';
import { PHONE_QUERY, isCoarsePointer, useMediaQuery } from '@/lib/hooks';
import {
  Cell,
  CountChip,
  DerivedRow,
  FieldLabel,
  JumpChip,
  LabelText,
  MATRIX_MAX_LABEL,
  MeasureRow,
  NormText,
  OptionGroup,
  OptionMatrix,
  PairPart,
  PairRow,
  ReviewSwitch,
  RowList,
  SectionHead,
  Unit,
  ValueBox,
  unitPadding,
  type RowTone,
} from '@/ui/formField';
import { Dialog, toast } from '@/ui/overlays';
import type { WidgetEditorProps } from './tool';
import {
  STATUS_WORDS,
  addGroup,
  fieldNorm,
  formatNumber,
  localUnit,
  normTextOf,
  interpret,
  moveGroup,
  parseNumber,
  parseWidgetData,
  pick,
  removeGroup,
  suggestions,
  type AnalysisSet,
  type Field,
  type FieldResult,
  type FlaggedItem,
  type Group,
  type GroupReading,
  type Lang,
  type NumberField,
  type ComputedField,
  type DateField,
  type ProposalField,
  type ReadContext,
  type RepeatField,
  type ScoreField,
  type SelectField,
  type StoredProposal,
  type TextField,
  type ToothPickerField,
  type WidgetSchema,
} from './schema';
import { effectiveSchema, readContextForSpecialty } from './effective';
import { keepShown } from './customSchema';
import { StaleProposalNotice } from './StaleProposalNotice';
import { MouthChart } from './teeth/MouthChart';
import { compareFdi, dentitionNeeded, toothName, toothText } from './teeth/numbering';
import { useNumberingPreference } from './ToothChart';
import { planUnits, type LayoutUnit } from './layoutPlan';
import { withLayoutHints } from './layoutHints';

/** "Outside the norm" review: only the rows that are outside their norm are drawn (not saved anywhere; nothing is deleted). */
const ReviewContext = createContext(false);

const toLang = (l: string): Lang => (l.startsWith('ar') ? 'ar' : 'en');

/** Keeps a number reading left-to-right inside Arabic text (Unicode isolate: LRI … PDI). */
const isolate = (s: string) => String.fromCharCode(0x2066) + s + String.fromCharCode(0x2069);

/** Is a reading outside its norm (low, high or flagged)? A value that is normal, or has no norm, is not. */
const isAbnormal = (r: FieldResult | undefined): boolean => !!r && !r.hidden && r.filled && (r.status === 'low' || r.status === 'high' || r.status === 'flag');

/** The tint of a row's start edge: red for a flag or a marked reading, amber for the rest that are outside the norm. */
const toneOf = (r: FieldResult | undefined): RowTone => (isAbnormal(r) ? (r!.status === 'flag' || r!.severity === 'marked' ? 'danger' : 'warn') : undefined);

/** The strongest tint of several readings. */
const worstTone = (rs: (FieldResult | undefined)[]): RowTone => (rs.some((r) => toneOf(r) === 'danger') ? 'danger' : rs.some((r) => toneOf(r) === 'warn') ? 'warn' : undefined);

/** The longest sentence a number can be read as (its longest band): the space for it is reserved before anything is typed. */
const longestReading = (f: NumberField | ComputedField, lang: Lang): string => (f.bands ?? []).map((b) => pick(b.label, lang)).reduce((a, b) => (b.length > a.length ? b : a), '');

const DIGITS: Record<string, string> = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };
/** A number still on its way (a sign, a trailing point or comma), in Western or Arabic-Indic digits. */
const isPartialNumber = (raw: string): boolean => /^[-+−–]?\d*[.,٫]?\d*$/.test(raw.trim().replace(/[٠-٩۰-۹]/g, (d) => DIGITS[d] ?? d));

/** Enter (the keyboard's Next) goes to the next number box of the same section; after the last one it closes the keyboard. */
function nextNumberBox(from: HTMLInputElement): void {
  const scope: ParentNode = from.closest('section') ?? from.closest('.cc-form') ?? document;
  const boxes = [...scope.querySelectorAll<HTMLInputElement>('input[data-numbox]')];
  const next = boxes[boxes.indexOf(from) + 1];
  if (next) next.focus();
  else from.blur();
}

/** Status pill: icon + word, so it never relies on colour alone. */
function StatusPill({ r, lang, label, compact }: { r: FieldResult; lang: Lang; label?: string; /** inside a narrow column (the matrix): the words may wrap */ compact?: boolean }) {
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

/* ---------------------------------------------------------------- number */

interface NumberProps {
  f: NumberField | ComputedField;
  r: FieldResult;
  value: number | undefined;
  own: boolean;
  lang: Lang;
  ctx?: ReadContext;
  onSet: (n: number | undefined) => void;
  /** Drawn as one number of a pair (a caption over the box), not as a row of its own. */
  part?: { caption: string };
  /** A small choice that belongs to this value ("shifted to Right / Left"), drawn beside the box when it fits, else under it. */
  side?: ReactNode;
}

function NumberInput({ f, r, value, own, lang, ctx, onSet, part, side }: NumberProps) {
  const { t } = useTranslation();
  const id = useId();
  const decimals = f.decimals ?? 1;
  const show = (n: number | undefined) => (n === undefined ? '' : String(Math.round(n * 1000) / 1000));
  const [text, setText] = useState(show(own ? value : undefined));
  const [bad, setBad] = useState(false);
  const focused = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Follow outside changes (undo, redo, another tab of the same case) while the field is not being typed in.
  useEffect(() => {
    if (!focused.current) {
      setText(show(own ? value : undefined));
      setBad(false);
    }
  }, [value, own]);

  const change = (raw: string) => {
    setText(raw);
    if (!raw.trim()) {
      setBad(false);
      onSet(undefined);
      return;
    }
    // Arabic-Indic digits and a comma or Arabic decimal point read as the same number (the stored value is always a plain number)
    const n = parseNumber(raw);
    if (n === undefined) {
      // "-" and "3." are still on their way to being a number: no complaint until the field is left.
      setBad(!isPartialNumber(raw));
      return;
    }
    if (n < f.min || n > f.max) {
      setBad(true);
      return;
    }
    setBad(false);
    onSet(n);
  };

  const calc = f.kind === 'computed' && !own && r.derived && typeof r.value === 'number' ? formatNumber(r.value, decimals) : undefined;
  const fn = fieldNorm(f, ctx?.patient);
  const unit = f.unit ? localUnit(f.unit, lang) : undefined;
  const label = pick(f.label, lang);
  const helpId = `${id}-help`;
  // a chip or a sentence can appear only for a field that has a norm or bands: only then is a line kept free for it
  const canStatus = !!f.norm || !!f.bands?.length;
  const ghost = longestReading(f, lang);
  const tone = toneOf(r);
  const state = !r.filled ? 'empty' : r.status === 'none' ? 'normal' : r.status;
  const badge = r.derived ? <span className="shrink-0 rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] font-bold text-ink-3">{t('widgets.calculated')}</span> : undefined;
  // on a touch screen the number keyboard has no minus: a small ± inside the box, for a field whose range goes below zero
  const sign = f.min < 0 && isCoarsePointer();
  const toggleSign = () => {
    const s = text.trim();
    change(/^[-−–]/.test(s) ? s.slice(1) : `-${s}`);
    inputRef.current?.focus();
  };
  const box = (
    <ValueBox
      unit={unit}
      className={part ? 'max-w-[8rem]' : 'max-w-[9rem]'}
      lead={
        sign ? (
          <button type="button" data-sign tabIndex={-1} aria-label={t('widgets.signToggle')} onMouseDown={(e) => e.preventDefault()} onClick={toggleSign} className="cc-sign absolute start-0 top-0 grid h-11 w-10 place-items-center rounded-s-[10px] text-[16px] font-bold text-ink-3 outline-none active:bg-surface-2">
            ±
          </button>
        ) : undefined
      }
    >
      <Input
        ref={inputRef}
        id={id}
        value={text}
        inputMode="decimal"
        enterKeyHint="next"
        data-numbox=""
        autoComplete="off"
        dir="ltr"
        placeholder={calc}
        aria-invalid={bad || undefined}
        aria-describedby={helpId}
        onFocus={(e) => {
          focused.current = true;
          // the whole value is selected, so the next digits replace it
          const el = e.currentTarget;
          setTimeout(() => el.select(), 0);
        }}
        onBlur={() => {
          focused.current = false;
          setText(show(own ? value : undefined));
          setBad(false);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          nextNumberBox(e.currentTarget);
        }}
        onChange={(e) => change(e.target.value)}
        style={unitPadding(unit, sign)}
        className={cx('text-end tabular-nums', calc && 'placeholder:italic placeholder:text-ink-2', bad && 'border-danger focus:border-danger focus:ring-danger/20')}
      />
    </ValueBox>
  );
  const alert = (
    <span role="alert" className="text-[12.5px] font-semibold text-danger">
      {t('widgets.outOfRange', { min: f.min, max: f.max })}
    </span>
  );
  // the numbers stay left-to-right inside Arabic text (isolated with LRI … PDI)
  const norm = fn.text ? <NormText>{t('widgets.norm', { value: isolate(fn.text) })}</NormText> : null;
  const basis = <NormBasis basis={fn.basis} label={fn.label} lang={lang} />;
  const reading = !bad && (
    <>
      {r.interpretation && <p className="text-[13px] font-semibold leading-5 text-ink">{pick(r.interpretation, lang)}</p>}
      <Needs missing={r.missing} />
    </>
  );
  const normSlot = (
    <span id={helpId} className="flex min-w-0 items-center gap-x-2">
      {bad ? (
        alert
      ) : (
        <>
          {norm}
          {basis}
        </>
      )}
    </span>
  );

  if (part) {
    return <PairPart caption={part.caption} label={label} htmlFor={id} box={box} status={!bad && <StatusPill r={r} lang={lang} />} norm={normSlot} reading={reading} ghost={ghost} abnormal={isAbnormal(r)} state={state} reserveStatus={canStatus} reserveNorm={!!fn.text} />;
  }
  return (
    <MeasureRow
      name={
        <label htmlFor={id} className="flex items-start justify-between gap-2">
          <LabelText text={label} />
          {badge}
        </label>
      }
      norm={normSlot}
      value={box}
      side={side}
      status={!bad && <StatusPill r={r} lang={lang} />}
      reading={reading}
      tone={tone}
      state={state}
      abnormal={isAbnormal(r)}
      ghost={ghost}
      reserveStatus={canStatus}
      reserveNorm={!!fn.text}
    />
  );
}

/** Which norm a sex / age lookup used: who it is for, or that the general norm stands in. */
function NormBasis({ basis, label, lang }: { basis: 'matched' | 'general' | undefined; label: FieldResult['normLabel']; lang: Lang }) {
  const { t } = useTranslation();
  if (basis === 'general')
    return (
      <span data-norm-basis="general" title={t('widgets.generalNormHint')} className="shrink-0 rounded-md bg-surface-2 px-1.5 py-0.5 text-[11.5px] font-semibold text-ink-3">
        {t('widgets.generalNorm')}
      </span>
    );
  if (basis === 'matched' && label)
    return (
      <span data-norm-basis="matched" className="truncate text-[12.5px] font-semibold text-ink-3">
        {t('widgets.normFor', { who: pick(label, lang) })}
      </span>
    );
  return null;
}

/** "Needs: ANB, Overjet": what a calculation or interpretation is waiting for. Never guesses a missing value. */
function Needs({ missing }: { missing: FieldResult['missing'] }) {
  const { t, i18n } = useTranslation();
  if (!missing?.length) return null;
  const lang = toLang(i18n.language);
  return (
    <p data-needs className="break-words text-[12.5px] leading-snug text-ink-3">
      {t('widgets.needs', { items: missing.map((m) => pick(m, lang)).join(lang === 'ar' ? '، ' : ', ') })}
    </p>
  );
}

/* ---------------------------------------------------------------- select */

/** The answers of a choice, as the option group draws them (a retired answer only while a case still holds it). */
const optionItems = (f: SelectField, current: string[], lang: Lang, soft?: string) =>
  f.options
    .filter((o) => !o.retired || current.includes(o.value))
    .map((o) => ({ value: o.value, label: pick(o.label, lang), on: current.includes(o.value), soft: soft === o.value, flag: o.tone === 'flag', normal: o.tone === 'normal' }));

function SelectChips({ f, r, current, lang, onSet }: { f: SelectField; r: FieldResult; current: string[]; lang: Lang; onSet: (v: string[]) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  // A choice with a derived default: until the dentist taps one, the value another tool gives is read, not asked.
  const source = f.derive ? pick(f.derive.from.label, lang) : '';
  const soft = r.derivedFrom && typeof r.value === 'string' && !current.length ? r.value : undefined;
  const toggle = (v: string) => {
    setOpen(false);
    if (f.multi) onSet(current.includes(v) ? current.filter((x) => x !== v) : [...current, v]);
    else onSet(current[0] === v ? [] : [v]);
  };
  const badge = (
    <span data-derived-badge className="me-1.5 inline-block rounded-md bg-surface-2 px-1.5 py-0.5 align-baseline text-[11px] font-bold text-ink-3">
      {t('widgets.derive.badge', { source })}
    </span>
  );

  if (soft && !f.multi) {
    // ONE compact row: the name, the value as a soft chip, the reason in quiet text, and "Change" to open the answers right under it
    const items = optionItems(f, current, lang, soft);
    const valueLabel = items.find((o) => o.value === soft)?.label ?? soft;
    return (
      <DerivedRow
        name={pick(f.label, lang)}
        nameId={id}
        valueLabel={valueLabel}
        badge={badge}
        basis={r.derivedFrom?.basis ? pick(r.derivedFrom.basis, lang) : undefined}
        reason={r.derivedFrom?.reason ? <span data-derived-reason>{pick(r.derivedFrom.reason, lang)}</span> : null}
        changeLabel={open ? t('widgets.derive.done') : t('widgets.derive.change')}
        open={open}
        onToggle={() => setOpen((o) => !o)}
      >
        <OptionGroup labelledBy={id} onToggle={toggle} items={items} />
      </DerivedRow>
    );
  }

  // a chip can appear under this choice only when some answer carries a tone: that line is kept free so the chip moves nothing
  const toned = f.options.some((o) => o.tone);
  return (
    <Cell data-select={f.key} data-tone={toneOf(r)} data-abnormal={isAbnormal(r) ? 'true' : undefined}>
      <FieldLabel text={pick(f.label, lang)} id={id} reserve={toned} badge={r.filled && r.status !== 'none' ? <StatusPill r={r} lang={lang} /> : undefined} />
      <OptionGroup labelledBy={id} multi={f.multi} onToggle={toggle} items={optionItems(f, current, lang)} />
      {r.sourceNow && !soft && (
        <div data-source-now className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <span title={r.sourceNow.reason ? pick(r.sourceNow.reason, lang) : undefined} className="min-w-0 text-[12.5px] text-ink-3">
            {t('widgets.derive.now', { source, value: pick(r.sourceNow.label, lang) })}
          </span>
          <Button variant="ghost" size="sm" className="min-h-11" onClick={() => onSet([])}>
            {t('widgets.derive.use', { source })}
          </Button>
        </div>
      )}
    </Cell>
  );
}

/** The small choice of a value and its side: a short caption and a two-answer segmented control. */
function SideChoice({ f, current, lang, onSet }: { f: SelectField; current: string[]; lang: Lang; onSet: (v: string[]) => void }) {
  const id = useId();
  const caption = f.layout?.caption ? pick(f.layout.caption, lang) : pick(f.label, lang);
  return (
    <div data-side-choice={f.key} className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span id={id} className="sr-only">
        {pick(f.label, lang)}
      </span>
      <span aria-hidden className="text-[12px] font-semibold text-ink-3">
        {caption}
      </span>
      <OptionGroup labelledBy={id} layout="segmented" className="min-w-[9rem] max-w-[13rem] flex-1" onToggle={(v) => onSet(current[0] === v ? [] : [v])} items={optionItems(f, current, lang)} />
    </div>
  );
}

/* ---------------------------------------------------------------- score */

function ScoreItems({ f, r, current, lang, onSet }: { f: ScoreField; r: FieldResult; current: Record<string, boolean>; lang: Lang; onSet: (v: Record<string, boolean>) => void }) {
  return (
    <div data-field data-score data-tone={toneOf(r)}>
      <fieldset className="relative flex flex-col">
        {/* the legend is the name; the status chip sits at the end of the same line, like every other field's */}
        <legend className={cx('min-h-6 p-0 text-[13px] font-semibold leading-snug text-ink-2', r.filled && 'pe-28')}>{pick(f.label, lang)}</legend>
        {r.filled && (
          <span className="absolute end-0 top-0">
            <StatusPill r={r} lang={lang} />
          </span>
        )}
        <div className="cc-checks mt-1">
          {f.items.map((it) => {
            // the points each answer adds sit at the end edge, in one column (an answer with no weight counts one)
            const pts = it.weight ?? 1;
            return (
              <div key={it.key} data-score-row className="cc-score-row">
                <Checkbox checked={!!current[it.key]} onChange={(on) => onSet({ ...current, [it.key]: on })}>
                  {pick(it.label, lang)}
                </Checkbox>
                {pts <= 20 && (
                  <span data-points dir="ltr" className={cx('tnum shrink-0 text-[12.5px] font-bold', current[it.key] ? 'text-ink' : 'text-ink-3')}>
                    +{pts}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {r.filled && r.interpretation && <p className="mt-1 text-[13px] font-semibold leading-5 text-ink">{pick(r.interpretation, lang)}</p>}
      </fieldset>
    </div>
  );
}

/* ---------------------------------------------------------------- teeth */

function TeethField({ f, r, current, lang, onSet }: { f: ToothPickerField; r: FieldResult; current: string[]; lang: Lang; onSet: (v: string[]) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [pref] = useNumberingPreference();
  const [draft, setDraft] = useState<ReadonlySet<string>>(new Set(current));
  const id = useId();
  const dentition = dentitionNeeded(current);

  const openPicker = () => {
    setDraft(new Set(current));
    setOpen(true);
  };
  const pickTooth = (fdi: string) =>
    setDraft((cur) => {
      if (!f.many) return cur.has(fdi) ? new Set() : new Set([fdi]);
      const next = new Set(cur);
      if (next.has(fdi)) next.delete(fdi);
      else next.add(fdi);
      return next;
    });
  const label = (fdi: string) => t('widgets.teeth.toothAria', { n: pref === 'FDI' ? fdi : `${toothText(fdi, pref)} (FDI ${fdi})` });

  return (
    <Cell>
      <FieldLabel text={pick(f.label, lang)} id={id} reserve={r.filled} badge={r.filled ? <StatusPill r={r} lang={lang} /> : undefined} />
      <div className="flex flex-wrap items-center gap-1.5">
        {current.map((fdi) => (
          <span key={fdi} className="inline-flex min-h-9 items-center rounded-full border border-line bg-surface-2 px-3 text-[13px] font-bold tabular-nums text-ink" title={toothName(fdi, lang)}>
            {toothText(fdi, pref)}
          </span>
        ))}
        <Button variant="secondary" size="sm" icon={<Plus className="size-4" />} onClick={openPicker}>
          {current.length ? t('widgets.pickTeeth.edit') : t('widgets.pickTeeth.choose')}
        </Button>
      </div>
      {r.filled && r.interpretation && <p className="text-[13px] font-semibold leading-5 text-ink">{pick(r.interpretation, lang)}</p>}
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={pick(f.label, lang)}
        description={t(f.many ? 'widgets.pickTeeth.hintMany' : 'widgets.pickTeeth.hintOne')}
        size="xl"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
            <Button
              variant="primary"
              onClick={() => {
                onSet([...draft].sort(compareFdi));
                setOpen(false);
              }}
            >
              {t('widgets.pickTeeth.apply', { count: draft.size })}
            </Button>
          </>
        }
      >
        <div className="rounded-xl border border-line bg-surface-2 p-2 sm:p-3" data-tooth-chart>
          <MouthChart
            dentition={dentition === 'permanent' ? 'permanent' : 'mixed'}
            system={pref}
            selected={draft}
            label={label}
            onPick={pickTooth}
            // a field for one tooth takes the tap only: a drag or a quarter would select several
            onRange={f.many ? (teeth) => setDraft((cur) => new Set([...cur, ...teeth])) : undefined}
            quadrants={f.many ? { onSelect: (teeth) => setDraft(new Set(teeth)) } : undefined}
            groupLabels={{ upper: t('widgets.teeth.upperTeeth'), lower: t('widgets.teeth.lowerTeeth') }}
          />
        </div>
      </Dialog>
    </Cell>
  );
}

/* ---------------------------------------------------------------- text */

function TextInput({ f, value, lang, onSet }: { f: TextField; value: string; lang: Lang; onSet: (v: string) => void }) {
  const id = useId();
  return (
    <Cell>
      <FieldLabel text={pick(f.label, lang)} htmlFor={id} />
      <Input id={id} value={value} maxLength={f.maxLength ?? 80} list={f.suggestions?.length ? `${id}-list` : undefined} autoComplete="off" onChange={(e) => onSet(e.target.value)} />
      {f.suggestions?.length ? (
        <datalist id={`${id}-list`}>
          {f.suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      ) : null}
    </Cell>
  );
}

/* ---------------------------------------------------------------- date and time (the browser's own pickers) */

function DateInput({ f, value, lang, onSet }: { f: DateField; value: string; lang: Lang; onSet: (v: string | undefined) => void }) {
  const id = useId();
  return (
    <Cell data-date={f.key}>
      <FieldLabel text={pick(f.label, lang)} htmlFor={id} />
      <Input id={id} type={f.kind === 'time' ? 'time' : 'date'} dir="ltr" value={value} min={f.min} max={f.max} autoComplete="off" className="text-start tabular-nums" onChange={(e) => onSet(e.target.value || undefined)} />
    </Cell>
  );
}

/* ---------------------------------------------------------------- calculated line (never typed) */

function ReadOnlyValue({ f, r, lang }: { f: ComputedField; r: FieldResult; lang: Lang }) {
  const { t } = useTranslation();
  const id = useId();
  const label = pick(f.label, lang);
  // the worked-out value is plain text in the value column (it is never typed, so it has no box): a quiet "Calculated" mark says what it is;
  // until it can be worked out it holds a dash and the reading line says why
  const box = (
    <div dir="ltr" role="group" aria-labelledby={id} data-calculated className="flex min-h-9 items-center justify-end px-1">
      {r.filled ? (
        <output dir="ltr" className="text-[15px] font-bold tabular-nums text-ink">
          {r.display.en}
        </output>
      ) : (
        <span aria-hidden className="text-[15px] text-ink-3">
          —
        </span>
      )}
    </div>
  );
  const norm = r.normText && r.filled ? <NormText>{t('widgets.norm', { value: isolate(normTextOf(r, lang)) })}</NormText> : null;
  const basis = r.filled ? <NormBasis basis={r.normBasis} label={r.normLabel} lang={lang} /> : null;
  const reading = (
    <>
      {!r.filled && <p className="text-[12.5px] leading-5 text-ink-3">{t('widgets.repeat.waiting')}</p>}
      {r.interpretation && <p className="text-[13px] font-semibold leading-5 text-ink">{pick(r.interpretation, lang)}</p>}
      <Needs missing={r.missing} />
    </>
  );
  return (
    <MeasureRow
      data-readonly={f.key}
      name={
        <span className="flex items-start justify-between gap-2">
          <span id={id} className="min-w-0">
            <LabelText text={label} />
          </span>
          <span data-calculated-mark className="shrink-0 rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] font-bold text-ink-3">
            {t('widgets.calculated')}
          </span>
        </span>
      }
      norm={
        <>
          {norm}
          {basis}
        </>
      }
      value={box}
      status={r.filled ? <StatusPill r={r} lang={lang} /> : null}
      reading={reading}
      tone={toneOf(r)}
      state={!r.filled ? 'empty' : r.status === 'none' ? 'normal' : r.status}
      abnormal={isAbnormal(r)}
      // a calculated row is not typed in, so nothing is typed under the finger: no space is kept for a chip, a norm or a sentence that is not there
      reserveStatus={r.filled && r.status !== 'none'}
      reserveNorm={!!(r.normText && r.filled)}
      reserveReading={!r.filled || !!r.interpretation || !!r.missing?.length}
    />
  );
}

/* ---------------------------------------------------------------- groups (repeat) */

/** The values the form is editing and what they read like: the whole widget, or one group of a repeat. */
interface Scope {
  data: Record<string, unknown>;
  results: Record<string, FieldResult>;
  groups: Record<string, GroupReading[]>;
  /** The patient and the other tools of the case (norms by sex / age, typed inputs). */
  ctx?: ReadContext;
  /** Store a value (or clear the field when empty). `alsoDrop` is a key removed in the same update: the older value an emptied proposal used to read from. */
  set: (key: string, v: unknown, alsoDrop?: string) => void;
  /** Remove one "kept but not used" value. */
  clear: (key: string) => void;
}

const isEmptyValue = (v: unknown): boolean => v === undefined || v === '' || (Array.isArray(v) && !v.length) || (!!v && typeof v === 'object' && !Array.isArray(v) && !Object.values(v).some(Boolean));

/** `obj` with one value set, or removed when the value is empty. Never changes `obj`. */
function withValue<T extends Record<string, unknown>>(obj: T, key: string, v: unknown, alsoDrop?: string): T {
  const next: Record<string, unknown> = { ...obj };
  if (alsoDrop && alsoDrop !== key) delete next[alsoDrop];
  if (isEmptyValue(v)) delete next[key];
  else next[key] = v;
  // A value kept aside for this field is replaced by what the dentist now enters (a list keeps its leftovers: they belong to other entries).
  if (!Array.isArray(obj[key])) return withoutFlagged(next, key) as T;
  return next as T;
}

/** `obj` without the "kept but not used" value of one key. */
function withoutFlagged<T extends Record<string, unknown>>(obj: T, key: string): T {
  const kept = obj._flagged;
  if (!kept || typeof kept !== 'object' || Array.isArray(kept) || !(key in kept)) return obj;
  const rest = { ...(kept as Record<string, unknown>) };
  delete rest[key];
  const next: Record<string, unknown> = { ...obj };
  if (Object.keys(rest).length) next._flagged = rest;
  else delete next._flagged;
  return next as T;
}

function GroupNotes({ notes, lang }: { notes: GroupReading['notes']; lang: Lang }) {
  const shown = notes.filter((n) => n.text);
  if (!shown.length) return null;
  return (
    <ul className="flex flex-col gap-1.5">
      {shown.map((n) => (
        <li key={n.key} data-note={n.tone} className={cx('flex items-start gap-2 rounded-lg px-2.5 py-1.5 text-[13px] font-semibold', n.tone === 'flag' ? 'bg-danger-soft text-danger' : 'bg-surface-2 text-ink-2')}>
          {n.tone === 'flag' ? <Flag className="mt-0.5 size-4 shrink-0" aria-hidden /> : <Info className="mt-0.5 size-4 shrink-0" aria-hidden />}
          <span>{pick(n.text, lang)}</span>
        </li>
      ))}
    </ul>
  );
}

function RepeatEditor({ f, list, groups, parent, lang, ctx, onList }: { f: RepeatField; list: Group[]; groups: GroupReading[]; parent: Record<string, unknown>; lang: Lang; ctx?: ReadContext; onList: (next: Group[]) => void }) {
  const { t } = useTranslation();
  const titleId = useId();
  const max = f.max ?? 40;
  const item = pick(f.itemLabel, lang);
  const quick = f.quickAdd?.(parent) ?? [];
  const add = (values: Record<string, unknown> = {}) => onList(addGroup(list, values, max));

  const remove = (g: Group, heading: string) => {
    const before = list;
    onList(removeGroup(list, g.id));
    toast(t('widgets.repeat.removedToast', { item: heading }), { action: { label: t('widgets.suggested.undo'), run: () => onList(before) } });
  };

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <h5 id={titleId} className="text-[13.5px] font-bold text-ink">
        {pick(f.label, lang)}
      </h5>
      {list.length === 0 && <p className="text-[13px] text-ink-3">{t('widgets.repeat.empty', { items: pick(f.label, lang).toLowerCase() })}</p>}
      {list.map((g, i) => {
        const gr = groups[i];
        const heading = gr ? pick(gr.heading, lang) : `${item} ${i + 1}`;
        const scope: Scope = {
          data: g,
          results: gr?.fields ?? {},
          groups: gr?.groups ?? {},
          ctx,
          set: (key, v, alsoDrop) => onList(list.map((x) => (x.id === g.id ? withValue(x, key, v, alsoDrop) : x))),
          clear: (key) => onList(list.map((x) => (x.id === g.id ? withoutFlagged(x, key) : x))),
        };
        return (
          <article key={g.id} data-group={g.id} aria-label={heading} className="cc-form flex flex-col gap-2 rounded-xl border border-line bg-surface p-3 sm:p-4">
            <header className="flex items-center gap-2">
              <span aria-hidden data-item-number className="tnum grid size-7 shrink-0 place-items-center rounded-full bg-surface-2 text-[12.5px] font-bold text-ink-2">
                {i + 1}
              </span>
              <h6 className="min-w-0 flex-1 break-words text-[14px] font-bold leading-snug text-ink">{heading}</h6>
              <div className="flex shrink-0 items-center">
                <Button variant="ghost" size="sm" className="!px-0 w-9 pointer-coarse:w-11" aria-label={t('widgets.repeat.moveUp', { item: heading })} disabled={i === 0} onClick={() => onList(moveGroup(list, g.id, -1))}>
                  <ArrowUp className="size-4" aria-hidden />
                </Button>
                <Button variant="ghost" size="sm" className="!px-0 w-9 pointer-coarse:w-11" aria-label={t('widgets.repeat.moveDown', { item: heading })} disabled={i === list.length - 1} onClick={() => onList(moveGroup(list, g.id, 1))}>
                  <ArrowDown className="size-4" aria-hidden />
                </Button>
                <Button variant="ghost" size="sm" className="!px-0 w-9 pointer-coarse:w-11" aria-label={t('widgets.repeat.remove', { item: heading })} onClick={() => remove(g, heading)}>
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </div>
            </header>
            {gr && <GroupNotes notes={gr.notes} lang={lang} />}
            {gr && <FlaggedNotice items={gr.flagged} onClear={scope.clear} lang={lang} />}
            <FieldsGrid fields={f.fields} scope={scope} lang={lang} />
          </article>
        );
      })}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" icon={<Plus className="size-4" />} disabled={list.length >= max} onClick={() => add()}>
          {t('widgets.repeat.add', { item })}
        </Button>
        {list.length < max &&
          quick.map((q) => (
            <Button key={q.label} variant="soft" size="sm" onClick={() => add(q.values)}>
              {t('widgets.repeat.addNamed', { name: q.label })}
            </Button>
          ))}
        {list.length >= max && <span className="text-[12.5px] text-ink-3">{t('widgets.repeat.maxReached', { count: max })}</span>}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- proposal: the app suggests, the dentist confirms */

const isStoredProposal = (v: unknown): v is StoredProposal => !!v && typeof v === 'object' && typeof (v as { value?: unknown }).value === 'string';

function ProposalControl({ f, r, stored, fromOlder, lang, onSet }: { f: ProposalField; r: FieldResult; stored: StoredProposal | undefined; /** The value shown is the one an older version of the form stored under another key: tapping it again keeps it as the dentist's own entry. */ fromOlder?: boolean; lang: Lang; onSet: (v: StoredProposal | undefined) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const suggestion = r.proposal?.suggested;
  const label = (v: string) => pick(f.options.find((o) => o.value === v)?.label, lang);
  // The stored value is ALWAYS the dentist's choice; the suggestion is only remembered next to it.
  const choose = (value: string, how: 'accepted' | 'picked') => {
    if (stored?.value === value && how === 'picked' && !fromOlder) return onSet(undefined);
    const decision = !suggestion ? 'chosen' : value === suggestion.value ? 'accepted' : 'overridden';
    onSet({ value, decision, ...(suggestion && decision !== 'chosen' ? { suggested: suggestion.value } : {}) });
  };
  const sep = lang === 'ar' ? '، ' : ', ';
  // accepted once, but the records behind the suggestion have changed since: say so plainly (the stored value is never changed by itself)
  const stale = !!stored && stored.decision === 'accepted' && !!r.proposal?.differs;
  return (
    <div data-field data-tone={toneOf(r)} className="flex flex-col gap-1.5" data-proposal={f.key}>
      <div className="flex min-h-6 items-start justify-between gap-2 text-[13px] font-semibold leading-snug text-ink-2">
        <span id={id} className="min-w-0 break-words">
          {pick(f.label, lang)}
        </span>
        {stored && r.status !== 'none' && <StatusPill r={r} lang={lang} />}
      </div>
      {stale && suggestion && (
        <StaleProposalNotice
          accepted={label(stored.value)}
          suggested={pick(suggestion.label, lang)}
          reason={pick(suggestion.reason, lang)}
          onUse={() => choose(suggestion.value, 'accepted')}
          onKeep={() => onSet({ value: stored.value, decision: 'overridden', suggested: suggestion.value })}
        />
      )}
      {suggestion && (
        <div data-proposal-suggestion className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-surface-2/60 px-3 py-2">
          <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-ink-2">{t('widgets.proposal.suggested', { value: pick(suggestion.label, lang), reason: pick(suggestion.reason, lang) })}</p>
          {stored?.value !== suggestion.value && (
            <Button variant="secondary" size="sm" className="!h-auto min-h-11 !shrink !whitespace-normal !border-dashed !border-accent !bg-accent-soft/50 py-1.5 text-start !text-accent-text" icon={<Check className="size-4 shrink-0" />} onClick={() => choose(suggestion.value, 'accepted')}>
              {t('widgets.proposal.accept', { value: pick(suggestion.label, lang) })}
            </Button>
          )}
        </div>
      )}
      {!suggestion && r.missing?.length ? (
        <p data-needs className="break-words text-[12.5px] text-ink-3">
          {t('widgets.proposal.needs', { items: r.missing.map((m) => pick(m, lang)).join(sep) })}
        </p>
      ) : null}
      {!suggestion && !r.missing?.length && !stored && <p className="text-[12.5px] text-ink-3">{t('widgets.proposal.none')}</p>}
      <OptionGroup labelledBy={id} onToggle={(v) => choose(v, 'picked')} items={f.options.map((o) => ({ value: o.value, label: pick(o.label, lang), on: stored?.value === o.value, flag: o.tone === 'flag', normal: o.tone === 'normal' }))} />
      {stored && (
        <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-3" data-decision={stored.decision}>
          {stored.decision === 'accepted' && !r.proposal?.differs && <span>{t('widgets.proposal.acceptedBadge')}</span>}
          {stored.decision === 'overridden' && stored.suggested && <span>{t('widgets.proposal.overridden', { value: label(stored.value), suggested: label(stored.suggested) })}</span>}
        </div>
      )}
      <p className="text-[12px] text-ink-3">{t('widgets.proposal.hint')}</p>
    </div>
  );
}

/* ---------------------------------------------------------------- values kept but not used */

function FlaggedNotice({ items, onClear, lang }: { items: FlaggedItem[]; onClear: (key: string) => void; lang: Lang }) {
  const { t } = useTranslation();
  if (!items.length) return null;
  return (
    <section data-flagged aria-label={t('widgets.flagged.title')} className="rounded-lg border border-warn/40 bg-warn-soft px-3 py-2">
      <h5 className="flex items-center gap-1.5 text-[13px] font-bold text-warn">
        <Info className="size-4" aria-hidden />
        {t('widgets.flagged.title')}
      </h5>
      <p className="mt-0.5 text-[12.5px] text-ink-2">{t('widgets.flagged.hint')}</p>
      <ul className="mt-2 flex flex-col gap-1">
        {items.map((it) => {
          const label = pick(it.label, lang);
          return (
            <li key={it.key} data-flagged-key={it.key} className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-ink">
              <span>{t(`widgets.flagged.${it.reason}`, { label, value: it.text, min: it.min, max: it.max })}</span>
              <Button variant="ghost" size="sm" className="min-h-11" aria-label={t('widgets.flagged.remove', { label })} onClick={() => onClear(it.key)}>
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ---------------------------------------------------------------- analysis sets */

/**
 * Tick which analyses to use (Steiner, Tweed…). Switching one off only hides its fields: the values stay in the case.
 * It is settings, not data: small and quiet, and on a phone folded to one line ("Analyses: 2 of 4 on · Change").
 */
function SetChooser({ sets, selected, lang, onChange }: { sets: readonly AnalysisSet[]; selected: readonly string[]; lang: Lang; onChange: (next: string[]) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const phone = useMediaQuery(PHONE_QUERY);
  const [open, setOpen] = useState(false);
  const toggle = (setId: string) => onChange(selected.includes(setId) ? selected.filter((x) => x !== setId) : sets.map((s) => s.id).filter((x) => x === setId || selected.includes(x)));
  const folded = phone && !open;
  const ghost = 'inline-flex min-h-11 shrink-0 items-center rounded-lg px-2 text-[13px] font-semibold text-accent-text outline-none hover:bg-surface focus-visible:ring-[3px] focus-visible:ring-accent/50';
  return (
    <fieldset data-set-chooser className="rounded-xl bg-surface-2/60 px-3 py-2">
      <legend className="sr-only">{t('widgets.sets.title')}</legend>
      {folded ? (
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-[12.5px] text-ink-2">{t('widgets.sets.summary', { on: selected.length, total: sets.length })}</p>
          <button type="button" aria-expanded={false} className={ghost} onClick={() => setOpen(true)}>
            {t('widgets.sets.change')}
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span id={id} aria-hidden className="me-1 text-[12.5px] font-semibold text-ink-2">
              {t('widgets.sets.title')}
            </span>
            <div role="group" aria-label={t('widgets.sets.aria')} className="flex flex-wrap gap-1.5">
              {sets.map((s) => {
                const on = selected.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={on}
                    data-set={s.id}
                    onClick={() => toggle(s.id)}
                    className={cx(
                      'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] font-semibold outline-none transition-colors motion-reduce:transition-none pointer-coarse:min-h-11',
                      'focus-visible:ring-[3px] focus-visible:ring-accent/50',
                      on ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:bg-surface-2',
                    )}
                  >
                    {on && <Check className="size-3.5" strokeWidth={3} aria-hidden />}
                    {pick(s.label, lang)}
                  </button>
                );
              })}
            </div>
            {phone && (
              <button type="button" aria-expanded className={cx(ghost, 'ms-auto')} onClick={() => setOpen(false)}>
                {t('widgets.sets.done')}
              </button>
            )}
          </div>
          <p className="mt-1.5 text-[12px] leading-snug text-ink-3">{t('widgets.sets.hint')}</p>
        </>
      )}
    </fieldset>
  );
}

/* ---------------------------------------------------------------- one field, any kind */

const isPlainNumber = (f: Field): f is NumberField | ComputedField => f.kind === 'number' || (f.kind === 'computed' && !f.readOnly);
const currentOf = (f: SelectField, scope: Scope): string[] => {
  const raw = scope.data[f.key];
  return Array.isArray(raw) ? (raw as string[]) : typeof raw === 'string' ? [raw] : [];
};

/** The props of a number field, read from the scope (the same for a row of its own and for one number of a pair). */
function numberProps(f: NumberField | ComputedField, scope: Scope, lang: Lang): NumberProps {
  const raw = scope.data[f.key];
  const r = scope.results[f.key]!;
  return { f, r, lang, ctx: scope.ctx, own: typeof raw === 'number', value: typeof raw === 'number' ? raw : typeof r.value === 'number' ? r.value : undefined, onSet: (n) => scope.set(f.key, n) };
}

function FieldView({ f, scope, lang }: { f: Field; scope: Scope; lang: Lang }) {
  const r = scope.results[f.key];
  const raw = scope.data[f.key];
  if (!r || r.hidden) return null;
  switch (f.kind) {
    case 'number':
    case 'computed':
      if (f.kind === 'computed' && f.readOnly) return <ReadOnlyValue f={f} r={r} lang={lang} />;
      return <NumberInput {...numberProps(f, scope, lang)} />;
    case 'select':
      return <SelectChips f={f} r={r} current={currentOf(f, scope)} lang={lang} onSet={(v) => scope.set(f.key, f.multi ? v : v[0])} />;
    case 'proposal':
      return <ProposalControl f={f} r={r} lang={lang} stored={isStoredProposal(raw) ? raw : r.filled && typeof r.value === 'string' ? { value: r.value, decision: r.proposal?.decision ?? 'chosen' } : undefined} fromOlder={!isStoredProposal(raw) && r.filled} onSet={(v) => scope.set(f.key, v, v === undefined ? f.legacyKey : undefined)} />;
    case 'score':
      return <ScoreItems f={f} r={r} lang={lang} current={(raw as Record<string, boolean>) ?? {}} onSet={(v) => scope.set(f.key, v)} />;
    case 'toothPicker':
      return <TeethField f={f} r={r} lang={lang} current={Array.isArray(raw) ? (raw as string[]) : []} onSet={(v) => scope.set(f.key, v)} />;
    case 'text':
      return <TextInput f={f} lang={lang} value={typeof raw === 'string' ? raw : ''} onSet={(v) => scope.set(f.key, v)} />;
    case 'date':
    case 'time':
      return <DateInput f={f} lang={lang} value={typeof raw === 'string' ? raw : ''} onSet={(v) => scope.set(f.key, v)} />;
    case 'repeat':
      return <RepeatEditor f={f} lang={lang} list={Array.isArray(raw) ? (raw as Group[]) : []} groups={scope.groups[f.key] ?? []} parent={scope.data} ctx={scope.ctx} onList={(l) => scope.set(f.key, l)} />;
  }
}

/** The name of a pair: its `title` hint, else the part of the labels they share ("Molar relationship" of "Molar relationship — right" / "— left"). */
function pairTitle(fields: readonly Field[], lang: Lang): string {
  const hint = fields[0]?.layout?.title;
  if (hint) return pick(hint, lang);
  const heads = fields.map((f) => pick(f.label, lang).split(/ — |: /)[0]!.trim());
  return heads.every((h) => h === heads[0]) ? heads[0]! : pick(fields[0]!.label, lang);
}

/** Right / left (or upper / lower) choices with the same answers: ONE grid, the answers down the side, a column of round targets per side. */
function PairMatrix({ fields, scope, lang }: { fields: SelectField[]; scope: Scope; lang: Lang }) {
  const titleId = useId();
  const base = useId();
  const rows = fields[0]!.options.filter((o) => !o.retired).map((o) => ({ value: o.value, label: pick(o.label, lang), flag: o.tone === 'flag', normal: o.tone === 'normal' }));
  const rs = fields.map((f) => scope.results[f.key]);
  return (
    <OptionMatrix
      title={pairTitle(fields, lang)}
      titleId={titleId}
      rows={rows}
      tone={worstTone(rs)}
      // the patient's right stays on the viewer's left in a right-to-left page too, as on the tooth chart
      mirror={lang === 'ar' && fields.every((f) => f.layout?.side)}
      columns={fields.map((f, i) => ({
        key: f.key,
        caption: pick(f.layout!.caption!, lang),
        groupLabel: pick(f.label, lang),
        groupId: `${base}-${i}`,
        current: currentOf(f, scope)[0],
        status: rs[i]!.filled && rs[i]!.status !== 'none' ? <StatusPill r={rs[i]!} lang={lang} compact /> : null,
        abnormal: isAbnormal(rs[i]),
        onSet: (v) => scope.set(f.key, v),
      }))}
    />
  );
}

/** Numbers that are one thing (upper / lower crowding, systolic / diastolic): one name, one box each with a small caption. */
function PairNumbers({ fields, scope, lang }: { fields: (NumberField | ComputedField)[]; scope: Scope; lang: Lang }) {
  const titleId = useId();
  return (
    <PairRow title={<LabelText text={pairTitle(fields, lang)} />} titleId={titleId} count={fields.length} tone={worstTone(fields.map((f) => scope.results[f.key]))}>
      {fields.map((f) => (
        <NumberInput key={f.key} {...numberProps(f, scope, lang)} part={{ caption: pick(f.layout!.caption!, lang) }} />
      ))}
    </PairRow>
  );
}

/** One unit of the layout plan: a field on its own, or fields that read as one thing, each drawn the way that reads best. */
function UnitView({ u, scope, lang }: { u: LayoutUnit; scope: Scope; lang: Lang }) {
  const fs = u.fields;
  if (u.kind === 'single') return <FieldView f={fs[0]!} scope={scope} lang={lang} />;
  const [a, b] = fs;
  // a value with its side: one row, the small two-answer choice on the same line when it fits
  if (fs.length === 2 && a && b && isPlainNumber(a) && b.kind === 'select' && !b.multi && !b.derive && b.layout?.with === a.key && b.options.length === 2) {
    return <NumberInput {...numberProps(a, scope, lang)} side={<SideChoice f={b} current={currentOf(b, scope)} lang={lang} onSet={(v) => scope.set(b.key, v[0])} />} />;
  }
  // numbers with a caption each: one name, a box each
  const nums = fs.filter(isPlainNumber);
  if (nums.length === fs.length && fs.every((f) => f.layout?.caption)) return <PairNumbers fields={nums} scope={scope} lang={lang} />;
  // choices with the same answers: one matrix
  const sels = fs.filter((f): f is SelectField => f.kind === 'select' && !f.multi && !f.derive);
  if (sels.length === fs.length && fs.every((f) => f.layout?.caption)) {
    const sig = (f: SelectField) =>
      f.options
        .filter((o) => !o.retired)
        .map((o) => o.value)
        .join('|');
    const known = (f: SelectField) => currentOf(f, scope).every((v) => f.options.some((o) => o.value === v && !o.retired));
    if (sels.every((f) => sig(f) === sig(sels[0]!) && known(f)) && sels[0]!.options.every((o) => o.retired || pick(o.label, lang).length <= MATRIX_MAX_LABEL)) return <PairMatrix fields={sels} scope={scope} lang={lang} />;
  }
  return (
    <Unit>
      {fs.map((f) => (
        <FieldView key={f.key} f={f} scope={scope} lang={lang} />
      ))}
    </Unit>
  );
}

function FieldsGrid({ fields, scope, lang }: { fields: readonly Field[]; scope: Scope; lang: Lang }) {
  const review = useContext(ReviewContext);
  // fields that are hidden or in an analysis that is switched off take no place; the rest are grouped by their layout hints
  const shown = fields.filter((f) => {
    const r = scope.results[f.key];
    return !!r && !r.hidden;
  });
  // in the review only the rows that are outside the norm stay (a pair stays whole when one of its sides is outside); nothing is deleted
  const units = planUnits(shown).filter((u) => !review || u.fields.some((f) => f.kind === 'repeat' || isAbnormal(scope.results[f.key])));
  // one column of rows on every form: two columns of rows were tried and brought the crowding back (names wrapped to three lines in a 560 px column)
  return (
    <RowList>
      {units.map((u) => (
        <UnitView key={u.fields.map((f) => f.key).join('+')} u={u} scope={scope} lang={lang} />
      ))}
    </RowList>
  );
}

/** The running total of a section that is a run of points (yes / no scores, or the rows marked `scoreSum`), or `undefined` when it is not one. */
function sectionScore(sec: WidgetSchema['sections'][number], results: Record<string, FieldResult>): number | undefined {
  const scores = sec.fields.filter((f) => f.kind === 'score' || (sec.scoreSum && f.kind === 'computed'));
  if (!scores.length) return undefined;
  const nums = scores.map((f) => results[f.key]).filter((r): r is FieldResult => !!r && !r.hidden && r.filled && typeof r.value === 'number');
  return nums.length ? nums.reduce((n, r) => n + (r.value as number), 0) : undefined;
}

/** Goes to the next row of a section that is outside its norm: scrolls it to the middle, outlines it for a moment, and puts the keyboard focus on it. */
function jumpToNext(section: HTMLElement | null, memory: Record<string, number>, key: string): void {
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

/* ---------------------------------------------------------------- suggestions */

// The strip lives in its own file (the planned-treatment tooth chart uses it too); it is re-exported here for the forms that import it from this file.
import { SuggestionStrip } from './SuggestionStrip';
export { SuggestionStrip };

/* ---------------------------------------------------------------- the editor */

export function SchemaWidgetEditor({ def: standard, value, onChange, specialty }: WidgetEditorProps<unknown> & { def: WidgetSchema }) {
  const { t, i18n } = useTranslation();
  const lang = toLang(i18n.language);
  // The tool as this specialty's template shapes it (default sets, edited norms, hidden and own fields); the standard schema without one.
  const custom = useSpecialties((s) => s.custom);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const effective = useMemo(() => withLayoutHints(effectiveSchema(getSpecialty(specialty), standard)), [standard, specialty, custom]);
  // The patient (sex, age) and the other tools of the case, so norms and typed inputs can be worked out.
  const patient = useEditor((s) => s.c?.patient);
  const widgets = useEditor((s) => s.c?.widgets);
  // (read through this specialty's template, so a value taken from another tool follows the same norms as that tool's own form)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ctx = useMemo<ReadContext | undefined>(() => (patient ? readContextForSpecialty({ patient, widgets }, getSpecialty(specialty)) : undefined), [patient, widgets, specialty, custom]);
  const data = useMemo(() => parseWidgetData(effective, value), [effective, value]);
  // A field the template hides for new input but that holds a value is drawn; once drawn it stays for this editing session, so clearing its
  // value (backspace in the input) never makes the field disappear under the cursor.
  const kept = useRef(new Set<string>());
  for (const sec of effective.sections) for (const f of sec.fields) if (f.softHidden && data[f.key] !== undefined) kept.current.add(f.key);
  const keptKey = [...kept.current].join("|");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const def = useMemo(() => (kept.current.size ? keepShown(effective, kept.current) : effective), [effective, keptKey]);
  const reading = useMemo(() => interpret(def, data, ctx), [def, data, ctx]);
  const suggested = useMemo(() => suggestions(def, data, specialty, ctx), [def, data, specialty, ctx]);

  const scope: Scope = { data, results: reading.fields, groups: reading.groups, ctx, set: (key, v, alsoDrop) => onChange(withValue(data, key, v, alsoDrop)), clear: (key) => onChange(withoutFlagged(data, key)) };
  // "All | Outside the norm": a long tool can be reviewed by its problems only (a view, never saved in the case)
  const [review, setReview] = useState(false);
  const jumps = useRef<Record<string, number>>({});
  const numbers = def.sections.flatMap((s) => s.fields).filter((f) => (f.kind === 'number' || f.kind === 'computed') && reading.fields[f.key] && !reading.fields[f.key]!.hidden).length;
  const outside = reading.sections.reduce((n, s) => n + s.abnormal, 0);

  return (
    <ReviewContext.Provider value={review}>
    <div className="cc-form flex flex-col gap-5">
      {reading.headline && (
        <p className="text-[14px] font-bold text-ink" data-headline>
          <span className="me-2 text-[12.5px] font-semibold uppercase tracking-wide text-ink-3">{t('widgets.headline')}</span>
          {pick(reading.headline, lang)}
        </p>
      )}
      {reading.sets && <SetChooser sets={reading.sets.available} selected={reading.sets.selected} lang={lang} onChange={(next) => onChange({ ...data, _sets: next })} />}
      {numbers >= 8 && <ReviewSwitch review={review} onChange={setReview} allLabel={t('widgets.review.all')} outsideLabel={t('widgets.review.outside')} count={outside} aria={t('widgets.review.aria')} />}
      <GroupNotes notes={reading.notes} lang={lang} />
      <FlaggedNotice items={reading.flagged} onClear={scope.clear} lang={lang} />
      <SuggestionStrip suggested={suggested} dismissed={data._dismissed} onDismissed={(d) => onChange({ ...data, _dismissed: d })} specialty={specialty} />
      {def.sections.map((sec, si) => {
        const sum = reading.sections[si];
        const score = sectionScore(sec, reading.fields);
        // a section whose fields are all in analyses that are switched off is not shown
        if (!sum.total) return null;
        // in the review a section with nothing outside its norm is not drawn
        if (review && !sum.abnormal && !sec.fields.some((f) => f.kind === 'repeat')) return null;
        return (
          <section key={sec.id} aria-labelledby={`${def.id}-${sec.id}`} className="mt-4 flex flex-col gap-3">
            <SectionHead id={`${def.id}-${sec.id}`} title={pick(sec.title, lang)}>
              <CountChip>
                {t('widgets.filledCount', { filled: sum.filled, total: sum.total })}
                {sum.derived > 0 && <span data-derived-count> · {t('widgets.derivedCount', { count: sum.derived })}</span>}
              </CountChip>
              {score !== undefined && (
                <CountChip data-score-total>{t('widgets.scoreTotal', { count: score })}</CountChip>
              )}
              {sum.abnormal > 0 &&
                (review ? (
                  <CountChip tone="warn">{t('widgets.outsideNorm', { count: sum.abnormal })}</CountChip>
                ) : (
                  <JumpChip label={t('widgets.review.jump', { count: sum.abnormal })} onJump={(el) => jumpToNext(el, jumps.current, sec.id)}>
                    {t('widgets.outsideNorm', { count: sum.abnormal })}
                  </JumpChip>
                ))}
            </SectionHead>
            <FieldsGrid fields={sec.fields} scope={scope} lang={lang} />
          </section>
        );
      })}
      {review && !outside && (
        <p data-review-none className="rounded-xl bg-surface-2 px-3.5 py-3 text-[13px] text-ink-2">
          {t('widgets.review.none')}
        </p>
      )}
      {reading.normSet === 'custom' ? (
        <p className="text-[12.5px] leading-relaxed text-ink-3" data-norms-customised>
          {t('widgets.normsCustomised')}
        </p>
      ) : (
        def.standard && <p className="text-[12.5px] leading-relaxed text-ink-3">{t('widgets.standard', { name: pick(def.standard, lang) })}</p>
      )}
    </div>
    </ReviewContext.Provider>
  );
}

/** A registry component for one schema: the editor with its declaration bound in. */
export function schemaEditor(def: WidgetSchema) {
  function BoundSchemaEditor(props: WidgetEditorProps<unknown>) {
    return <SchemaWidgetEditor def={def} {...props} />;
  }
  BoundSchemaEditor.displayName = `SchemaEditor(${def.id})`;
  return BoundSchemaEditor;
}
