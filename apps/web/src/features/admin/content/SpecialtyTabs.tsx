import { FormFields } from '@/ui/formField';
import { useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { TriangleAlert } from 'lucide-react';
import { CONTENT_ICONS, CONTENT_LIMITS, KNOWN_WIDGET_IDS, type ContentIcon, type SpecialtyContent } from '@casecapture/shared';
import { Badge, Checkbox, Switch, cx } from '@/ui/primitives';
import { CONTENT_ICON_COMPONENTS } from '@/features/content/icons';
import { builtInNeutral } from '@/features/content/merge';
import { Section } from '../ui/Section';
import { Callout } from '../ui/States';
import { ChipEditor } from './ChipEditor';
import { ColumnListEditor } from './ColumnListEditor';
import { IssueLine, TextField } from './ui';
import type { SpecialtyDraftAdapter } from './adapter';
import { isKnownWidget, toggleWidget, unknownWidgets, widgetHelp, widgetName } from './photoOps';

/** Everything the tabs of the specialty editor share: the adapter of whichever screen hosts them (see adapter.ts). */
export type TabProps = SpecialtyDraftAdapter;

const T = CONTENT_LIMITS.text;

/* ------------------------------ Basics ------------------------------ */

export function IconPicker({ value, onChange, path, code }: { value: ContentIcon; onChange: (v: ContentIcon) => void; path: string; code?: string }) {
  const { t } = useTranslation();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';

  // A radio group: one tab stop, arrows move the choice.
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = CONTENT_ICONS.length;
    let to = -1;
    if (e.key === 'ArrowRight') to = (i + (rtl ? -1 : 1) + n) % n;
    else if (e.key === 'ArrowLeft') to = (i + (rtl ? 1 : -1) + n) % n;
    else if (e.key === 'ArrowDown') to = Math.min(i + 4, n - 1);
    else if (e.key === 'ArrowUp') to = Math.max(i - 4, 0);
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = n - 1;
    if (to < 0) return;
    e.preventDefault();
    onChange(CONTENT_ICONS[to]!);
    refs.current[to]?.focus();
  };

  return (
    <div data-path={path} className="flex flex-col gap-1.5">
      <span id="icon-picker-label" className="text-[13px] font-semibold text-ink-2">
        {t('console.content.basics.icon')}
      </span>
      <div role="radiogroup" aria-labelledby="icon-picker-label" className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
        {CONTENT_ICONS.map((key, i) => {
          const Icon = CONTENT_ICON_COMPONENTS[key];
          const on = key === value;
          return (
            <button
              key={key}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={t(`console.content.iconNames.${key}`)}
              title={t(`console.content.iconNames.${key}`)}
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(key)}
              onKeyDown={(e) => onKey(e, i)}
              className={cx(
                'grid h-11 place-items-center rounded-xl border transition-[background-color,border-color,color] duration-150',
                on ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-surface-2',
              )}
            >
              <Icon className="size-5" aria-hidden />
            </button>
          );
        })}
      </div>
      <IssueLine code={code} />
    </div>
  );
}

