import { useTranslation } from 'react-i18next';
import { Stethoscope } from 'lucide-react';
import { useEditor, getSpecialty } from '@/app/stores';
import { WIDGET_EDITORS } from '@/features/specialties/widgets/editors';
import { WIDGET_DEFS } from '@/features/specialties/widgets/defs';
import { Card, EmptyState, SectionTitle } from '@/ui/primitives';

export function ClinicalStep() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const ids = sp.widgets.filter((id) => WIDGET_EDITORS[id]);

  return (
    <div className="flex flex-col gap-6">
      <SectionTitle title={t('steps.clinical')} subtitle={t('clinical.subtitle')} />
      {ids.length === 0 ? (
        <EmptyState icon={<Stethoscope className="size-6" />} title={t('clinical.subtitle')} />
      ) : (
        ids.map((id) => {
          const Editor = WIDGET_EDITORS[id];
          const def = WIDGET_DEFS[id];
          return (
            <Card key={id} className="p-4 sm:p-5">
              {def?.name && <h3 className="mb-3 text-[14.5px] font-bold text-ink">{def.name}</h3>}
              <Editor
                value={c.widgets[id] as never}
                onChange={(v) =>
                  useEditor.getState().update((d) => {
                    d.widgets[id] = v;
                  })
                }
                specialty={c.specialty}
              />
            </Card>
          );
        })
      )}
    </div>
  );
}
