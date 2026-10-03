/**
 * The form of any schema-declared clinical widget: numeric readings with a live status pill and the norm as helper text,
 * option chips, yes/no scores, a tooth picker and short text, grouped in sections. Readings that suggest something for the
 * case (a problem-list chip, a plan chip, a key finding) appear in a "Suggested for this case" strip; tapping one adds it
 * to the case once, in a single editor update (so Undo takes it back).
 *
 * Everything the dentist types goes through `onChange`, so it is part of the case's undo history and autosave.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Check, Flag, Info, Plus, Trash2, X } from 'lucide-react';
import { useEditor, useSpecialties, getSpecialty } from '@/app/stores';
import { Button, Checkbox, Input, cx } from '@/ui/primitives';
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
  type Suggested,
  type ScoreField,
  type SelectField,
  type StoredProposal,
  type TextField,
  type ToothPickerField,
  type WidgetSchema,
} from './schema';
import { effectiveSchema } from './effective';
import { keepShown } from './customSchema';
import { readContextFor } from './registry';
import { applySuggestion, placementOf } from './suggest';
import { StaleProposalNotice } from './StaleProposalNotice';
import { ToothGrid } from './teeth/ToothGrid';
import { compareFdi, dentitionNeeded, toothName, toothText } from './teeth/numbering';
import { useNumberingPreference } from './ToothChart';

const toLang = (l: string): Lang => (l.startsWith('ar') ? 'ar' : 'en');

/** Keeps a number reading left-to-right inside Arabic text (Unicode isolate: LRI … PDI). */
const isolate = (s: string) => String.fromCharCode(0x2066) + s + String.fromCharCode(0x2069);

/** Status pill: icon + word, so it never relies on colour alone. */
function StatusPill({ r, lang, label }: { r: FieldResult; lang: Lang; label?: string }) {
  if (r.status === 'none') return null;
  const marked = r.severity === 'marked';
  const tone = r.status === 'normal' ? 'bg-ok-soft text-ok' : marked ? 'bg-danger-soft text-danger' : 'bg-warn-soft text-warn';
  // A number that is outside its norm AND flagged by a rule still says which way it is off.
  const shown = r.status === 'flag' && r.direction ? r.direction : r.status;
  const Icon = shown === 'normal' ? Check : shown === 'high' ? ArrowUp : shown === 'low' ? ArrowDown : Flag;
  const word = pick(STATUS_WORDS[shown], lang);
  return (
    <span data-status={r.status} className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-bold', tone)}>
      <Icon className="size-3.5" aria-hidden />
      <span>{label ?? word}</span>
    </span>
  );
}

/* ---------------------------------------------------------------- number */