export function BasicsTab({ sp, base, issues, update, lastEnabled = false }: TabProps) {
  const { t } = useTranslation();
  const set = (patch: Partial<SpecialtyContent>) => update((s) => ({ ...s, ...patch }));
  const id = (k: string) => `${base}-${k}`;
  return (
    <div className="flex flex-col gap-5">
      <Section title={t('console.content.basics.availability')} description={t('console.content.basics.availabilityHint')}>
        <div className="flex flex-wrap items-center justify-between gap-3" data-path={`${base}.enabled`}>
          <Switch checked={sp.enabled} onChange={(v) => set({ enabled: v })} label={sp.enabled ? t('console.content.basics.on') : t('console.content.basics.off')} />
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-3">
            <Badge tone={sp.builtIn ? 'neutral' : 'accent'}>{sp.builtIn ? t('console.content.builtIn') : t('console.content.custom')}</Badge>
            <span>
              {t('console.content.basics.idLabel')}: <span dir="ltr" className="font-mono text-ink-2">{sp.id}</span>
            </span>
          </div>
        </div>
        {lastEnabled && sp.enabled && <p className="mt-2 text-[12.5px] text-ink-3">{t('console.content.basics.lastEnabled')}</p>}
      </Section>

      <Section title={t('console.content.basics.names')} description={t('console.content.basics.namesHint')}>
        <FormFields max={2}>
          <TextField id={id('name-en')} label={t('console.content.basics.nameEn')} value={sp.name.en} onChange={(v) => set({ name: { ...sp.name, en: v } })} path={`${base}.name.en`} issues={issues} maxLen={T} dir="ltr" />
          <TextField id={id('name-ar')} label={t('console.content.basics.nameAr')} value={sp.name.ar} onChange={(v) => set({ name: { ...sp.name, ar: v } })} path={`${base}.name.ar`} issues={issues} maxLen={T} dir="rtl" />
          <TextField id={id('desc-en')} label={t('console.content.basics.descEn')} value={sp.desc.en} onChange={(v) => set({ desc: { ...sp.desc, en: v } })} path={`${base}.desc.en`} issues={issues} maxLen={T} dir="ltr" />
          <TextField id={id('desc-ar')} label={t('console.content.basics.descAr')} value={sp.desc.ar} onChange={(v) => set({ desc: { ...sp.desc, ar: v } })} path={`${base}.desc.ar`} issues={issues} maxLen={T} dir="rtl" />
        </FormFields>
      </Section>

      <Section title={t('console.content.basics.iconTitle')}>
        <IconPicker value={sp.icon} onChange={(v) => set({ icon: v })} path={`${base}.icon`} code={issues[`${base}.icon`]} />
      </Section>

      <Section title={t('console.content.basics.titles')} description={t('console.content.basics.titlesHint')}>
        <div className="grid gap-4 md:grid-cols-3">
          <TextField id={id('t-problem')} label={t('console.content.basics.titleProblem')} value={sp.titles.problem} onChange={(v) => set({ titles: { ...sp.titles, problem: v } })} path={`${base}.titles.problem`} issues={issues} maxLen={T} />
          <TextField id={id('t-steps')} label={t('console.content.basics.titleSteps')} value={sp.titles.steps} onChange={(v) => set({ titles: { ...sp.titles, steps: v } })} path={`${base}.titles.steps`} issues={issues} maxLen={T} />
          <TextField id={id('t-plan')} label={t('console.content.basics.titlePlan')} value={sp.titles.plan} onChange={(v) => set({ titles: { ...sp.titles, plan: v } })} path={`${base}.titles.plan`} issues={issues} maxLen={T} />
        </div>
      </Section>
    </div>
  );
}

/* ------------------------------ Problem list, phases, plan ------------------------------ */

export function ProblemTab({ sp, base, issues, update }: TabProps) {
  const { t } = useTranslation();
  return (
    <Section title={sp.titles.problem || t('console.content.tabs.problem')} description={t('console.content.problem.hint')}>
      <ColumnListEditor
        rows={sp.problem}
        onChange={(problem) => update((s) => ({ ...s, problem }))}
        path={`${base}.problem`}
        issues={issues}
        nameLabel={t('console.content.problem.columnName')}
        rowTitle={(n) => t('console.content.problem.column', { n })}
        chipFields={[{ key: 'presets', label: t('console.content.problem.chips'), hint: t('console.content.problem.chipsHint') }]}
        neutral={{ key: 'neutral', label: t('console.content.problem.neutral'), hint: t('console.content.problem.neutralHint'), effective: (col) => col.neutral ?? builtInNeutral(sp.id, col.label) }}
        newRow={() => ({ label: '', presets: [] })}
        min={CONTENT_LIMITS.problemColumns.min}
        max={CONTENT_LIMITS.problemColumns.max}
        addLabel={t('console.content.problem.add')}
        emptyTitle={t('console.content.problem.empty')}
        emptyBody={t('console.content.problem.emptyBody')}
      />
    </Section>
  );
}

export function StepsTab({ sp, base, issues, update }: TabProps) {
  const { t } = useTranslation();
  return (
    <Section title={sp.titles.steps || t('console.content.tabs.steps')} description={t('console.content.steps.hint')}>
      <ColumnListEditor
        rows={sp.steps}
        onChange={(steps) => update((s) => ({ ...s, steps }))}
        path={`${base}.steps`}
        issues={issues}
        nameLabel={t('console.content.steps.phaseName')}
        rowTitle={(n) => t('console.content.steps.phase', { n })}
        chipFields={[{ key: 'presets', label: t('console.content.steps.chips') }]}
        newRow={() => ({ label: '', presets: [] })}
        min={CONTENT_LIMITS.stepColumns.min}
        max={CONTENT_LIMITS.stepColumns.max}
        addLabel={t('console.content.steps.add')}
        emptyTitle={t('console.content.steps.empty')}
      />
    </Section>
  );
}

