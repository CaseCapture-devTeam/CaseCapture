import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditor, getSpecialty } from '@/app/stores';
import { caseValues } from '@/features/learning/engine';
import { Card, SectionTitle, cx } from '@/ui/primitives';
import { ChipInput, type ChipValue } from '@/ui/ChipInput';
import { slotKey } from '@/features/templates/identity';
import { restoreSlots, writeJourney } from '../journey';
import { Link2 } from 'lucide-react';
import { writtenFromRecords } from '../cycle/written';
import { KeyStar } from './KeyStar';

/**
 * `embedded`: part of a bigger page (the Diagnose chapter's "Your diagnosis"): no page title, and each column is a plain box instead of a card.
 * `keyStar`: every chip gets the star that makes the problem a key finding (the connected flow's problem list).
 */
export function ColumnsStep({ kind, embedded = false, keyStar = false }: { kind: 'problem' | 'steps'; embedded?: boolean; keyStar?: boolean }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const columns = sp[kind];
  const record = c[kind];
  const ctx = caseValues(c);
  // Every step column suggests from all of the dentist's chips in this specialty, not only its own column.
  const stepPool = kind === 'steps' ? { pool: `${c.specialty}|`, poolPresets: columns.flatMap((col) => col.presets) } : undefined;
  const title = kind === 'problem' ? sp.titles.problem : sp.titles.steps;
  // the connected flow's problem list marks the chips the records wrote with a small link
  const written = keyStar ? writtenFromRecords(c) : undefined;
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
      {!embedded && <SectionTitle title={title} subtitle={subtitle} />}
      {/* the page's width is not what matters inside "Your diagnosis" (a half-width card from the `xl` width): its own width decides how many columns fit */}
      <div className={embedded && keyStar ? '@container' : undefined}>
      <div className={cx('grid gap-4', kind === 'problem' && (embedded && keyStar ? '@[26rem]:grid-cols-2 @[40rem]:grid-cols-3' : 'md:grid-cols-2'))}>
        {columns.map((col, i) => {
          if (!col.label.trim()) return null;
          const slot = slotKey(col, i);
          const values: ChipValue[] = (record[slot] ?? []).map((tag) => ({ text: tag.text, hl: tag.hl }));
          return (
            <Box key={i} embedded={embedded}>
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
                chipAction={keyStar ? (v) => <KeyStar slot={slot} text={v.text} /> : undefined}
                renderChipExtra={written ? (v) => (written.has(v.text.trim().toLowerCase()) ? <Link2 aria-label={t('cycle.fromRecord')} role="img" className="size-3.5 shrink-0 opacity-80" /> : null) : undefined}
              />
            </Box>
          );
        })}
      </div>
      </div>
    </div>
  );
}

/** A column's frame: a card on its own page, a plain box inside a bigger card. */
function Box({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  return embedded ? <div className="rounded-xl border border-line p-3 sm:p-4">{children}</div> : <Card className="p-4 sm:p-5">{children}</Card>;
}
