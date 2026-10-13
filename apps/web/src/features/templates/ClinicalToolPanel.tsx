import { FormFields } from '@/ui/formField';
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import { Badge, Button, Switch, cx } from '@/ui/primitives';
import { Callout } from '@/features/admin/ui/States';
import { widgetName } from '@/features/admin/content/photoOps';
import { toolSetting, type ClinicalConfig, type FieldEdit, type LimitEdit, type NormEdit } from '@/features/specialties/widgets/clinicalConfig';
import { editableFields, hideableFields, isStandardNorm, labelWith, normEdges, staleEdits, type EditableField, type LockReason } from '@/features/specialties/widgets/customSchema';
import { crossToolInputs, ensureTools, toolOf } from '@/features/specialties/widgets/registry';
import { activeSetIds, pick, round, type Lang, type WidgetSchema } from '@/features/specialties/widgets/schema';
import type { ClinicalTool } from '@/features/specialties/widgets/tool';
import { ClinicalNumInput } from './ClinicalNumInput';
import { OwnFieldsSection } from './ClinicalOwnFields';
import { removeStaleEdits, resetNorms, setDefaultSets, setExport, setFieldEdit, setHidden, type ClinicalIssue } from './clinicalOps';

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

function SubTitle({ id, title, hint, aside }: { id: string; title: string; hint?: string; aside?: ReactNode }) {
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

/** Text that must read left to right inside Arabic (a limit sign and its number), the way the case form isolates a number. */
const Ltr = ({ children }: { children: ReactNode }) => <bdi dir="ltr">{children}</bdi>;

/* ---------------------------------------------------------------- normal values */

const LIMIT_SIGN = { lt: '<', lte: '≤', gt: '>', gte: '≥' } as const;
const LIMIT_KEYS = ['gt', 'gte', 'lt', 'lte'] as const;

function limitText(limits: LimitEdit, unit: string | undefined): string {
  return LIMIT_KEYS.filter((k) => limits[k] !== undefined)
    .map((k) => `${LIMIT_SIGN[k]} ${limits[k]}${unit ? (unit === '°' || unit === '%' ? unit : ` ${unit}`) : ''}`)
    .join(', ');
}

const LOCK_TEXT: Record<LockReason, string> = { rule: 'fixedRule', advice: 'fixedRule', label: 'fixedLabel', zero: 'fixedZero' };

function NormRow({ tool, field, edit, issues, lang, onEdit }: { tool: string; field: EditableField; edit: FieldEdit | undefined; issues: readonly ClinicalIssue[]; lang: Lang; onEdit: (next: FieldEdit | undefined) => void }) {
  const { t } = useTranslation();
  const name = pick(field.label, lang);
  const std = field.norm;
  const unlocked = !!std && !field.normLocked;
  const cur = (unlocked && edit?.norm) || std;
  const edited = !!edit && (edit.norm !== undefined || Object.keys(edit.bands ?? {}).length > 0);
  const err = (path: string) => {
    const i = issueAt(issues, path);
    return i ? t(`specialtyTemplates.clinical.issue.${i.code}`) : undefined;
  };
  const normError = err(`clinical.${tool}.norm.${field.key}`);
  const fieldError = err(`clinical.${tool}.field.${field.key}`);
  const unit = field.unit;
  const bandEdit = (b: EditableField['bands'][number]) => edit?.bands?.[b.id] ?? edit?.bands?.[String(b.index)];

  /** One edit of this field: its norm and the limits of its bands, in one step. */
  const write = (norm: NormEdit | undefined, bands: Record<string, LimitEdit>) => {
    const keep = Object.fromEntries(Object.entries(bands).filter(([, l]) => Object.keys(l).length));
    onEdit(norm || Object.keys(keep).length ? { ...(norm ? { norm } : {}), ...(Object.keys(keep).length ? { bands: keep } : {}) } : undefined);
  };
  const currentBands = (): Record<string, LimitEdit> => {
    // ids only: an older edit keyed by position is carried under its id
    const out: Record<string, LimitEdit> = {};
    for (const b of field.bands) {
      const e = bandEdit(b);
      if (e) out[b.id] = e;
    }
    return out;
  };

  const commitNorm = (next: NormEdit) => {
    const same = !!std && isStandardNorm(std, next);
    const bands = currentBands();
    // a limit that is an edge of the normal range (the "normal" band 1 to 3.5 mm) moves together with it
    if (std) {
      const se = normEdges(std);
      const ne = normEdges('mean' in next ? { mean: next.mean, sd: next.sd } : next);
      for (const b of field.bands) {
        const moved: LimitEdit = { ...(bands[b.id] ?? {}) };
        for (const k of b.editable) {
          const v = b.limits[k]!;
          if (Math.abs(v - se.lo) < 1e-9) moved[k] = ne.lo;
          else if (Math.abs(v - se.hi) < 1e-9) moved[k] = ne.hi;
          else continue;
          if (moved[k] === v) delete moved[k];
        }
        if (Object.keys(moved).length) bands[b.id] = moved;
        else delete bands[b.id];
      }
    }
    write(same ? undefined : next, bands);
  };
  const commitBand = (b: EditableField['bands'][number], limits: LimitEdit) => {
    const bands = currentBands();
    const same = Object.keys(limits).every((k) => limits[k as keyof LimitEdit] === b.limits[k as keyof LimitEdit]);
    if (same) delete bands[b.id];
    else bands[b.id] = limits;
    write(unlocked ? edit?.norm : undefined, bands);
  };

  const standardLine = (value: number) => (
    <>
      {t('specialtyTemplates.clinical.panel.standardValue', { value: '' })}
      <Ltr>{round(value, field.decimals)}</Ltr>
    </>
  );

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
          <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" aria-hidden />} aria-label={t('specialtyTemplates.clinical.panel.resetField', { name })} onClick={() => onEdit(undefined)} className="min-h-11 sm:min-h-8">
            {t('specialtyTemplates.reset')}
          </Button>
        )}
      </div>

      {unlocked && std && cur && 'mean' in std && 'mean' in cur && (
        <FormFields min={2} className="mt-2 max-w-md">
          <ClinicalNumInput
            label={t('specialtyTemplates.clinical.panel.mean')}
            ariaLabel={`${name}: ${t('specialtyTemplates.clinical.panel.mean')}`}
            value={cur.mean}
            unit={unit}
            decimals={field.decimals}
            hint={standardLine(std.mean)}
            error={normError}
            onCommit={(v) => commitNorm({ mean: v, sd: cur.sd })}
          />
          <ClinicalNumInput
            label={t('specialtyTemplates.clinical.panel.spread')}
            ariaLabel={`${name}: ${t('specialtyTemplates.clinical.panel.spread')}`}
            value={cur.sd}
            unit={unit}
            decimals={field.decimals}
            hint={standardLine(std.sd)}
            onCommit={(v) => commitNorm({ mean: cur.mean, sd: v })}
          />
        </FormFields>
      )}
      {unlocked && std && cur && 'low' in std && 'low' in cur && (
        <FormFields min={2} className="mt-2 max-w-md">
          <ClinicalNumInput
            label={t('specialtyTemplates.clinical.panel.low')}
            ariaLabel={`${name}: ${t('specialtyTemplates.clinical.panel.low')}`}
            value={cur.low}
            unit={unit}
            decimals={field.decimals}
            hint={standardLine(std.low)}
            error={normError}
            onCommit={(v) => commitNorm({ low: v, high: cur.high })}
          />
          <ClinicalNumInput
            label={t('specialtyTemplates.clinical.panel.high')}
            ariaLabel={`${name}: ${t('specialtyTemplates.clinical.panel.high')}`}
            value={cur.high}
            unit={unit}
            decimals={field.decimals}
            hint={standardLine(std.high)}
            onCommit={(v) => commitNorm({ low: cur.low, high: v })}
          />
        </FormFields>
      )}
      {field.tableNorm && <p className="mt-1.5 text-[12.5px] text-ink-3">{t('specialtyTemplates.clinical.panel.tableNorm')}</p>}
      {std && field.normLocked && (
        <p data-norm-locked={field.normLocked} className="mt-1.5 text-[12.5px] text-ink-3">
          {t(`specialtyTemplates.clinical.panel.normLocked.${field.normLocked}`)}
        </p>
      )}
      {fieldError && (
        <p role="alert" data-field-issue className="mt-2 text-[12.5px] font-medium text-danger">
          {fieldError}
        </p>
      )}

      {field.bands.length > 0 && (
        <div className="mt-3">
          <p className="text-[12.5px] font-semibold text-ink-2">{t('specialtyTemplates.clinical.panel.limits')}</p>
          <ul className="mt-1.5 flex flex-col gap-2.5">
            {field.bands.map((b) => {
              const mine = bandEdit(b);
              const now: LimitEdit = { ...b.limits, ...(mine ?? {}) };
              const e = err(`clinical.${tool}.band.${field.key}.${b.id}`);
              return (
                <li key={b.id} data-band={b.id} className="rounded-lg bg-surface-2/60 p-2.5">
                  <p className="text-[12.5px] text-ink-2" data-band-label>{pick(labelWith(b.label, b.limits, now), lang)}</p>
                  <FormFields min={2} className="mt-1.5 max-w-md">
                    {b.editable.map((k) => (
                      <ClinicalNumInput
                        key={k}
                        label={
                          <>
                            {t(`specialtyTemplates.clinical.panel.${k}`)} (<Ltr>{LIMIT_SIGN[k]}</Ltr>)
                          </>
                        }
                        ariaLabel={`${name}, ${pick(b.label, lang)}: ${t(`specialtyTemplates.clinical.panel.${k}`)}`}
                        value={now[k]!}
                        unit={unit}
                        decimals={field.decimals}
                        hint={
                          <>
                            {t('specialtyTemplates.clinical.panel.standardLimit', { value: '' })}
                            <Ltr>{limitText({ [k]: b.limits[k] }, undefined)}</Ltr>
                          </>
                        }
                        error={e}
                        onCommit={(v) => commitBand(b, { ...now, [k]: v })}
                      />
                    ))}
                  </FormFields>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {field.fixedBands.length > 0 && (
        <div data-fixed-bands className="mt-3">
          <p className="text-[12.5px] font-semibold text-ink-2">{t('specialtyTemplates.clinical.panel.fixedTitle')}</p>
          <ul className="mt-1 flex flex-col gap-1">
            {field.fixedBands.map((b) => (
              <li key={b.id} data-fixed-band={b.id} className="text-[12.5px] text-ink-3">
                {pick(b.label, lang)} (<Ltr>{limitText(b.limits, unit)}</Ltr>): {t(`specialtyTemplates.clinical.panel.${LOCK_TEXT[b.reason]}`)}
              </li>
            ))}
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
  const setting = toolSetting(cfg, tool);
  const edits = setting?.edits ?? {};
  const anyEdit = Object.keys(edits).length > 0;
  const stale = staleEdits(schema, setting);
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
      {stale.length > 0 && (
        <Callout tone="warn" className="flex flex-wrap items-center justify-between gap-2">
          <span>{t('specialtyTemplates.clinical.panel.stale')}</span>
          <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-8" onClick={() => change((c) => removeStaleEdits(c, tool, stale))}>
            {t('specialtyTemplates.clinical.panel.staleRemove')}
          </Button>
        </Callout>
      )}
      {fields.length === 0 ? (
        <p className="text-[13px] text-ink-3">{t('specialtyTemplates.clinical.panel.normsNone')}</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {fields.map((f) => (
            <NormRow key={f.key} tool={tool} field={f} edit={edits[f.key]} issues={issues} lang={lang} onEdit={(next) => change((c) => setFieldEdit(c, tool, f.key, next))} />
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

/* ---------------------------------------------------------------- what this tool reads from others */

/** The values this tool takes from OTHER tools of the case, and a warning when the tool is off in this template or the field is hidden there. */
function ReadsSection({ schema, cfg, lang }: { schema: WidgetSchema; cfg: ClinicalConfig; lang: Lang }) {
  const { t } = useTranslation();
  const titleId = useId();
  const bySource = new Map<string, Map<string, string>>();
  for (const { ref } of crossToolInputs(schema)) {
    const src = toolOf(ref.tool);
    const field = src?.schema?.sections.flatMap((s) => [...s.fields]).find((f) => f.key === ref.key);
    const m = bySource.get(ref.tool) ?? new Map<string, string>();
    m.set(ref.key, field ? pick(field.label, lang) : ref.label ? pick(ref.label, lang) : ref.key);
    bySource.set(ref.tool, m);
  }
  if (!bySource.size) return null;
  return (
    <section aria-labelledby={titleId} data-reads className="flex flex-col gap-2">
      <SubTitle id={titleId} title={t('specialtyTemplates.clinical.panel.reads')} hint={t('specialtyTemplates.clinical.panel.readsHint')} />
      <ul className="flex flex-col gap-2">
        {[...bySource].map(([src, fields]) => {
          const on = cfg.tools.some((x) => x.id === src && x.on);
          const hidden = [...fields.keys()].filter((k) => toolSetting(cfg, src)?.hide?.includes(k));
          const name = widgetName(src, lang);
          return (
            <li key={src} data-read-from={src} className="rounded-lg bg-surface-2/60 px-3 py-2 text-[13px] text-ink-2">
              <span className="font-semibold text-ink">{name}</span>: {[...fields.values()].join(lang === 'ar' ? '، ' : ', ')}
              {!on && (
                <p role="note" data-read-off className="mt-1 font-medium text-warn">
                  {t('specialtyTemplates.clinical.panel.readsOff', { tool: name })}
                </p>
              )}
              {hidden.length > 0 && (
                <p role="note" data-read-hidden className="mt-1 font-medium text-warn">
                  {t('specialtyTemplates.clinical.panel.readsHidden', { fields: hidden.map((k) => fields.get(k)).join(lang === 'ar' ? '، ' : ', '), tool: name })}
                </p>
              )}
            </li>
          );
        })}
      </ul>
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
      {schema && <ReadsSection schema={schema} cfg={cfg} lang={lang} />}
      {schema?.sets && schema.sets.length > 0 && <SetsSection tool={id} schema={schema} cfg={cfg} change={change} lang={lang} />}
      {schema && <NormsSection tool={id} schema={schema} cfg={cfg} change={change} issues={issues} lang={lang} />}
      {schema && <FieldsSection tool={id} schema={schema} cfg={cfg} change={change} lang={lang} />}
      {schema ? <OwnFieldsSection tool={id} cfg={cfg} change={change} issues={issues} /> : <p className="text-[13px] text-ink-3">{t('specialtyTemplates.clinical.panel.noOwn')}</p>}
    </div>
  );
}
