import { useTranslation } from 'react-i18next';
import { useEditor, getSpecialty } from '@/app/stores';
import { caseValues } from '@/features/learning/engine';
import { Card, SectionTitle, cx } from '@/ui/primitives';
import { ChipInput, type ChipValue } from '@/ui/ChipInput';
import { slotKey } from '@/features/templates/identity';
import { restoreSlots, writeJourney } from '../journey';

export function ColumnsStep({ kind }: { kind: 'problem' | 'steps' }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const columns = sp[kind];
  const record = c[kind];
  const ctx = caseValues(c);
  // Every step column suggests from all of the dentist's chips in this specialty, not only its own column.
  const stepPool = kind === 'steps' ? { pool: `${c.specialty}|`, poolPresets: columns.flatMap((col) => col.presets) } : undefined;
  const title = kind === 'problem' ? sp.titles.problem : sp.titles.steps;
  const subtitle = kind === 'problem' ? t('problem.subtitle') : t('stepsPage.subtitle');

  // Text is kept under the column's slot: its position, unless the dentist's own template gave it a fixed one.
  const setColumn = (slot: string, values: ChipValue[]) => {
    useEditor.getState().update((d) => {
      d[kind][slot] = values.map((v) => ({ text: v.text, hl: !!v.hl }));
      // A stage removed from this case (in the journey) comes back when steps are typed into it here: nothing is typed into a stage that is not shown.
      if (kind === 'steps' && values.length && d.journey?.hidden?.length) writeJourney(d, restoreSlots(d.journey, [slot]));
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <SectionTitle title={title} subtitle={subtitle} />
      <div className={cx('grid gap-4', kind === 'problem' && 'md:grid-cols-2')}>
        {columns.map((col, i) => {
          if (!col.label.trim()) return null;
          const slot = slotKey(col, i);
          const values: ChipValue[] = (record[slot] ?? []).map((tag) => ({ text: tag.text, hl: tag.hl }));
          return (
            <Card key={i} className="p-4 sm:p-5">
              <div className="mb-3 flex items-center gap-2.5">
                {kind === 'steps' && (
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-[12px] font-bold text-accent-text">
                    {i + 1}
                  </span>
                )}
                <h3 className="text-[14.5px] font-bold text-ink">{col.label}</h3>
              </div>
              <ChipInput
                field={`${c.specialty}|${kind}.${slot}`}
                presets={col.presets}
                label={col.label}
                values={values}
                onChange={(next) => setColumn(slot, next)}
                highlightable
                reorderable
                editable
                suggest={stepPool}
                context={ctx}
              />
            </Card>
          );
        })}
      </div>
    </div>
  );
}
