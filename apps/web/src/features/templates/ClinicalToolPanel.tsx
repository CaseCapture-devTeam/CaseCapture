import { useCallback, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Button, IconButton, Input, Switch, Badge, cx } from '@/ui/primitives';
import { Callout } from '@/features/admin/ui/States';
import {
  OWN_FIELD_LIMIT,
  OWN_LABEL_MAX,
  OWN_OPTIONS_MAX,
  OWN_OPTION_MAX,
  OWN_UNIT_MAX,
  toolSetting,
  type ClinicalConfig,
  type FieldEdit,
  type LimitEdit,
  type NormEdit,
  type OwnField,
} from '@/features/specialties/widgets/clinicalConfig';
import { editableFields, hideableFields, isStandardNorm, type EditableField } from '@/features/specialties/widgets/customSchema';
import { ensureTools, toolOf } from '@/features/specialties/widgets/registry';
import { activeSetIds, pick, round, type Lang, type WidgetSchema } from '@/features/specialties/widgets/schema';
import type { ClinicalTool } from '@/features/specialties/widgets/tool';
import { ClinicalNumInput } from './ClinicalNumInput';
import { addOwnField, moveOwnField, newOwnId, removeOwnField, resetField, resetNorms, setBandLimits, setDefaultSets, setExport, setHidden, setNorm, updateOwnField, type ClinicalIssue } from './clinicalOps';

type Change = (fn: (cfg: ClinicalConfig) => ClinicalConfig) => void;

/** Loads one tool (the tools are separate chunks, fetched on demand) so its fields can be listed. */
function useTool(id: string) {
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; tool?: ClinicalTool }>(() => {
    const tool = toolOf(id);
    return tool ? { status: 'ready', tool } : { status: 'loading' };
  });
  const load = useCallback(() => {
    setState({ status: 'loading' });
    ensureTools([id]).then(
      () => {
        const tool = toolOf(id);
        setState(tool ? { status: 'ready', tool } : { status: 'error' });
      },
      () => setState({ status: 'error' }),
    );
  }, [id]);
  useEffect(() => {
    if (!toolOf(id)) load();
  }, [id, load]);
  return { ...state, retry: load };
}

const issueAt = (issues: readonly ClinicalIssue[], path: string) => issues.find((i) => i.path === path);

function SubTitle({ id, title, hint, aside }: { id: string; title: string; hint?: string; aside?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
      <div className="min-w-0 flex-1 basis-60">
        <h4 id={id} className="text-[14px] font-bold text-ink">
          {title}
        </h4>
        {hint && <p className="mt-0.5 max-w-[68ch] text-[12.5px] leading-relaxed text-ink-3">{hint}</p>}
      </div>
      {aside}
    </div>
  );
}

/* ---------------------------------------------------------------- normal values */

const LIMIT_SIGN = { lt: '<', lte: '≤', gt: '>', gte: '≥' } as const;
const LIMIT_KEYS = ['gt', 'gte', 'lt', 'lte'] as const;

function limitText(limits: LimitEdit, unit: string | undefined): string {
  return LIMIT_KEYS.filter((k) => limits[k] !== undefined)
    .map((k) => `${LIMIT_SIGN[k]} ${limits[k]}${unit ? (unit === '°' || unit === '%' ? unit : ` ${unit}`) : ''}`)
    .join(', ');
}

