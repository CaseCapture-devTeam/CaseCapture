import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditor, getSpecialty } from '@/app/stores';
import { specialtyTerm } from '@/features/specialties/terms';
import { caseValues } from '@/features/learning/engine';
import { Card, SectionTitle, cx } from '@/ui/primitives';
import { ChipInput, type ChipValue } from '@/ui/ChipInput';
import { slotKey } from '@/features/templates/identity';
import { renamedChip, restoreSlots, writeJourney } from '../journey';
import { carryRenameOnDraft } from './pointPhotoActions';
import { PointCameraButton, PointThumbs } from './PointPhotoStrip';
import { pointRefOf, type PointPhotoUi } from './pointRef';
import { Link2 } from 'lucide-react';
import { writtenFromRecords } from '../cycle/written';
import { KeyStar } from './KeyStar';
import { useEditorWords } from './useEditorWords';

/**
 * `embedded`: part of a bigger page (the Diagnose chapter's "Your diagnosis"): no page title, and each column is a plain box instead of a card.
 * `keyStar`: every chip gets the star that makes the problem a key finding (the connected flow's problem list).
 * `pointPhotos`: every chip is a row with its camera button and the small pictures of its photos (the Diagnose chapter's "Your diagnosis").
 */
export function ColumnsStep({ kind, embedded = false, keyStar = false, pointPhotos }: { kind: 'problem' | 'steps'; embedded?: boolean; keyStar?: boolean; pointPhotos?: PointPhotoUi }) {
  const { t, i18n } = useTranslation();
  const { say } = useEditorWords();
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
      const prev = (d[kind][slot] ?? []).map((x) => x.text);
      d[kind][slot] = values.map((v) => ({ text: v.text, hl: !!v.hl }));
      // A typed problem that was renamed keeps its photos.
      if (kind === 'problem') {
        const rename = renamedChip(prev, values.map((v) => v.text));
        if (rename) carryRenameOnDraft(d, rename.from, rename.to);
      }
      // A stage removed from this case (in the journey) comes back when steps are typed into it here: nothing is typed into a stage that is not shown.
      if (kind === 'steps' && values.length && d.journey?.hidden?.length) writeJourney(d, restoreSlots(d.journey, [slot]));
    });
  };

  return (
    <div className="flex flex-col gap-6">
      {!embedded && <SectionTitle title={title} subtitle={subtitle} />}
      {/* the page's width is not what matters inside "Your diagnosis" (a half-width card from the `xl` width): its own width decides how many columns fit; a row with photos needs room, so those columns come later */}
      <div className={embedded ? '@container' : undefined}>
      <div className={cx('grid gap-4', kind === 'problem' && (embedded ? (pointPhotos ? '@[44rem]:grid-cols-2' : '@[26rem]:grid-cols-2 @[40rem]:grid-cols-3') : 'md:grid-cols-2'))}>
        {columns.map((col, i) => {
          if (!col.label.trim()) return null;
          const slot = slotKey(col, i);
          const values: ChipValue[] = (record[slot] ?? []).map((tag) => ({ text: tag.text, hl: tag.hl }));
          const label = specialtyTerm(col.label.trim(), i18n.language);
          return (
            <Box key={i} embedded={embedded} container={!!pointPhotos}>
              <div className="mb-3 flex items-center gap-2.5">
                {kind === 'steps' && (
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-[12px] font-bold text-accent-text">
                    {i + 1}
                  </span>
                )}
                <h3 className="text-[14.5px] font-bold text-ink">{label}</h3>
              </div>
              <ChipInput
                field={`${c.specialty}|${kind}.${slot}`}
                presets={col.presets}
                label={label}
                values={values}
                onChange={(next) => setColumn(slot, next)}
                labelOf={(v) => say(v.text)}
                highlightable
                reorderable
                editable
                suggest={stepPool}
                context={ctx}
                rows={!!pointPhotos}
                chipAction={
                  pointPhotos || keyStar
                    ? (v) => (
                        <>
                          {pointPhotos && <PointCameraButton point={pointRefOf(pointPhotos.points, v.text)} onOpen={pointPhotos.onAdd} className="ms-auto @[28rem]:ms-1" />}
                          {keyStar && <KeyStar slot={slot} text={v.text} />}
                        </>
                      )
                    : undefined
                }
                renderChipBelow={pointPhotos ? (v) => <PointThumbs point={pointRefOf(pointPhotos.points, v.text)} className="px-3 pb-1 pt-1.5" /> : undefined}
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
function Box({ embedded, container, children }: { embedded: boolean; container?: boolean; children: ReactNode }) {
  // `container`: the rows inside decide how to lay out by the width of THIS box (a point with photos needs room), not by the width of the whole list.
  return embedded ? <div className={cx('rounded-xl border border-line p-3 sm:p-4', container && '@container')}>{children}</div> : <Card className="p-4 sm:p-5">{children}</Card>;
}