function NumberInput({ f, r, value, own, lang, ctx, onSet }: { f: NumberField | ComputedField; r: FieldResult; value: number | undefined; own: boolean; lang: Lang; ctx?: ReadContext; onSet: (n: number | undefined) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const decimals = f.decimals ?? 1;
  const show = (n: number | undefined) => (n === undefined ? '' : String(Math.round(n * 1000) / 1000));
  const [text, setText] = useState(show(own ? value : undefined));
  const [bad, setBad] = useState(false);
  const focused = useRef(false);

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
    const n = parseNumber(raw);
    if (n === undefined) {
      // "-" and "3." are still on their way to being a number: no complaint until the field is left.
      setBad(!/^[-+−]?\d*[.,٫]?\d*$/.test(raw.trim()));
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
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="flex items-baseline justify-between gap-2 text-[13px] font-semibold text-ink-2">
        <span>{pick(f.label, lang)}</span>
        {r.derived && <span className="rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] font-bold text-ink-3">{t('widgets.calculated')}</span>}
      </label>
      <div dir="ltr" className="relative">
        <Input
          id={id}
          value={text}
          inputMode="decimal"
          autoComplete="off"
          dir="ltr"
          placeholder={calc}
          aria-invalid={bad || undefined}
          aria-describedby={`${id}-help`}
          onFocus={() => (focused.current = true)}
          onBlur={() => {
            focused.current = false;
            setText(show(own ? value : undefined));
            setBad(false);
          }}
          onChange={(e) => change(e.target.value)}
          className={cx('pe-14 text-start tabular-nums', calc && 'placeholder:italic placeholder:text-ink-2', bad && 'border-danger focus:border-danger focus:ring-danger/20')}
        />
        {f.unit && <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-[13px] font-semibold text-ink-3">{localUnit(f.unit, lang)}</span>}
      </div>
      <div id={`${id}-help`} className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1">
        {bad ? (
          <span role="alert" className="text-[12.5px] font-semibold text-danger">
            {t('widgets.outOfRange', { min: f.min, max: f.max })}
          </span>
        ) : (
          <>
            <StatusPill r={r} lang={lang} />
            {/* the numbers stay left-to-right inside Arabic text (isolated with LRI … PDI) */}
            {fn.text && <span className="text-[12.5px] text-ink-3">{t('widgets.norm', { value: isolate(fn.text) })}</span>}
            <NormBasis basis={fn.basis} label={fn.label} lang={lang} />
          </>
        )}
      </div>
      {!bad && r.interpretation && <p className="text-[13px] font-semibold text-ink">{pick(r.interpretation, lang)}</p>}
      {!bad && <Needs missing={r.missing} />}
    </div>
  );
}

/** Which norm a sex / age lookup used: who it is for, or that the general norm stands in. */
function NormBasis({ basis, label, lang }: { basis: 'matched' | 'general' | undefined; label: FieldResult['normLabel']; lang: Lang }) {
  const { t } = useTranslation();
  if (basis === 'general')
    return (
      <span data-norm-basis="general" title={t('widgets.generalNormHint')} className="rounded-md bg-surface-2 px-1.5 py-0.5 text-[11.5px] font-semibold text-ink-3">
        {t('widgets.generalNorm')}
      </span>
    );
  if (basis === 'matched' && label)
    return (
      <span data-norm-basis="matched" className="text-[12.5px] font-semibold text-ink-3">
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
    <p data-needs className="text-[12.5px] text-ink-3">
      {t('widgets.needs', { items: missing.map((m) => pick(m, lang)).join(lang === 'ar' ? '، ' : ', ') })}
    </p>
  );
}

/* ---------------------------------------------------------------- select */

function SelectChips({ f, r, current, lang, onSet }: { f: SelectField; r: FieldResult; current: string[]; lang: Lang; onSet: (v: string[]) => void }) {
  const id = useId();
  const toggle = (v: string) => {
    if (f.multi) onSet(current.includes(v) ? current.filter((x) => x !== v) : [...current, v]);
    else onSet(current[0] === v ? [] : [v]);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="text-[13px] font-semibold text-ink-2">
        {pick(f.label, lang)}
      </span>
      <div role={f.multi ? 'group' : 'radiogroup'} aria-labelledby={id} className="flex flex-wrap gap-1.5">
        {/* a choice the dentist retired is not offered for new answers, but a case that holds it still shows it */}
        {f.options.filter((o) => !o.retired || current.includes(o.value)).map((o) => {
          const on = current.includes(o.value);
          const flag = o.tone === 'flag';
          return (
            <button
              key={o.value}
              type="button"
              role={f.multi ? undefined : 'radio'}
              aria-checked={f.multi ? undefined : on}
              aria-pressed={f.multi ? on : undefined}
              onClick={() => toggle(o.value)}
              className={cx(
                'min-h-9 rounded-full border px-3 text-[13px] font-semibold outline-none transition-colors pointer-coarse:min-h-11',
                'focus-visible:ring-[3px] focus-visible:ring-accent/50',
                on ? (flag ? 'border-danger bg-danger-soft text-danger' : 'border-accent bg-accent-soft text-accent-text') : 'border-line bg-surface text-ink hover:bg-surface-2',
              )}
            >
              {pick(o.label, lang)}
            </button>
          );
        })}
      </div>
      {r.filled && r.status !== 'none' && (
        <div className="flex min-h-6 items-center">
          <StatusPill r={r} lang={lang} />
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- score */

function ScoreItems({ f, r, current, lang, onSet }: { f: ScoreField; r: FieldResult; current: Record<string, boolean>; lang: Lang; onSet: (v: Record<string, boolean>) => void }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-[13px] font-semibold text-ink-2">{pick(f.label, lang)}</legend>
      {f.items.map((it) => (
        <Checkbox key={it.key} checked={!!current[it.key]} onChange={(on) => onSet({ ...current, [it.key]: on })}>
          {pick(it.label, lang)}
        </Checkbox>
      ))}
      {r.filled && (
        <div className="flex items-center gap-2">
          <StatusPill r={r} lang={lang} />
          {r.interpretation && <span className="text-[13px] font-semibold text-ink">{pick(r.interpretation, lang)}</span>}
        </div>
      )}
    </fieldset>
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
    <div className="flex flex-col gap-1.5">
      <span id={id} className="text-[13px] font-semibold text-ink-2">
        {pick(f.label, lang)}
      </span>
      <div className="flex flex-wrap items-center gap-1.5" aria-labelledby={id}>
        {current.map((fdi) => (
          <span key={fdi} className="inline-flex min-h-9 items-center rounded-full border border-line bg-surface-2 px-3 text-[13px] font-bold tabular-nums text-ink" title={toothName(fdi, lang)}>
            {toothText(fdi, pref)}
          </span>
        ))}
        <Button variant="secondary" size="sm" icon={<Plus className="size-4" />} onClick={openPicker}>
          {current.length ? t('widgets.pickTeeth.edit') : t('widgets.pickTeeth.choose')}
        </Button>
      </div>
      {r.filled && (
        <div className="flex min-h-6 flex-wrap items-center gap-2">
          <StatusPill r={r} lang={lang} />
          {r.interpretation && <span className="text-[13px] font-semibold text-ink">{pick(r.interpretation, lang)}</span>}
        </div>
      )}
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
        <div dir="ltr" className="scroll-thin overflow-x-auto rounded-xl border border-line bg-surface-2 p-2">
          <div className="mx-auto min-w-[736px] max-w-[1000px]">
            <ToothGrid
              dentition={dentition === 'permanent' ? 'permanent' : 'mixed'}
              system={pref}
              selected={draft}
              pressable
              label={label}
              onPick={pickTooth}
              groupLabels={{ upper: t('widgets.teeth.upperTeeth'), lower: t('widgets.teeth.lowerTeeth') }}
            />
          </div>
        </div>
      </Dialog>
    </div>
  );
}

/* ---------------------------------------------------------------- text */

function TextInput({ f, value, lang, onSet }: { f: TextField; value: string; lang: Lang; onSet: (v: string) => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-semibold text-ink-2">
        {pick(f.label, lang)}
      </label>
      <Input id={id} value={value} maxLength={f.maxLength ?? 80} list={f.suggestions?.length ? `${id}-list` : undefined} autoComplete="off" onChange={(e) => onSet(e.target.value)} />
      {f.suggestions?.length ? (
        <datalist id={`${id}-list`}>
          {f.suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------------------- date and time (the browser's own pickers) */

function DateInput({ f, value, lang, onSet }: { f: DateField; value: string; lang: Lang; onSet: (v: string | undefined) => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5" data-date={f.key}>
      <label htmlFor={id} className="text-[13px] font-semibold text-ink-2">
        {pick(f.label, lang)}
      </label>
      <Input id={id} type={f.kind === 'time' ? 'time' : 'date'} dir="ltr" value={value} min={f.min} max={f.max} autoComplete="off" className="text-start tabular-nums" onChange={(e) => onSet(e.target.value || undefined)} />
    </div>
  );
}

/* ---------------------------------------------------------------- calculated line (never typed) */

function ReadOnlyValue({ f, r, lang }: { f: ComputedField; r: FieldResult; lang: Lang }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5" data-readonly={f.key}>
      <span id={id} className="text-[13px] font-semibold text-ink-2">
        {pick(f.label, lang)}
      </span>
      <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] border border-dashed border-line bg-surface-2 px-3.5 py-1.5" aria-labelledby={id} role="group">
        {r.filled ? (
          <>
            <output dir="ltr" className="text-[15px] font-bold tabular-nums text-ink">
              {r.display.en}
            </output>
            <StatusPill r={r} lang={lang} />
          </>
        ) : (
          <span className="text-[13px] text-ink-3">{t('widgets.repeat.waiting')}</span>
        )}
        {r.normText && r.filled && <span className="text-[12.5px] text-ink-3">{t('widgets.norm', { value: isolate(normTextOf(r, lang)) })}</span>}
        {r.filled && <NormBasis basis={r.normBasis} label={r.normLabel} lang={lang} />}
      </div>
      {r.interpretation && <p className="text-[13px] font-semibold text-ink">{pick(r.interpretation, lang)}</p>}
      <Needs missing={r.missing} />
    </div>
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
    <section aria-labelledby={titleId} className="flex flex-col gap-3 sm:col-span-2 xl:col-span-3">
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
          <article key={g.id} data-group={g.id} aria-label={heading} className="flex flex-col gap-3 rounded-xl border border-line bg-surface-2/50 p-3 sm:p-4">
            <header className="flex items-center justify-between gap-2">
              <h6 className="text-[14px] font-bold text-ink">{heading}</h6>
              <div className="flex items-center gap-0.5">
                <Button variant="ghost" size="sm" className="!px-2" aria-label={t('widgets.repeat.moveUp', { item: heading })} disabled={i === 0} onClick={() => onList(moveGroup(list, g.id, -1))}>
                  <ArrowUp className="size-4" aria-hidden />
                </Button>
                <Button variant="ghost" size="sm" className="!px-2" aria-label={t('widgets.repeat.moveDown', { item: heading })} disabled={i === list.length - 1} onClick={() => onList(moveGroup(list, g.id, 1))}>
                  <ArrowDown className="size-4" aria-hidden />
                </Button>
                <Button variant="ghost" size="sm" className="!px-2" aria-label={t('widgets.repeat.remove', { item: heading })} onClick={() => remove(g, heading)}>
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
    <div className="flex flex-col gap-1.5 sm:col-span-2 xl:col-span-3" data-proposal={f.key}>
      <span id={id} className="text-[13px] font-semibold text-ink-2">
        {pick(f.label, lang)}
      </span>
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
        <div data-proposal-suggestion className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-accent/30 bg-accent-soft/40 px-3 py-2">
          <p className="min-w-0 flex-1 text-[13px] text-ink">{t('widgets.proposal.suggested', { value: pick(suggestion.label, lang), reason: pick(suggestion.reason, lang) })}</p>
          {stored?.value !== suggestion.value && (
            <Button variant="secondary" size="sm" className="min-h-11" icon={<Check className="size-4" />} onClick={() => choose(suggestion.value, 'accepted')}>
              {t('widgets.proposal.accept', { value: pick(suggestion.label, lang) })}
            </Button>
          )}
        </div>
      )}
      {!suggestion && r.missing?.length ? (
        <p data-needs className="text-[12.5px] text-ink-3">
          {t('widgets.proposal.needs', { items: r.missing.map((m) => pick(m, lang)).join(sep) })}
        </p>
      ) : null}
      {!suggestion && !r.missing?.length && !stored && <p className="text-[12.5px] text-ink-3">{t('widgets.proposal.none')}</p>}
      <div role="radiogroup" aria-labelledby={id} className="flex flex-wrap gap-1.5">
        {f.options.map((o) => {
          const on = stored?.value === o.value;
          const flag = o.tone === 'flag';
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => choose(o.value, 'picked')}
              className={cx(
                'min-h-9 rounded-full border px-3 text-[13px] font-semibold outline-none transition-colors pointer-coarse:min-h-11',
                'focus-visible:ring-[3px] focus-visible:ring-accent/50',
                on ? (flag ? 'border-danger bg-danger-soft text-danger' : 'border-accent bg-accent-soft text-accent-text') : 'border-line bg-surface text-ink hover:bg-surface-2',
              )}
            >
              {pick(o.label, lang)}
            </button>
          );
        })}
      </div>
      {stored && (
        <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-3" data-decision={stored.decision}>
          {r.status !== 'none' && <StatusPill r={r} lang={lang} />}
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

/** Tick which analyses to use (Steiner, Tweed…). Switching one off only hides its fields: the values stay in the case. */
function SetChooser({ sets, selected, lang, onChange }: { sets: readonly AnalysisSet[]; selected: readonly string[]; lang: Lang; onChange: (next: string[]) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const toggle = (setId: string) => onChange(selected.includes(setId) ? selected.filter((x) => x !== setId) : sets.map((s) => s.id).filter((x) => x === setId || selected.includes(x)));
  return (
    <fieldset data-set-chooser className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface-2/50 px-3 py-3">
      <legend id={id} className="px-1 text-[13.5px] font-bold text-ink">
        {t('widgets.sets.title')}
      </legend>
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
                'inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold outline-none transition-colors pointer-coarse:min-h-11',
                'focus-visible:ring-[3px] focus-visible:ring-accent/50',
                on ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink hover:bg-surface-2',
              )}
            >
              {on && <Check className="size-3.5" aria-hidden />}
              {pick(s.label, lang)}
            </button>
          );
        })}
      </div>
      <p className="text-[12.5px] text-ink-3">{t('widgets.sets.hint')}</p>
    </fieldset>
  );
}

/* ---------------------------------------------------------------- one field, any kind */

function FieldView({ f, scope, lang }: { f: Field; scope: Scope; lang: Lang }) {
  const r = scope.results[f.key];
  const raw = scope.data[f.key];
  if (!r || r.hidden) return null;
  switch (f.kind) {
    case 'number':
    case 'computed':
      if (f.kind === 'computed' && f.readOnly) return <ReadOnlyValue f={f} r={r} lang={lang} />;
      return <NumberInput f={f} r={r} lang={lang} ctx={scope.ctx} own={typeof raw === 'number'} value={typeof raw === 'number' ? raw : typeof r.value === 'number' ? r.value : undefined} onSet={(n) => scope.set(f.key, n)} />;
    case 'select': {
      const current = Array.isArray(raw) ? (raw as string[]) : typeof raw === 'string' ? [raw] : [];
      return <SelectChips f={f} r={r} current={current} lang={lang} onSet={(v) => scope.set(f.key, f.multi ? v : v[0])} />;
    }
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

function FieldsGrid({ fields, scope, lang }: { fields: readonly Field[]; scope: Scope; lang: Lang }) {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
      {fields.map((f) => (
        <FieldView key={f.key} f={f} scope={scope} lang={lang} />
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- suggestions */

export function SuggestionStrip({ suggested, dismissed: dismissedList, onDismissed, specialty }: { suggested: Suggested[]; dismissed: readonly string[] | undefined; onDismissed: (next: string[]) => void; specialty: string }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c);
  const [showDismissed, setShowDismissed] = useState(false);
  const titleId = useId(); // several tool cards can be on the page at once: an id of their own
  const sp = getSpecialty(specialty);
  const dismissed = useMemo(() => new Set(dismissedList ?? []), [dismissedList]);

  const items = useMemo(() => {
    if (!c) return [];
    return suggested
      .map((s) => ({ s, p: placementOf(c, sp, s) }))
      .filter((x): x is { s: (typeof x)['s']; p: NonNullable<(typeof x)['p']> } => !!x.p);
    // `sp` comes from the store by id: it only changes with the owner's content, which also changes `c`'s renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c, suggested, specialty]);

  const open = items.filter((x) => !dismissed.has(x.s.id));
  const hiddenCount = items.length - open.length;
  const shown = showDismissed ? items : open;
  if (!shown.length && !hiddenCount) return null;

  const where = (p: NonNullable<(typeof items)[number]['p']>) =>
    p.kind === 'findings' ? t('widgets.suggested.findings') : p.kind === 'problem' ? t('widgets.suggested.problem', { column: p.where }) : t('widgets.suggested.plan', { row: p.where });

  const add = (x: (typeof items)[number]) => {
    const placeNow = c ? placementOf(c, sp, x.s) : null;
    if (!placeNow || !applySuggestion(placeNow, x.s)) return;
    toast(t('widgets.suggested.addedToast', { text: x.s.text, where: where(x.p) }), {
      tone: 'ok',
      action: { label: t('widgets.suggested.undo'), run: () => useEditor.getState().undo() },
    });
  };
  const dismiss = (id: string) => onDismissed([...dismissed, id]);

  return (
    <section aria-labelledby={titleId} data-suggestions className="rounded-xl border border-accent/30 bg-accent-soft/40 p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 id={titleId} className="text-[14px] font-bold text-ink">
          {t('widgets.suggested.title')}
        </h4>
        {hiddenCount > 0 && (
          <button type="button" className="min-h-6 text-[12.5px] font-semibold text-accent-text underline-offset-2 hover:underline pointer-coarse:min-h-11" onClick={() => setShowDismissed((v) => !v)}>
            {showDismissed ? t('widgets.suggested.hideDismissed') : t('widgets.suggested.showDismissed', { count: hiddenCount })}
          </button>
        )}
      </div>
      <p className="mt-0.5 text-[12.5px] text-ink-3">{t('widgets.suggested.hint')}</p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {shown.map((x) => {
          const isDismissed = dismissed.has(x.s.id);
          return (
            <li key={x.s.id} className={cx('flex items-stretch overflow-hidden rounded-xl border', x.p.present ? 'border-ok/40 bg-ok-soft' : 'border-line bg-surface', isDismissed && 'opacity-60')}>
              <button
                type="button"
                disabled={x.p.present}
                aria-label={x.p.present ? t('widgets.suggested.addedAria', { text: x.s.text, where: where(x.p) }) : t('widgets.suggested.addAria', { text: x.s.text, where: where(x.p) })}
                onClick={() => (isDismissed ? onDismissed([...dismissed].filter((d) => d !== x.s.id)) : add(x))}
                className={cx(
                  'flex min-h-11 flex-col items-start justify-center px-3 py-1 text-start outline-none transition-colors',
                  'focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-accent/50',
                  x.p.present ? 'cursor-default' : 'hover:bg-surface-2',
                )}
              >
                <span className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
                  {x.p.present ? <Check className="size-4 text-ok" aria-hidden /> : <Plus className="size-4 text-accent-text" aria-hidden />}
                  {x.s.text}
                </span>
                <span className="text-[11.5px] text-ink-3">{x.p.present ? t('widgets.suggested.added') : isDismissed ? t('widgets.suggested.restore') : where(x.p)}</span>
              </button>
              {!x.p.present && !isDismissed && (
                <button
                  type="button"
                  aria-label={t('widgets.suggested.dismiss', { text: x.s.text })}
                  onClick={() => dismiss(x.s.id)}
                  className="grid w-9 place-items-center border-s border-line text-ink-3 outline-none hover:bg-surface-2 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-accent/50 pointer-coarse:w-11"
                >
                  <X className="size-4" aria-hidden />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ---------------------------------------------------------------- the editor */

export function SchemaWidgetEditor({ def: standard, value, onChange, specialty }: WidgetEditorProps<unknown> & { def: WidgetSchema }) {
  const { t, i18n } = useTranslation();
  const lang = toLang(i18n.language);
  // The tool as this specialty's template shapes it (default sets, edited norms, hidden and own fields); the standard schema without one.
  const custom = useSpecialties((s) => s.custom);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const effective = useMemo(() => effectiveSchema(getSpecialty(specialty), standard), [standard, specialty, custom]);
  // The patient (sex, age) and the other tools of the case, so norms and typed inputs can be worked out.
  const patient = useEditor((s) => s.c?.patient);
  const widgets = useEditor((s) => s.c?.widgets);
  const ctx = useMemo<ReadContext | undefined>(() => (patient ? readContextFor({ patient, widgets }) : undefined), [patient, widgets]);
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

  return (
    <div className="flex flex-col gap-5">
      {reading.headline && (
        <p className="text-[14px] font-bold text-ink" data-headline>
          <span className="me-2 text-[12.5px] font-semibold uppercase tracking-wide text-ink-3">{t('widgets.headline')}</span>
          {pick(reading.headline, lang)}
        </p>
      )}
      {reading.sets && <SetChooser sets={reading.sets.available} selected={reading.sets.selected} lang={lang} onChange={(next) => onChange({ ...data, _sets: next })} />}
      <GroupNotes notes={reading.notes} lang={lang} />
      <FlaggedNotice items={reading.flagged} onClear={scope.clear} lang={lang} />
      <SuggestionStrip suggested={suggested} dismissed={data._dismissed} onDismissed={(d) => onChange({ ...data, _dismissed: d })} specialty={specialty} />
      {def.sections.map((sec, si) => {
        const sum = reading.sections[si];
        // a section whose fields are all in analyses that are switched off is not shown
        if (!sum.total) return null;
        return (
          <section key={sec.id} aria-labelledby={`${def.id}-${sec.id}`} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-line pb-1.5">
              <h4 id={`${def.id}-${sec.id}`} className="text-[14px] font-bold text-ink">
                {pick(sec.title, lang)}
              </h4>
              <p className="text-[12.5px] text-ink-3">
                {t('widgets.filledCount', { filled: sum.filled, total: sum.total })}
                {sum.abnormal > 0 && <span className="font-semibold text-warn"> · {t('widgets.outsideNorm', { count: sum.abnormal })}</span>}
              </p>
            </div>
            <FieldsGrid fields={sec.fields} scope={scope} lang={lang} />
          </section>
        );
      })}
      {reading.normSet === 'custom' ? (
        <p className="text-[12.5px] leading-relaxed text-ink-3" data-norms-customised>
          {t('widgets.normsCustomised')}
        </p>
      ) : (
        def.standard && <p className="text-[12.5px] leading-relaxed text-ink-3">{t('widgets.standard', { name: pick(def.standard, lang) })}</p>
      )}
    </div>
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
