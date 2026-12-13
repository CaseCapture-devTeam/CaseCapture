import { Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Info, Stethoscope } from 'lucide-react';
import { isPlanStepWidget } from '@casecapture/shared';
import { useEditor, useSpecialties, getSpecialty } from '@/app/stores';
import { caseToolIds, ensureTools, toolsLoaded } from '@/features/specialties/widgets/registry';
import { widgetEditor } from '@/features/specialties/widgets/editors';
import { WIDGET_DEFS } from '@/features/specialties/widgets/defs';
import { effectiveTool, removedWithData, stampFor, toolHasData } from '@/features/specialties/widgets/effective';
import { pick } from '@/features/specialties/widgets/schema';
import { trackClinicalWidget } from '@/features/sync/caseEvents';
import { currentGlobalFeatures } from '@/features/appconfig/store';
import { writeToolOnDraft } from '../cycle/sync';
import { Card, EmptyState, SectionTitle } from '@/ui/primitives';
import { FoldToggle } from '@/ui/fold';

/** Shown while a tool's form is being loaded (it is fetched the first time a specialty's Clinical step opens). */
function EditorLoading() {
  const { t } = useTranslation();
  return (
    <div data-clinical-loading role="status" aria-live="polite" className="flex items-center gap-3 py-6 text-[13px] text-ink-3">
      <span className="size-5 animate-spin rounded-full border-2 border-line border-t-accent" aria-hidden />
      {t('common.loading')}
    </div>
  );
}

/**
 * What the Clinical records step and the Diagnose chapter's Records share: the tools of the case (the specialty's, plus a removed one that still holds data), the form of a tool
 * (never rebuilt: see the rule in widgets/editors.tsx) and the name of a tool. The form saves into the case together with what the record implies for the diagnosis.
 */
export function useClinicalTools() {
  const { t, i18n } = useTranslation();
  const c = useEditor((s) => s.c)!;
  // the dentist's templates (they can change, or finish loading, while a case is open)
  useSpecialties((s) => s.custom);
  const sp = getSpecialty(c.specialty);
  // Cases saved before clinical widgets existed have no `widgets` object.
  const widgets = c.widgets ?? {};
  // Tools that live in the Treatment plan step (the planning tooth chart) are not part of this step.
  const ids = sp.widgets.filter((id) => !isPlanStepWidget(id) && widgetEditor(id));
  // A removed tool that held data stays on screen for this visit even when its data is cleared while it is being edited.
  const seen = useRef(new Set<string>());
  // A template that dropped a tool still shows it for a case that holds data in it (read-only notice; the form opens on request).
  for (const id of removedWithData(sp, widgets)) seen.current.add(id);
  const removed = [...seen.current].filter((id) => !sp.widgets.includes(id) && !!sp.clinical && !isPlanStepWidget(id) && widgetEditor(id));
  const lang: 'en' | 'ar' = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set());

  // The tools of this case are loaded when it opens; a template that changes or finishes loading afterwards (a tool it adds) is loaded here.
  const needed = caseToolIds(c, sp.widgets);
  const [, setLoaded] = useState(0);
  const wanted = needed.join('|');
  useEffect(() => {
    if (toolsLoaded(needed)) return;
    let live = true;
    ensureTools(needed).then(
      () => live && setLoaded((n) => n + 1),
      (e: unknown) => console.error('clinical tools did not load', e),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  const form = (id: string) => {
    const Editor = widgetEditor(id)!;
    return (
      <Suspense fallback={<EditorLoading />}>
        <Editor
          value={widgets[id]}
          onChange={(v) => {
            const first = !toolHasData(sp, id, widgets[id]) && toolHasData(sp, id, v);
            // Typing in a field coalesces into one undo step; every other change is its own step.
            // With the connected flow on, what the record implies is written into the diagnosis in this same update (one Undo takes both back).
            useEditor.getState().update((d) => {
              writeToolOnDraft(d, id, stampFor(sp, id, v, widgets[id]), currentGlobalFeatures().cycle);
            }, `widget.${id}`);
            if (first) void trackClinicalWidget(c, id);
          }}
          specialty={c.specialty}
        />
      </Suspense>
    );
  };
  const name = (id: string): string => {
    const def = effectiveTool(sp, id)?.def ?? WIDGET_DEFS[id];
    return def?.name ? pick(def.name, lang) : '';
  };
  const toggleEditing = (id: string) =>
    setEditing((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return { t, c, sp, widgets, ids, removed, form, name, lang, editing, toggleEditing };
}

/** The note under a tool the template dropped but the case still holds data in: what it means, and the button that shows or hides its form. */
export function RemovedNotice({ open, onToggle, controls }: { open: boolean; onToggle: () => void; controls: string }) {
  const { t } = useTranslation();
  return (
    <div role="note" className="mb-3 flex items-start gap-2.5 rounded-xl border border-accent/30 bg-accent-soft/40 p-3 text-[13px] text-ink-2">
      <Info className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
      <div className="min-w-0">
        <p className="font-semibold text-ink">{t('clinical.removedTitle')}</p>
        <p className="mt-0.5">{t('clinical.removedBody')}</p>
        <FoldToggle className="mt-2" open={open} controls={controls} onClick={onToggle} word={open ? t('clinical.removedHide') : t('clinical.removedEdit')} />
      </div>
    </div>
  );
}

export function ClinicalStep() {
  const { t, ids, removed, form, name, editing, toggleEditing } = useClinicalTools();
  const title = (id: string) => (name(id) ? <h3 className="mb-3 text-[14.5px] font-bold text-ink">{name(id)}</h3> : null);

  return (
    <div className="flex flex-col gap-6">
      <SectionTitle title={t('steps.clinical')} subtitle={t('clinical.subtitle')} />
      {ids.length === 0 && removed.length === 0 ? (
        <EmptyState icon={<Stethoscope className="size-6" />} title={t('clinical.subtitle')} />
      ) : (
        <>
          {ids.map((id) => (
            <Card key={id} className="p-4 sm:p-5">
              {title(id)}
              {form(id)}
            </Card>
          ))}
          {removed.map((id) => {
            const open = editing.has(id);
            return (
              <Card key={id} data-removed-tool={id} className="p-4 sm:p-5">
                {title(id)}
                <RemovedNotice open={open} onToggle={() => toggleEditing(id)} controls={`removed-form-${id}`} />
                {open && <div id={`removed-form-${id}`}>{form(id)}</div>}
              </Card>
            );
          })}
        </>
      )}
    </div>
  );
}
