import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { FolderPlus, Plus, Trash2, X } from 'lucide-react';
import { DEFAULT_ENGAGEMENT_SETTINGS, SEGMENT_FIELDS, type SegmentCondition, type SegmentFieldId, type SegmentOp, type SegmentScalar } from '@casecapture/shared';
import { useAppConfig } from '@/features/appconfig/store';
import { Button, IconButton, Segmented, cx, inputCls } from '@/ui/primitives';
import { clinicTypeLabel, governorateLabel, specialtyLabel } from '../labels';
import {
  FIELD_ORDER,
  MAX_CONDITIONS,
  canAddRow,
  changeField,
  changeOp,
  countRows,
  newCondition,
  opsFor,
  replaceNode,
  valuesOf,
  type BuilderNode,
  type BuilderState,
} from '../messagingLogic';
import { TapCheckbox } from '../ui/TapCheckbox';

/** The words for one option of an enum field (a governorate, a specialty, "trial"...) or a yes/no. */
export function optionLabel(t: TFunction, lang: string, field: SegmentFieldId, value: SegmentScalar): string {
  if (typeof value === 'boolean') return value ? t('console.messaging.yes') : t('console.messaging.no');
  switch (field) {
    case 'governorate':
      return governorateLabel(t, String(value));
    case 'clinicType':
      return clinicTypeLabel(t, String(value));
    case 'specialty':
      return specialtyLabel(String(value), lang);
    case 'level':
      return t(`engage.level.${value}`, { defaultValue: String(value) });
    case 'planState':
      return t(`console.messaging.planState.${value}`, { defaultValue: String(value) });
    default:
      return String(value);
  }
}

/**
 * The options a field offers (a fixed list, the owner's specialties, or yes/no). The loyalty level offers only the levels the owner has set up
 * (`tierIds`; the three shipped ones until the public config is known), plus a level the rule already names, so an existing rule still shows.
 */
function optionsOf(field: SegmentFieldId, tierIds?: readonly string[], current: readonly SegmentScalar[] = []): SegmentScalar[] {
  const def = SEGMENT_FIELDS[field];
  if (def.kind === 'bool') return [true, false];
  const all = [...(def.values ?? def.suggestions ?? [])];
  if (field !== 'level') return all;
  const offered = tierIds ?? DEFAULT_ENGAGEMENT_SETTINGS.levels.tiers.map((t) => t.id);
  return all.filter((id) => offered.includes(String(id)) || current.includes(id));
}

const selectCls = cx(inputCls, 'h-11 appearance-auto py-0 pe-2');

/** A whole-number box that lets the person clear it while typing and only reports valid numbers. */
function NumberBox({ value, max, label, onChange }: { value: number; max: number; label: string; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText((cur) => (Number(cur) === value ? cur : String(value))), [value]);
  const n = Number(text);
  const bad = !/^\d{1,9}$/.test(text.trim()) || n > max;
  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={label}
      aria-invalid={bad || undefined}
      value={text}
      onChange={(e) => {
        const next = e.target.value.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
        setText(next);
        if (/^\d{1,9}$/.test(next.trim()) && Number(next) <= max) onChange(Number(next));
      }}
      className={cx(inputCls, 'h-11 w-full min-w-0 tnum', bad && '!border-danger')}
    />
  );
}

