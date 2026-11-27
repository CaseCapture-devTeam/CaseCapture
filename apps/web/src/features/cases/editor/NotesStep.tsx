import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditor } from '@/app/stores';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';
import type { NotesConfig } from '@/domain/types';
import { Card, Checkbox, Field, Input, SectionTitle, Switch, cx } from '@/ui/primitives';

export function NotesStep() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const notes = c.notes;
  const [rowsText, setRowsText] = useState(String(notes.rows));

  const patch = (fields: Partial<NotesConfig>) => {
    useEditor.getState().update((d) => {
      Object.assign(d.notes, fields);
    });
  };

  const commitRows = () => {
    let n = parseInt(rowsText, 10);
    if (!Number.isFinite(n)) n = notes.rows;
    n = Math.min(60, Math.max(4, n));
    setRowsText(String(n));
    patch({ rows: n });
  };

  const cols = [notes.date && t('notes.date'), notes.wire && t('notes.wire'), notes.next && t('notes.next')].filter(Boolean) as string[];

  // PROTOTYPE (simple screens): no repeated title; one plain sentence and the switch; the options appear only once the page is switched on, and the table preview is left out
  const simple = !!readDiagnoseProto();
  return (
    <div className="flex flex-col gap-6">
      {!simple && <SectionTitle title={t('notes.title')} subtitle={t('notes.subtitle')} />}

      <Card className="flex flex-col gap-3 p-4 sm:p-5">
        {simple && <p className="text-[14px] leading-snug text-ink-2">{pt('An optional lined page to print and write on during your visits. Leave it off if you do not need it.', 'صفحة مسطرة اختيارية للطباعة والكتابة عليها أثناء الزيارات. اتركها مغلقة إن لم تكن تحتاجها.')}</p>}
        <Switch checked={notes.include} onChange={(v) => patch({ include: v })} label={t('notes.include')} id="notes-include" />
      </Card>

      {(!simple || notes.include) && (
      <Card className={cx('p-4 transition-opacity duration-150 sm:p-5', !notes.include && 'opacity-50')}>
        <fieldset disabled={!notes.include} className="flex flex-col gap-5">
          <Field
            label={t('notes.rows')}
            hint={t('notes.rowsHint', { rows: notes.rows, pages: Math.ceil(notes.rows / 6) })}
            htmlFor="notes-rows"
          >
            <Input id="notes-rows" type="number" min={4} max={60} value={rowsText} onChange={(e) => setRowsText(e.target.value)} onBlur={commitRows} className="w-28" />
          </Field>

          <Field label={t('notes.columns')}>
            <div className="flex flex-wrap gap-x-5 gap-y-2.5">
              <Checkbox checked={notes.date} onChange={(v) => patch({ date: v })}>
                {t('notes.date')}
              </Checkbox>
              <Checkbox checked={notes.wire} onChange={(v) => patch({ wire: v })}>
                {t('notes.wire')}
              </Checkbox>
              <Checkbox checked={notes.next} onChange={(v) => patch({ next: v })}>
                {t('notes.next')}
              </Checkbox>
            </div>
            <p className="mt-2 text-[12.5px] leading-snug text-ink-3">{t('notes.always')}</p>
          </Field>

          <div className={cx(simple && 'hidden')}>
            <p className="mb-2 text-[13px] font-semibold text-ink-2">{t('notes.title')}</p>
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full min-w-[520px] border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-surface-2 text-ink-2">
                    <th className="border-e border-line px-2.5 py-2 text-start font-semibold">#</th>
                    {cols.map((col) => (
                      <th key={col} className="border-e border-line px-2.5 py-2 text-start font-semibold">
                        {col}
                      </th>
                    ))}
                    <th className="px-2.5 py-2 text-start font-semibold">{t('notes.procedureCol', 'Notes / procedure')}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="text-ink-3">
                    <td className="border-e border-t border-line px-2.5 py-2">1</td>
                    {cols.map((col) => (
                      <td key={col} className="border-e border-t border-line px-2.5 py-2">
                        —
                      </td>
                    ))}
                    <td className="border-t border-line px-2.5 py-2">—</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </fieldset>
      </Card>
      )}
    </div>
  );
}
