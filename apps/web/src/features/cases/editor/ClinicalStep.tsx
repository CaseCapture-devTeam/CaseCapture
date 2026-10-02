import { useTranslation } from 'react-i18next';
import { Stethoscope } from 'lucide-react';
import { useEditor, getSpecialty } from '@/app/stores';
import { WIDGET_EDITORS } from '@/features/specialties/widgets/editors';
import { WIDGET_DEFS, widgetHasData } from '@/features/specialties/widgets/defs';
import { pick } from '@/features/specialties/widgets/schema';
import { trackClinicalWidget } from '@/features/sync/caseEvents';
import { Card, EmptyState, SectionTitle } from '@/ui/primitives';

export function ClinicalStep() {
  const { t, i18n } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const ids = sp.widgets.filter((id) => WIDGET_EDITORS[id]);
  // Cases saved before clinical widgets existed have no `widgets` object.
  const widgets = c.widgets ?? {};
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';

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
              {def?.name && <h3 className="mb-3 text-[14.5px] font-bold text-ink">{pick(def.name, lang)}</h3>}
              <Editor
                value={widgets[id]}
                onChange={(v) => {
                  const first = !widgetHasData(id, widgets[id]) && widgetHasData(id, v);
                  // Typing in a field coalesces into one undo step; every other change is its own step.
                  useEditor.getState().update((d) => {
                    d.widgets = { ...(d.widgets ?? {}), [id]: v };
                  }, `widget.${id}`);
                  if (first) void trackClinicalWidget(c, id);
                }}
                specialty={c.specialty}
              />
            </Card>
          );
        })
      )}
    </div>
  );
}