function NormRow({ tool, field, edit, issues, lang, onNorm, onBand, onReset }: { tool: string; field: EditableField; edit: FieldEdit | undefined; issues: readonly ClinicalIssue[]; lang: Lang; onNorm: (n: NormEdit | undefined) => void; onBand: (index: number, l: LimitEdit | undefined) => void; onReset: () => void }) {
  const { t } = useTranslation();
  const name = pick(field.label, lang);
  const std = field.norm;
  const cur = edit?.norm ?? std;
  const edited = !!edit && (edit.norm !== undefined || Object.keys(edit.bands ?? {}).length > 0);
  const normIssue = issueAt(issues, `clinical.${tool}.norm.${field.key}`);
  const normError = normIssue ? t(`specialtyTemplates.clinical.issue.${normIssue.code}`) : undefined;
  const commit = (next: NormEdit) => onNorm(std && isStandardNorm(std, next) ? undefined : next);
  const unit = field.unit;

  return (
    <li data-norm-field={field.key} className={cx('rounded-xl border px-3.5 py-3', edited ? 'border-accent/40 bg-accent-soft/30' : 'border-line')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 basis-48 text-[13.5px] font-semibold text-ink">
          {name}
          {edited && (
            <Badge tone="accent" className="ms-2 align-middle">
              {t('specialtyTemplates.clinical.panel.edited')}
            </Badge>
          )}
        </p>
        {edited && (
          <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" aria-hidden />} aria-label={t('specialtyTemplates.clinical.panel.resetField', { name })} onClick={onReset} className="min-h-11 sm:min-h-8">
            {t('specialtyTemplates.reset')}
          </Button>
        )}
      </div>

      {std && cur && 'mean' in std && 'mean' in cur && (
        <div className="mt-2 grid grid-cols-2 gap-3 sm:max-w-md">
          <ClinicalNumInput
            label={t('specialtyTemplates.clinical.panel.mean')}
            ariaLabel={`${name}: ${t('specialtyTemplates.clinical.panel.mean')}`}
            value={cur.mean}
            unit={unit}
            hint={t('specialtyTemplates.clinical.panel.standardValue', { value: round(std.mean, field.decimals) })}
            error={normError}
            onCommit={(v) => commit({ mean: v, sd: cur.sd })}
          />
          <ClinicalNumInput
            label={t('specialtyTemplates.clinical.panel.spread')}
            ariaLabel={`${name}: ${t('specialtyTemplates.clinical.panel.spread')}`}
            value={cur.sd}
            unit={unit}
            hint={t('specialtyTemplates.clinical.panel.standardValue', { value: round(std.sd, field.decimals) })}
            error={normError && /spread|above zero|الانحراف/.test(normError) ? normError : undefined}
            onCommit={(v) => commit({ mean: cur.mean, sd: v })}
          />
        </div>
      )}
      {std && cur && 'low' in std && 'low' in cur && (
        <div className="mt-2 grid grid-cols-2 gap-3 sm:max-w-md">
          <ClinicalNumInput
            label={t('specialtyTemplates.clinical.panel.low')}
            ariaLabel={`${name}: ${t('specialtyTemplates.clinical.panel.low')}`}
            value={cur.low}
            unit={unit}
            hint={t('specialtyTemplates.clinical.panel.standardValue', { value: round(std.low, field.decimals) })}
            error={normError}
            onCommit={(v) => commit({ low: v, high: cur.high })}
          />
          <ClinicalNumInput
            label={t('specialtyTemplates.clinical.panel.high')}
            ariaLabel={`${name}: ${t('specialtyTemplates.clinical.panel.high')}`}
            value={cur.high}
            unit={unit}
            hint={t('specialtyTemplates.clinical.panel.standardValue', { value: round(std.high, field.decimals) })}
            onCommit={(v) => commit({ low: cur.low, high: v })}
          />
        </div>
      )}
      {field.tableNorm && <p className="mt-1.5 text-[12.5px] text-ink-3">{t('specialtyTemplates.clinical.panel.tableNorm')}</p>}

      {field.bands.length > 0 && (
        <div className="mt-3">
          <p className="text-[12.5px] font-semibold text-ink-2">{t('specialtyTemplates.clinical.panel.limits')}</p>
          <ul className="mt-1.5 flex flex-col gap-2.5">
            {field.bands.map((b) => {
              const mine = edit?.bands?.[String(b.index)];
              const now: LimitEdit = { ...b.limits, ...(mine ?? {}) };
              const bandIssue = issueAt(issues, `clinical.${tool}.band.${field.key}.${b.index}`);
              const err = bandIssue ? t(`specialtyTemplates.clinical.issue.${bandIssue.code}`) : undefined;
              return (
                <li key={b.index} data-band={b.index} className="rounded-lg bg-surface-2/60 p-2.5">
                  <p className="text-[12.5px] text-ink-2">{pick(b.label, lang)}</p>
                  <div className="mt-1.5 grid grid-cols-2 gap-3 sm:max-w-md">
                    {LIMIT_KEYS.filter((k) => b.limits[k] !== undefined).map((k) => (
                      <ClinicalNumInput
                        key={k}
                        label={`${t(`specialtyTemplates.clinical.panel.${k}`)} (${LIMIT_SIGN[k]})`}
                        ariaLabel={`${name}, ${pick(b.label, lang)}: ${t(`specialtyTemplates.clinical.panel.${k}`)}`}
                        value={now[k]!}
                        unit={unit}
                        hint={t('specialtyTemplates.clinical.panel.standardLimit', { value: limitText({ [k]: b.limits[k] }, undefined) })}
                        error={err}
                        onCommit={(v) => {
                          const next: LimitEdit = { ...now, [k]: v };
                          const same = LIMIT_KEYS.every((key) => next[key] === b.limits[key]);
                          onBand(b.index, same ? undefined : next);
                        }}
                      />
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </li>
  );
}

function NormsSection({ tool, schema, cfg, change, issues, lang }: { tool: string; schema: WidgetSchema; cfg: ClinicalConfig; change: Change; issues: readonly ClinicalIssue[]; lang: Lang }) {
  const { t } = useTranslation();
  const titleId = useId();
  const fields = editableFields(schema);
  const edits = toolSetting(cfg, tool)?.edits ?? {};
  const anyEdit = Object.keys(edits).length > 0;
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <SubTitle
        id={titleId}
        title={t('specialtyTemplates.clinical.panel.normalValues')}
        hint={t('specialtyTemplates.clinical.panel.normsHint')}
        aside={
          anyEdit && (
            <Button size="sm" variant="secondary" icon={<RotateCcw className="size-3.5" aria-hidden />} onClick={() => change((c) => resetNorms(c, tool))} className="min-h-11 sm:min-h-8">
              {t('specialtyTemplates.clinical.panel.resetNorms')}
            </Button>
          )
        }
      />
      {anyEdit && <Callout tone="warn">{t('specialtyTemplates.clinical.panel.normsCustom')}</Callout>}
      {fields.length === 0 ? (
        <p className="text-[13px] text-ink-3">{t('specialtyTemplates.clinical.panel.normsNone')}</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {fields.map((f) => (
            <NormRow
              key={f.key}
              tool={tool}
              field={f}
              edit={edits[f.key]}
              issues={issues}
              lang={lang}
              onNorm={(n) => change((c) => setNorm(c, tool, f.key, n))}
              onBand={(index, l) => change((c) => setBandLimits(c, tool, f.key, index, l))}
              onReset={() => change((c) => resetField(c, tool, f.key))}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- analysis sets */

function SetsSection({ tool, schema, cfg, change, lang }: { tool: string; schema: WidgetSchema; cfg: ClinicalConfig; change: Change; lang: Lang }) {
  const { t } = useTranslation();
  const titleId = useId();
  const sets = schema.sets ?? [];
  const mine = toolSetting(cfg, tool)?.sets;
  const current = mine?.length ? sets.filter((s) => mine.includes(s.id)).map((s) => s.id) : activeSetIds(schema, {});
  const toggle = (id: string, on: boolean) => {
    const next = sets.map((s) => s.id).filter((x) => (x === id ? on : current.includes(x)));
    if (!next.length) return; // at least one analysis stays on
    const std = activeSetIds(schema, {});
    const same = next.length === std.length && next.every((x) => std.includes(x));
    change((c) => setDefaultSets(c, tool, same ? undefined : next));
  };
  return (
    <fieldset aria-labelledby={titleId} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <SubTitle
        id={titleId}
        title={t('specialtyTemplates.clinical.panel.sets')}
        hint={t('specialtyTemplates.clinical.panel.setsHint')}
        aside={
          mine?.length ? (
            <Button size="sm" variant="secondary" icon={<RotateCcw className="size-3.5" aria-hidden />} onClick={() => change((c) => setDefaultSets(c, tool, undefined))} className="min-h-11 sm:min-h-8">
              {t('specialtyTemplates.clinical.panel.setsReset')}
            </Button>
          ) : undefined
        }
      />
      <ul className="grid gap-2 sm:grid-cols-2">
        {sets.map((s) => {
          const on = current.includes(s.id);
          return (
            <li key={s.id}>
              <label className={cx('flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border px-3 text-[14px] font-medium text-ink', on ? 'border-accent/50 bg-accent-soft/40' : 'border-line')}>
                <input type="checkbox" checked={on} disabled={on && current.length === 1} onChange={(e) => toggle(s.id, e.target.checked)} className="size-[18px] rounded accent-[var(--accent)]" />
                {pick(s.label, lang)}
              </label>
            </li>
          );
        })}
      </ul>
      {current.length === 1 && <p className="text-[12.5px] text-ink-3">{t('specialtyTemplates.clinical.panel.setsLast')}</p>}
    </fieldset>
  );
}

/* ---------------------------------------------------------------- hidden fields */

function FieldsSection({ tool, schema, cfg, change, lang }: { tool: string; schema: WidgetSchema; cfg: ClinicalConfig; change: Change; lang: Lang }) {
  const { t } = useTranslation();
  const titleId = useId();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const hidden = new Set(toolSetting(cfg, tool)?.hide ?? []);
  const fields = hideableFields(schema);
  const known = new Set(fields.map((f) => f.key));
  const hiddenCount = [...hidden].filter((k) => known.has(k)).length;
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2.5">
      <SubTitle id={titleId} title={t('specialtyTemplates.clinical.panel.fields')} hint={t('specialtyTemplates.clinical.panel.fieldsHint')} />
      <div>
        <Button size="sm" variant="secondary" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((o) => !o)} className="min-h-11 sm:min-h-9">
          {open ? t('specialtyTemplates.clinical.panel.fieldsClose') : t('specialtyTemplates.clinical.panel.fieldsShow', { hidden: hiddenCount })}
        </Button>
      </div>
      {open && (
        <ul id={listId} className="grid max-h-96 gap-1.5 overflow-y-auto rounded-xl border border-line p-2 sm:grid-cols-2">
          {fields.map((f) => {
            const shown = !hidden.has(f.key);
            const name = pick(f.label, lang);
            return (
              <li key={f.key}>
                <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-[13.5px] text-ink hover:bg-surface-2">
                  <input type="checkbox" checked={shown} aria-label={t('specialtyTemplates.clinical.panel.fieldShown', { name })} onChange={(e) => change((c) => setHidden(c, tool, f.key, !e.target.checked))} className="size-[18px] shrink-0 rounded accent-[var(--accent)]" />
                  <span className="min-w-0">{name}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- own fields */

function OwnFieldEditor({ tool, field, index, count, issues, change }: { tool: string; field: OwnField; index: number; count: number; issues: readonly ClinicalIssue[]; change: Change }) {
  const { t } = useTranslation();
  const id = useId();
  const base = `clinical.${tool}.own.${index}`;
  const patch = (fn: (f: OwnField) => OwnField) => change((c) => updateOwnField(c, tool, field.id, fn));
  const err = (path: string) => {
    const i = issueAt(issues, path);
    return i ? t(`specialtyTemplates.clinical.issue.${i.code}`) : undefined;
  };
  const labelErr = err(`${base}.label`);
  const name = field.label.trim() || t(`specialtyTemplates.clinical.panel.kind.${field.kind}`);
  return (
    <li data-own-field={field.id} className={cx('rounded-xl border p-3.5', labelErr || err(`${base}.options`) ? 'border-danger' : 'border-line')}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-48">
          <label htmlFor={`${id}-label`} className="flex items-center gap-2 text-[12.5px] font-semibold text-ink-2">
            {t('specialtyTemplates.clinical.panel.ownName')}
            <Badge>{t(`specialtyTemplates.clinical.panel.kind.${field.kind}`)}</Badge>
          </label>
          <Input id={`${id}-label`} value={field.label} maxLength={OWN_LABEL_MAX + 20} aria-invalid={!!labelErr || undefined} onChange={(e) => patch((f) => ({ ...f, label: e.target.value }))} className={cx('mt-1 h-11', labelErr && '!border-danger')} />
          <p className="mt-1 flex justify-between gap-2 text-[12px] text-ink-3 tnum">
            <span role={labelErr ? 'alert' : undefined} className={labelErr ? 'font-medium text-danger' : undefined}>
              {labelErr}
            </span>
            <span>
              {field.label.trim().length}/{OWN_LABEL_MAX}
            </span>
          </p>
        </div>
        {field.kind === 'number' && (
          <div className="w-32">
            <label htmlFor={`${id}-unit`} className="text-[12.5px] font-semibold text-ink-2">
              {t('specialtyTemplates.clinical.panel.ownUnit')}
            </label>
            <Input id={`${id}-unit`} value={field.unit ?? ''} maxLength={OWN_UNIT_MAX + 8} aria-invalid={!!err(`${base}.unit`) || undefined} onChange={(e) => patch((f) => ({ ...f, unit: e.target.value }))} className="mt-1 h-11" dir="ltr" />
            {err(`${base}.unit`) && <p role="alert" className="mt-1 text-[12px] font-medium text-danger">{err(`${base}.unit`)}</p>}
          </div>
        )}
        <div className="flex items-center gap-1 sm:mt-6">
          <IconButton label={t('specialtyTemplates.clinical.moveUp', { name })} disabled={index === 0} onClick={() => change((c) => moveOwnField(c, tool, field.id, -1))}>
            <ArrowUp className="size-4" />
          </IconButton>
          <IconButton label={t('specialtyTemplates.clinical.moveDown', { name })} disabled={index === count - 1} onClick={() => change((c) => moveOwnField(c, tool, field.id, 1))}>
            <ArrowDown className="size-4" />
          </IconButton>
          <IconButton label={t('specialtyTemplates.clinical.panel.removeField', { name })} onClick={() => change((c) => removeOwnField(c, tool, field.id))} className="hover:!text-danger">
            <Trash2 className="size-4" />
          </IconButton>
        </div>
      </div>

      {field.kind === 'choice' && (
        <div className="mt-3">
          <p className="text-[12.5px] font-semibold text-ink-2">{t('specialtyTemplates.clinical.panel.ownOptions')}</p>
          <ul className="mt-1.5 flex flex-col gap-2">
            {(field.options ?? []).map((o, m) => {
              const e = err(`${base}.options.${m}`);
              return (
                <li key={o.id} className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <Input
                      value={o.label}
                      maxLength={OWN_OPTION_MAX + 20}
                      aria-label={t('specialtyTemplates.clinical.panel.ownOption', { n: m + 1 })}
                      aria-invalid={!!e || undefined}
                      placeholder={t('specialtyTemplates.clinical.panel.ownOption', { n: m + 1 })}
                      onChange={(ev) => patch((f) => ({ ...f, options: (f.options ?? []).map((x) => (x.id === o.id ? { ...x, label: ev.target.value } : x)) }))}
                      className={cx('h-11', e && '!border-danger')}
                    />
                    {e && <p role="alert" className="mt-1 text-[12px] font-medium text-danger">{e}</p>}
                  </div>
                  <IconButton
                    label={t('specialtyTemplates.clinical.panel.removeOption', { n: m + 1 })}
                    disabled={(field.options ?? []).length <= 2}
                    onClick={() => patch((f) => ({ ...f, options: (f.options ?? []).filter((x) => x.id !== o.id) }))}
                  >
                    <Trash2 className="size-4" />
                  </IconButton>
                </li>
              );
            })}
          </ul>
          {err(`${base}.options`) && <p role="alert" className="mt-1 text-[12.5px] font-medium text-danger">{err(`${base}.options`)}</p>}
          <Button
            size="sm"
            variant="secondary"
            icon={<Plus className="size-4" aria-hidden />}
            disabled={(field.options ?? []).length >= OWN_OPTIONS_MAX}
            onClick={() => patch((f) => ({ ...f, options: [...(f.options ?? []), { id: newOwnId('o_'), label: '' }] }))}
            className="mt-2 min-h-11 sm:min-h-9"
          >
            {t('specialtyTemplates.clinical.panel.addOption')}
          </Button>
        </div>
      )}
    </li>
  );
}

function OwnFieldsSection({ tool, cfg, change, issues }: { tool: string; cfg: ClinicalConfig; change: Change; issues: readonly ClinicalIssue[] }) {
  const { t } = useTranslation();
  const titleId = useId();
  const own = toolSetting(cfg, tool)?.own ?? [];
  const full = own.length >= OWN_FIELD_LIMIT;
  return (
    <section aria-labelledby={titleId} data-own-section className="flex flex-col gap-3">
      <SubTitle
        id={titleId}
        title={t('specialtyTemplates.clinical.panel.own')}
        hint={t('specialtyTemplates.clinical.panel.ownHint', { max: OWN_FIELD_LIMIT })}
        aside={
          <span className={cx('text-[12.5px] tnum', full ? 'font-bold text-warn' : 'text-ink-3')} data-own-count>
            {t('specialtyTemplates.clinical.panel.ownCount', { count: own.length, max: OWN_FIELD_LIMIT })}
          </span>
        }
      />
      {own.length === 0 ? (
        <p className="text-[13px] text-ink-3">{t('specialtyTemplates.clinical.panel.ownNone')}</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {own.map((f, i) => (
            <OwnFieldEditor key={f.id} tool={tool} field={f} index={i} count={own.length} issues={issues} change={change} />
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] font-semibold text-ink-2">{t('specialtyTemplates.clinical.panel.addLabel')}</span>
        {(['number', 'choice', 'text'] as const).map((k) => (
          <Button key={k} size="sm" variant="secondary" icon={<Plus className="size-4" aria-hidden />} disabled={full} onClick={() => change((c) => addOwnField(c, tool, k))} className="min-h-11 sm:min-h-9">
            {t(`specialtyTemplates.clinical.panel.add${k === 'number' ? 'Number' : k === 'choice' ? 'Choice' : 'Text'}`)}
          </Button>
        ))}
      </div>
      {full && <p className="text-[12.5px] font-medium text-warn">{t('specialtyTemplates.clinical.panel.ownLimit', { max: OWN_FIELD_LIMIT })}</p>}
      <p className="text-[12px] text-ink-3">{t('specialtyTemplates.clinical.panel.ownNote')} {t('specialtyTemplates.clinical.panel.removeFieldHint')}</p>
    </section>
  );
}

/* ---------------------------------------------------------------- the panel */

/** Everything a dentist can set for one tool. Opens inside the tool's card. */
export function ToolPanel({ id, cfg, change, issues, lang }: { id: string; cfg: ClinicalConfig; change: Change; issues: readonly ClinicalIssue[]; lang: Lang }) {
  const { t } = useTranslation();
  const { status, tool, retry } = useTool(id);
  const setting = toolSetting(cfg, id);
  const schema = tool?.schema;

  if (status === 'loading') {
    return (
      <div role="status" aria-live="polite" className="flex items-center gap-3 px-4 py-5 text-[13px] text-ink-3">
        <span className="size-5 animate-spin rounded-full border-2 border-line border-t-accent" aria-hidden />
        {t('specialtyTemplates.clinical.panel.loading')}
      </div>
    );
  }
  if (status === 'error') {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 px-4 py-4 text-[13px] text-danger">
        {t('specialtyTemplates.clinical.panel.loadError')}
        <Button size="sm" variant="secondary" onClick={retry}>
          {t('specialtyTemplates.clinical.panel.retry')}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 border-t border-line px-4 py-4 sm:px-5">
      <div className="flex flex-col gap-1">
        <Switch checked={setting?.export !== false} onChange={(on) => change((c) => setExport(c, id, on))} label={t('specialtyTemplates.clinical.panel.exports')} />
        <p className="text-[12.5px] text-ink-3">{t('specialtyTemplates.clinical.panel.exportsHint')}</p>
      </div>
      {schema?.sets && schema.sets.length > 0 && <SetsSection tool={id} schema={schema} cfg={cfg} change={change} lang={lang} />}
      {schema && <NormsSection tool={id} schema={schema} cfg={cfg} change={change} issues={issues} lang={lang} />}
      {schema && <FieldsSection tool={id} schema={schema} cfg={cfg} change={change} lang={lang} />}
      {schema ? <OwnFieldsSection tool={id} cfg={cfg} change={change} issues={issues} /> : <p className="text-[13px] text-ink-3">{t('specialtyTemplates.clinical.panel.noOwn')}</p>}
    </div>
  );
}