function ValueControl({ cond, lang, onChange, label }: { cond: SegmentCondition; lang: string; onChange: (c: SegmentCondition) => void; label: string }) {
  const { t } = useTranslation();
  const tierIds = useAppConfig((s) => s.config?.engagement?.levels.tiers)?.map((tier) => tier.id);
  const def = SEGMENT_FIELDS[cond.field];
  const set = (value: SegmentCondition['value']) => onChange({ ...cond, value } as SegmentCondition);

  if (def.kind === 'number') {
    const max = def.max ?? 1_000_000;
    const unit = def.unit ? t(`console.messaging.unit.${def.unit}`) : null;
    if (cond.op === 'between') {
      const [lo, hi] = cond.value as [number, number];
      return (
        <div className="flex min-w-0 items-center gap-2">
          <NumberBox value={lo} max={max} label={`${label}: ${t('console.messaging.from')}`} onChange={(n) => set([n, Math.max(n, hi)])} />
          <span className="text-[13px] text-ink-3">{t('console.messaging.to')}</span>
          <NumberBox value={hi} max={max} label={`${label}: ${t('console.messaging.to')}`} onChange={(n) => set([Math.min(lo, n), n])} />
          {unit && <span className="shrink-0 text-[13px] text-ink-3">{unit}</span>}
        </div>
      );
    }
    return (
      <div className="flex min-w-0 items-center gap-2">
        <NumberBox value={cond.value as number} max={max} label={label} onChange={set} />
        {unit && <span className="shrink-0 text-[13px] text-ink-3">{unit}</span>}
      </div>
    );
  }

  const chosen = valuesOf(cond);
  const options = optionsOf(cond.field, tierIds, chosen);
  if (cond.op === 'in') {
    return (
      <fieldset className="min-w-0 rounded-[10px] border border-line p-2">
        <legend className="sr-only">{label}</legend>
        <div className="scroll-thin flex max-h-44 flex-col gap-0.5 overflow-y-auto">
          {options.map((o) => {
            const on = chosen.includes(o);
            return (
              <label key={String(o)} className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg px-1.5 text-[14px] text-ink pointer-coarse:min-h-11">
                <TapCheckbox
                  checked={on}
                  onChange={() => {
                    const next = on ? chosen.filter((x) => x !== o) : [...chosen, o];
                    // At least one stays ticked: an empty list would match nobody and is not a valid rule.
                    if (next.length > 0) set(next as SegmentScalar[]);
                  }}
                  className="size-[18px] accent-[var(--accent)]"
                />
                <span className="min-w-0 truncate">{optionLabel(t, lang, cond.field, o)}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
    );
  }
  return (
    <select aria-label={label} value={String(cond.value)} onChange={(e) => set(options.find((o) => String(o) === e.target.value) ?? options[0]!)} className={selectCls}>
      {options.map((o) => (
        <option key={String(o)} value={String(o)}>
          {optionLabel(t, lang, cond.field, o)}
        </option>
      ))}
    </select>
  );
}

function ConditionRow({ cond, lang, index, onChange, onRemove, removable }: { cond: SegmentCondition; lang: string; index: number; onChange: (c: SegmentCondition) => void; onRemove: () => void; removable: boolean }) {
  const { t } = useTranslation();
  const id = useId();
  const def = SEGMENT_FIELDS[cond.field];
  const fieldLabel = def.label[lang === 'ar' ? 'ar' : 'en'];
  return (
    <li className="rounded-xl border border-line bg-surface-2/50 p-3" data-condition={cond.field}>
      <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)_minmax(0,1.4fr)_auto] sm:items-start">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-f`} className="text-[12px] font-semibold text-ink-3">
            {t('console.messaging.builder.field')} {index + 1}
          </label>
          <select id={`${id}-f`} value={cond.field} onChange={(e) => onChange(changeField(cond, e.target.value as SegmentFieldId))} className={selectCls}>
            {FIELD_ORDER.map((f) => (
              <option key={f} value={f}>
                {SEGMENT_FIELDS[f].label[lang === 'ar' ? 'ar' : 'en']}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-o`} className="text-[12px] font-semibold text-ink-3">
            {t('console.messaging.builder.operator')}
          </label>
          <select id={`${id}-o`} value={cond.op} onChange={(e) => onChange(changeOp(cond, e.target.value as SegmentOp))} className={selectCls}>
            {opsFor(cond.field).map((op) => (
              <option key={op} value={op}>
                {t(`console.messaging.ops.${op}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[12px] font-semibold text-ink-3">{t('console.messaging.builder.value')}</span>
          <ValueControl cond={cond} lang={lang} onChange={onChange} label={`${fieldLabel} ${t(`console.messaging.ops.${cond.op}`)}`} />
        </div>
        <div className="flex sm:pt-[18px]">
          <IconButton label={t('console.messaging.builder.removeCondition')} disabled={!removable} onClick={onRemove}>
            <Trash2 className="size-[18px]" aria-hidden />
          </IconButton>
        </div>
      </div>
      <p className="mt-2 text-[12.5px] leading-snug text-ink-3">{def.help[lang === 'ar' ? 'ar' : 'en']}</p>
    </li>
  );
}

function ModeSwitch({ mode, onChange, label }: { mode: 'all' | 'any'; onChange: (m: 'all' | 'any') => void; label: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <span className="text-[13.5px] font-semibold text-ink-2">{label}</span>
      <Segmented
        value={mode}
        onChange={onChange}
        options={[
          { value: 'all', label: t('console.messaging.builder.all') },
          { value: 'any', label: t('console.messaging.builder.any') },
        ]}
      />
    </div>
  );
}

/**
 * The rule builder: rows of "field / operator / value" from the shared field table, an All/Any switch, and one level of groups.
 * Every row always holds a valid value (a new field starts with a sensible one), so the rule is valid whenever it has a row.
 * The most rows is `MAX_CONDITIONS`; groups count their rows too. Works at 375px (each row stacks) up to a wide row on a laptop.
 */
export function RuleBuilder({ state, onChange, lang }: { state: BuilderState; onChange: (s: BuilderState) => void; lang: string }) {
  const { t } = useTranslation();
  const total = countRows(state);
  const room = canAddRow(state);
  const setNode = (i: number, node: BuilderNode | null) => onChange(replaceNode(state, i, node));
  const addCondition = () => onChange({ ...state, nodes: [...state.nodes, { kind: 'cond', cond: newCondition() }] });
  const addGroup = () => onChange({ ...state, nodes: [...state.nodes, { kind: 'group', mode: 'any', conds: [newCondition()] }] });

  return (
    <div className="flex flex-col gap-3" data-rule-builder>
      <ModeSwitch mode={state.mode} onChange={(mode) => onChange({ ...state, mode })} label={t('console.messaging.builder.match')} />
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {state.nodes.map((node, i) =>
          node.kind === 'cond' ? (
            <ConditionRow key={i} index={i} cond={node.cond} lang={lang} removable={state.nodes.length > 1} onChange={(cond) => setNode(i, { kind: 'cond', cond })} onRemove={() => setNode(i, null)} />
          ) : (
            <li key={i} className="rounded-2xl border border-dashed border-line-strong p-3" data-group>
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <ModeSwitch mode={node.mode} onChange={(mode) => setNode(i, { ...node, mode })} label={t('console.messaging.builder.group')} />
                <Button variant="ghost" size="sm" icon={<X className="size-4" aria-hidden />} onClick={() => setNode(i, null)}>
                  {t('console.messaging.builder.removeGroup')}
                </Button>
              </div>
              <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
                {node.conds.map((cond, j) => (
                  <ConditionRow
                    key={j}
                    index={j}
                    cond={cond}
                    lang={lang}
                    removable={node.conds.length > 1}
                    onChange={(c) => setNode(i, { ...node, conds: node.conds.map((x, k) => (k === j ? c : x)) })}
                    onRemove={() => setNode(i, { ...node, conds: node.conds.filter((_, k) => k !== j) })}
                  />
                ))}
              </ul>
              <Button variant="secondary" size="sm" className="mt-2.5" disabled={!room} icon={<Plus className="size-4" aria-hidden />} onClick={() => setNode(i, { ...node, conds: [...node.conds, newCondition()] })}>
                {t('console.messaging.builder.addToGroup')}
              </Button>
            </li>
          ),
        )}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" disabled={!room} icon={<Plus className="size-4" aria-hidden />} onClick={addCondition}>
          {t('console.messaging.builder.add')}
        </Button>
        <Button variant="ghost" disabled={!room} icon={<FolderPlus className="size-4" aria-hidden />} onClick={addGroup}>
          {t('console.messaging.builder.addGroup')}
        </Button>
        <span className="text-[12.5px] text-ink-3 tnum" role="status">
          {t('console.messaging.builder.limit', { n: total, max: MAX_CONDITIONS })}
        </span>
      </div>
    </div>
  );
}