export function PlanTab({ sp, base, issues, update }: TabProps) {
  const { t } = useTranslation();
  return (
    <Section title={sp.titles.plan || t('console.content.tabs.plan')} description={t('console.content.plan.hint')}>
      <ColumnListEditor
        rows={sp.plan}
        onChange={(plan) => update((s) => ({ ...s, plan }))}
        path={`${base}.plan`}
        issues={issues}
        nameLabel={t('console.content.plan.rowName')}
        rowTitle={(n) => t('console.content.plan.row', { n })}
        chipFields={[
          { key: 'presets', label: t('console.content.plan.options') },
          { key: 'why', label: t('console.content.plan.why'), hint: t('console.content.plan.whyHint') },
        ]}
        newRow={() => ({ label: '', presets: [], why: [] })}
        min={CONTENT_LIMITS.planRows.min}
        max={CONTENT_LIMITS.planRows.max}
        addLabel={t('console.content.plan.add')}
        emptyTitle={t('console.content.plan.empty')}
        emptyBody={t('console.content.plan.emptyBody')}
      />
    </Section>
  );
}

/* ------------------------------ Findings, complaints, case types ------------------------------ */

export function FindingsTab({ sp, base, issues, update }: TabProps) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Section title={t('console.content.findings.title')} description={t('console.content.findings.hint')}>
        <ChipEditor label={t('console.content.findings.title')} values={sp.findings} onChange={(findings) => update((s) => ({ ...s, findings }))} path={`${base}.findings`} issues={issues} maxLen={T} />
      </Section>
      <Section title={t('console.content.complaints.title')} description={t('console.content.complaints.hint')}>
        <ChipEditor label={t('console.content.complaints.title')} values={sp.cc} onChange={(cc) => update((s) => ({ ...s, cc }))} path={`${base}.cc`} issues={issues} maxLen={T} />
      </Section>
    </div>
  );
}

export function CaseTypesTab({ sp, base, issues, update }: TabProps) {
  const { t } = useTranslation();
  return (
    <Section title={t('console.content.caseTypes.title')} description={t('console.content.caseTypes.hint')}>
      <ChipEditor
        label={t('console.content.caseTypes.title')}
        values={sp.caseTypes}
        onChange={(caseTypes) => update((s) => ({ ...s, caseTypes }))}
        path={`${base}.caseTypes`}
        issues={issues}
        maxLen={T}
        minItems={CONTENT_LIMITS.caseTypes.min}
        maxItems={CONTENT_LIMITS.caseTypes.max}
        note={
          <Callout tone="warn" className="mt-2 flex items-start gap-2">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{t('console.content.caseTypes.warning')}</span>
          </Callout>
        }
      />
    </Section>
  );
}

/* ------------------------------ Widgets ------------------------------ */

export function WidgetsTab({ sp, base, issues, update }: TabProps) {
  const { t, i18n } = useTranslation();
  const unknown = unknownWidgets(sp.widgets);
  return (
    <Section title={t('console.content.widgets.title')} description={t('console.content.widgets.hint')}>
      <div data-path={`${base}.widgets`} className="flex flex-col gap-4">
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {KNOWN_WIDGET_IDS.map((w) => (
            <li key={w} className="rounded-xl border border-line px-3 py-2.5 hover:bg-surface-2/60" data-path={sp.widgets.includes(w) ? `${base}.widgets.${sp.widgets.indexOf(w)}` : undefined}>
              <Checkbox checked={sp.widgets.includes(w)} onChange={(on) => update((s) => ({ ...s, widgets: toggleWidget(s.widgets, w, on) }))}>
                <span className="min-w-0">
                  <span className="block">{widgetName(w, i18n.language)}</span>
                  <span className="block text-[12.5px] font-normal text-ink-3">{widgetHelp(w, i18n.language)}</span>
                </span>
              </Checkbox>
            </li>
          ))}
        </ul>
        {unknown.length > 0 && (
          <Callout tone="warn">
            <p>{t('console.content.widgets.unknown', { ids: unknown.join(', ') })}</p>
            <button type="button" className="mt-1 min-h-9 text-[13px] font-bold underline" onClick={() => update((s) => ({ ...s, widgets: s.widgets.filter(isKnownWidget) }))}>
              {t('console.content.widgets.removeUnknown')}
            </button>
          </Callout>
        )}
        <IssueLine code={issues[`${base}.widgets`]} />
      </div>
    </Section>
  );
}
