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
import { Button, Card, Field, IconButton, Input, SectionTitle, Segmented } from '@/ui/primitives';
import { ChipInput, type ChipValue } from '@/ui/ChipInput';
import { PlanChartCard, showsPlanChart } from './PlanChartCard';

export function PlanStep() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const ctx = caseValues(c);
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
  const caseTypeCard = (
    <Card key="casetype" className="p-4 sm:p-5">
      <Field label={t('patient.casetype')}>
        <Segmented
          value={c.casetype}
          onChange={(v) =>
            useEditor.getState().update((d) => {
              d.casetype = v;
            })
          }
          options={sp.caseTypes.map((x) => ({ value: x, label: x }))}
          className="flex-wrap"
        />
      </Field>
    </Card>
  );

  return (
    <div className="flex flex-col gap-6">
      <SectionTitle title={t('steps.plan')} subtitle={t('plan.subtitle')} />

      {showsPlanChart(sp, c.widgets) && <PlanChartCard />}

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
