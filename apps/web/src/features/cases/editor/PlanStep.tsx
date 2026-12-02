import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react';
import { useEditor, getSpecialty } from '@/app/stores';
import { caseValues } from '@/features/learning/engine';
import { planLearnKeys } from './planKeys';
import { isDiagnosisRow } from '@/features/export/planRows';
import { uid } from '@/lib/text';
import { matchPlanRow } from '@/features/templates/identity';
import type { PlanRow } from '@/domain/types';
import { Button, Card, Field, IconButton, Input, SectionTitle, cx } from '@/ui/primitives';
import { useAccountPref } from '@/features/prefs/accountPref';
import { NUMBERING_SYSTEMS } from '@/features/specialties/widgets/teeth/numbering';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { caseTypeHint } from './caseTypeHint';
import { ChipInput, type ChipValue } from '@/ui/ChipInput';
import { useEditorWords } from './useEditorWords';
import { PlanChartCard, showsPlanChart } from './PlanChartCard';
import { PatientPageUpdateBar } from '@/features/patientPage/ui';
import { ShareUpdateBar } from '@/features/share/ShareUpdateBar';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

/** `embedded`: part of the Plan chapter (the chart and the page title are the chapter's own): only the case type and the plan rows. */
export function PlanStep({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useTranslation();
  const { say } = useEditorWords();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const ctx = caseValues(c);
  const [numbering] = useAccountPref('toothNumbering');
  const hint = caseTypeHint(sp, c, planChartContext(c.widgets, parseToothPlan(c.widgets?.teethPlan), numbering && NUMBERING_SYSTEMS.includes(numbering) ? numbering : defaultSystem()).system);
  // The preset each row matched, remembered while the dentist renames it, so its learned chips stay put.
  const presetOfRow = useRef(new Map<string, string>());
  useEffect(() => {
    c.plan.forEach((row) => {
      const m = matchPlanRow(sp.plan, row.label);
      if (m) presetOfRow.current.set(row.id, m.key ?? m.label);
    });
  });

  const setRows = (fn: (rows: PlanRow[]) => PlanRow[]) => {
    useEditor.getState().update((d) => {
      d.plan = fn(d.plan);
    });
  };

  const updateRow = (i: number, patch: Partial<PlanRow>, coalesce?: string) => {
    useEditor.getState().update((d) => {
      d.plan[i] = { ...d.plan[i], ...patch };
    }, coalesce);
  };

  const removeRow = (i: number) => setRows((rows) => rows.filter((_, j) => j !== i));
  const moveRow = (i: number, dir: -1 | 1) =>
    setRows((rows) => {
      const j = i + dir;
      if (j < 0 || j >= rows.length) return rows;
      const next = [...rows];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const addRow = () => setRows((rows) => [...rows, { id: uid(6), label: '', values: [] }]);

  // Case type sits right after the diagnosis row (as on the treatment-plan slide), or first when there is none.
  const diagIdx = c.plan.findIndex((r) => isDiagnosisRow(r.label));
  const setCaseType = (v: string) =>
    useEditor.getState().update((d) => {
      d.casetype = v;
    });
  const caseTypeCard = (
    <Card key="casetype" className="p-4 sm:p-5">
      <Field label={t('patient.casetype')}>
        <div className="flex flex-col gap-2">
          {/* A toggle group, not a choice that is always made: tapping the chosen type again clears it (a case has no type until the dentist picks one). */}
          <div role="group" aria-label={t('patient.casetype')} className="flex flex-wrap gap-2">
            {sp.caseTypes.map((x) => {
              const on = c.casetype === x;
              return (
                <button
                  key={x}
                  type="button"
                  aria-pressed={on}
                  data-case-type={x}
                  onClick={() => setCaseType(on ? '' : x)}
                  className={cx(
                    'min-h-11 rounded-xl border px-3.5 text-[13.5px] font-semibold outline-none transition-colors',
                    'focus-visible:ring-[3px] focus-visible:ring-accent/50',
                    on ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink',
                  )}
                >
                  {x}
                </button>
              );
            })}
          </div>
          {!c.casetype.trim() && (
            <p data-case-type-unset className="text-[12.5px] text-ink-3">
              {t('plan.caseTypeUnset')}
            </p>
          )}
          {hint && (
            <p data-case-type-hint className="flex flex-wrap items-center gap-x-2 text-[12.5px] text-ink-3">
              <span>{hint.kind === 'extraction' ? t('plan.caseTypeHintExtraction', { teeth: `⁦${hint.teeth.join(', ')}⁩` }) : t('plan.caseTypeHintNone')}</span>
              <button
                type="button"
                onClick={() => setCaseType(hint.type)}
                className="min-h-6 rounded font-semibold text-accent-text underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-accent/50 pointer-coarse:min-h-11"
              >
                {t('plan.caseTypeUse', { type: hint.type })}
              </button>
            </p>
          )}
        </div>
      </Field>
    </Card>
  );

  return (
    <div className="flex flex-col gap-6">
      {!embedded && <SectionTitle title={t('steps.plan')} subtitle={t('plan.subtitle')} />}

      {!embedded && showsPlanChart(sp, c.widgets) && (
        <>
          <PlanChartCard />
          <PatientPageUpdateBar />
          <ShareUpdateBar />
        </>
      )}

      <div className="flex flex-col gap-4">
        {diagIdx < 0 && caseTypeCard}
        {c.plan.map((row, i) => {
          const match = matchPlanRow(sp.plan, row.label);
          const values: ChipValue[] = row.values.map((v) => ({ text: v }));
          const keys = planLearnKeys(
            c.specialty,
            sp.plan,
            row,
            i,
            presetOfRow.current.get(row.id),
          );
          const card = (
            <Card key={row.id} className="p-4 sm:p-5">
              <div className="mb-2.5 flex items-center gap-1.5">
                <Input
                  value={row.label}
                  placeholder={t('plan.rowLabel')}
                  aria-label={t('plan.rowLabel')}
                  onChange={(e) => updateRow(i, { label: e.target.value }, `plan.label.${row.id}`)}
                  className="h-9 flex-1 font-semibold pointer-coarse:h-11"
                />
                <IconButton label={t('photos.earlier')} size="sm" disabled={i === 0} onClick={() => moveRow(i, -1)}>
                  <ChevronUp className="size-4" />
                </IconButton>
                <IconButton label={t('photos.later')} size="sm" disabled={i === c.plan.length - 1} onClick={() => moveRow(i, 1)}>
                  <ChevronDown className="size-4" />
                </IconButton>
                <IconButton label={t('plan.removeRow')} size="sm" onClick={() => removeRow(i)}>
                  <Trash2 className="size-4" />
                </IconButton>
              </div>
              <ChipInput
                field={keys.field}
                suggest={{ alsoFields: keys.alsoFields }}
                presets={match?.presets ?? []}
                label={row.label || t('plan.rowLabel')}
                values={values}
                onChange={(next) => updateRow(i, { values: next.map((v) => v.text) })}
                labelOf={(v) => say(v.text)}
                context={ctx}
                placeholder={t('plan.valuePh')}
              />
            </Card>
          );
          return i === diagIdx ? [card, caseTypeCard] : card;
        })}
      </div>

      <Button variant="secondary" icon={<Plus className="size-4" />} onClick={addRow} className="self-start">
        {t('plan.addRow')}
      </Button>
    </div>
  );
}
