import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Badge, Button, IconButton, Input, cx } from '@/ui/primitives';
import { confirmDialog } from '@/ui/overlays';
import { OWN_FIELD_LIMIT, OWN_LABEL_MAX, OWN_OPTIONS_MAX, OWN_OPTION_MAX, OWN_TOTAL_LIMIT, OWN_UNIT_MAX, toolSetting, type ClinicalConfig, type OwnField } from '@/features/specialties/widgets/clinicalConfig';
import { activeOwn, addOwnField, moveOwnField, newOwnId, removeOwnField, restoreOwnField, retireOwnField, setOptionRetired, updateOwnField, type ClinicalIssue } from './clinicalOps';
import { useTemplateSession } from './session';
import { loadOwnUsage, type OwnUsage } from './usage';

type Change = (fn: (cfg: ClinicalConfig) => ClinicalConfig) => void;

const issueAt = (issues: readonly ClinicalIssue[], path: string) => issues.find((i) => i.path === path);
const NONE: OwnUsage = { fields: {}, options: {} };

/** How many cases hold something in this tool's own fields (read when the section opens, and again right before a field is taken away). */
function useOwnUsage(tool: string) {
  const specialty = useTemplateSession((s) => s.id);
  const [usage, setUsage] = useState<OwnUsage>(NONE);
  useEffect(() => {
    let live = true;
    if (specialty) void loadOwnUsage(specialty, tool).then((u) => live && setUsage(u)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [specialty, tool]);
  return { usage, fresh: () => (specialty ? loadOwnUsage(specialty, tool).catch(() => NONE) : Promise.resolve(NONE)) };
}

/** A choice of an own choice field. A name a case already uses is renamed only after asking (the case would show the new name). */
function OptionRow({ field, option, index, count, usage, error, onRename, onRemove }: { field: OwnField; option: { id: string; label: string }; index: number; count: number; usage: number; error?: string; onRename: (label: string) => void; onRemove: () => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState(option.label);
  useEffect(() => setText(option.label), [option.label]);
  const used = usage > 0;
  const commit = async () => {
    if (text === option.label) return;
    if (used && option.label.trim()) {
      const ok = await confirmDialog({ title: t('specialtyTemplates.clinical.panel.renameOptionTitle', { name: option.label }), body: t('specialtyTemplates.clinical.panel.renameOptionBody', { count: usage }), confirmLabel: t('specialtyTemplates.clinical.panel.renameConfirm') });
      if (!ok) return void setText(option.label);
    }
    onRename(text);
  };
  return (
    <li className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <Input
          value={text}
          maxLength={OWN_OPTION_MAX + 20}
          aria-label={t('specialtyTemplates.clinical.panel.ownOption', { n: index + 1 })}
          aria-invalid={!!error || undefined}
          placeholder={t('specialtyTemplates.clinical.panel.ownOption', { n: index + 1 })}
          onChange={(ev) => {
            setText(ev.target.value);
            if (!used) onRename(ev.target.value); // nothing holds this name yet: it is taken as it is typed
          }}
          onBlur={() => void commit()}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void commit())}
          className={cx('h-11', error && '!border-danger')}
        />
        {used && <p className="mt-1 text-[12px] text-ink-3 tnum">{t('specialtyTemplates.clinical.panel.retiredCases', { count: usage })}</p>}
        {error && (
          <p role="alert" className="mt-1 text-[12px] font-medium text-danger">
            {error}
          </p>
        )}
      </div>
      <IconButton label={t('specialtyTemplates.clinical.panel.removeOption', { n: index + 1 })} disabled={count <= 2} onClick={onRemove} data-option-field={field.id}>
        <Trash2 className="size-4" />
      </IconButton>
    </li>
  );
}

function OwnFieldEditor({ tool, field, index, pos, count, issues, change, usage, fresh }: { tool: string; field: OwnField; index: number; pos: number; count: number; issues: readonly ClinicalIssue[]; change: Change; usage: OwnUsage; fresh: () => Promise<OwnUsage> }) {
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
  const options = field.options ?? [];
  const live = options.filter((o) => !o.retired);

  // Taking a field away never hides what cases hold: with answers in cases it is retired (and says how many), otherwise it simply goes.
  const remove = async () => {
    const used = (await fresh()).fields[field.id] ?? 0;
    if (!used) return change((c) => removeOwnField(c, tool, field.id));
    const ok = await confirmDialog({ title: t('specialtyTemplates.clinical.panel.retireTitle', { name }), body: t('specialtyTemplates.clinical.panel.retireBody', { count: used }), confirmLabel: t('specialtyTemplates.clinical.panel.retireConfirm') });
    if (ok) change((c) => retireOwnField(c, tool, field.id));
  };
  const removeOption = async (optionId: string, label: string) => {
    const used = (await fresh()).options[`${field.id}:${optionId}`] ?? 0;
    if (!used) return patch((f) => ({ ...f, options: (f.options ?? []).filter((x) => x.id !== optionId) }));
    const ok = await confirmDialog({ title: t('specialtyTemplates.clinical.panel.retireOptionTitle', { name: label }), body: t('specialtyTemplates.clinical.panel.retireOptionBody', { count: used }), confirmLabel: t('specialtyTemplates.clinical.panel.retireConfirm') });
    if (ok) change((c) => setOptionRetired(c, tool, field.id, optionId, true));
  };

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
            {err(`${base}.unit`) && (
              <p role="alert" className="mt-1 text-[12px] font-medium text-danger">
                {err(`${base}.unit`)}
              </p>
            )}
          </div>
        )}
        <div className="flex items-center gap-1 sm:mt-6">
          <IconButton label={t('specialtyTemplates.clinical.moveUp', { name })} disabled={pos === 0} onClick={() => change((c) => moveOwnField(c, tool, field.id, -1))}>
            <ArrowUp className="size-4" />
          </IconButton>
          <IconButton label={t('specialtyTemplates.clinical.moveDown', { name })} disabled={pos === count - 1} onClick={() => change((c) => moveOwnField(c, tool, field.id, 1))}>
            <ArrowDown className="size-4" />
          </IconButton>
          <IconButton label={t('specialtyTemplates.clinical.panel.removeField', { name })} onClick={() => void remove()} className="hover:!text-danger">
            <Trash2 className="size-4" />
          </IconButton>
        </div>
      </div>

      {field.kind === 'choice' && (
        <div className="mt-3">
          <p className="text-[12.5px] font-semibold text-ink-2">{t('specialtyTemplates.clinical.panel.ownOptions')}</p>
          <ul className="mt-1.5 flex flex-col gap-2">
            {options.map((o, m) =>
              o.retired ? (
                <li key={o.id} data-retired-option={o.id} className="flex items-center gap-2 rounded-lg bg-surface-2/60 px-3 py-2 text-[13px] text-ink-3">
                  <span className="min-w-0 flex-1 line-through">{o.label}</span>
                  <Badge>{t('specialtyTemplates.clinical.panel.retiredBadge')}</Badge>
                  <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-8" onClick={() => change((c) => setOptionRetired(c, tool, field.id, o.id, false))}>
                    {t('specialtyTemplates.clinical.panel.restore')}
                  </Button>
                </li>
              ) : (
                <OptionRow
                  key={o.id}
                  field={field}
                  option={o}
                  index={live.indexOf(o)}
                  count={live.length}
                  usage={usage.options[`${field.id}:${o.id}`] ?? 0}
                  error={err(`${base}.options.${m}`)}
                  onRename={(label) => patch((f) => ({ ...f, options: (f.options ?? []).map((x) => (x.id === o.id ? { ...x, label } : x)) }))}
                  onRemove={() => void removeOption(o.id, o.label)}
                />
              ),
            )}
          </ul>
          {err(`${base}.options`) && (
            <p role="alert" className="mt-1 text-[12.5px] font-medium text-danger">
              {err(`${base}.options`)}
            </p>
          )}
          <Button
            size="sm"
            variant="secondary"
            icon={<Plus className="size-4" aria-hidden />}
            disabled={options.length >= OWN_OPTIONS_MAX}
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

export function OwnFieldsSection({ tool, cfg, change, issues }: { tool: string; cfg: ClinicalConfig; change: Change; issues: readonly ClinicalIssue[] }) {
  const { t } = useTranslation();
  const titleId = useId();
  const { usage, fresh } = useOwnUsage(tool);
  const setting = toolSetting(cfg, tool);
  const all = setting?.own ?? [];
  const live = all.map((f, i) => ({ f, i })).filter((x) => !x.f.retired);
  const retired = all.filter((f) => f.retired);
  const inUse = activeOwn(setting);
  const full = inUse >= OWN_FIELD_LIMIT || all.length >= OWN_TOTAL_LIMIT;
  return (
    <section aria-labelledby={titleId} data-own-section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1 basis-60">
          <h4 id={titleId} className="text-[14px] font-bold text-ink">
            {t('specialtyTemplates.clinical.panel.own')}
          </h4>
          <p className="mt-0.5 max-w-[68ch] text-[12.5px] leading-relaxed text-ink-3">{t('specialtyTemplates.clinical.panel.ownHint', { max: OWN_FIELD_LIMIT })}</p>
        </div>
        <span className={cx('text-[12.5px] tnum', full ? 'font-bold text-warn' : 'text-ink-3')} data-own-count>
          {t('specialtyTemplates.clinical.panel.ownCount', { count: inUse, max: OWN_FIELD_LIMIT })}
        </span>
      </div>
      {live.length === 0 ? (
        <p className="text-[13px] text-ink-3">{t('specialtyTemplates.clinical.panel.ownNone')}</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {live.map(({ f, i }, n) => (
            <OwnFieldEditor key={f.id} tool={tool} field={f} index={i} pos={n} count={live.length} issues={issues} change={change} usage={usage} fresh={fresh} />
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

      {retired.length > 0 && (
        <div data-retired-section className="flex flex-col gap-2 rounded-xl border border-dashed border-line p-3">
          <p className="text-[13px] font-bold text-ink">{t('specialtyTemplates.clinical.panel.retiredTitle')}</p>
          <p className="text-[12.5px] text-ink-3">{t('specialtyTemplates.clinical.panel.retiredHint')}</p>
          <ul className="flex flex-col gap-1.5">
            {retired.map((f) => (
              <li key={f.id} data-retired-field={f.id} className="flex flex-wrap items-center gap-2 text-[13.5px] text-ink-2">
                <span className="min-w-0 flex-1 basis-40 font-medium">{f.label.trim() || t(`specialtyTemplates.clinical.panel.kind.${f.kind}`)}</span>
                {(usage.fields[f.id] ?? 0) > 0 && <span className="text-[12px] text-ink-3 tnum">{t('specialtyTemplates.clinical.panel.retiredCases', { count: usage.fields[f.id] })}</span>}
                <Button size="sm" variant="secondary" icon={<RotateCcw className="size-3.5" aria-hidden />} disabled={inUse >= OWN_FIELD_LIMIT} className="min-h-11 sm:min-h-8" onClick={() => change((c) => restoreOwnField(c, tool, f.id))}>
                  {t('specialtyTemplates.clinical.panel.restore')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
