import { useCallback } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Lock } from 'lucide-react';
import { getSpecialty } from '@/app/stores';
import { Card, EmptyState, SectionTitle } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { useTemplatesAccess } from './access';
import { TEMPLATES_ROUTE, templatesRoute } from './links';
import { useTemplateSession } from './session';
import { resetTemplate, restoreTemplate } from './repo';
import SpecialtyList from './SpecialtyList';
import TemplateEditor, { isTemplateTab } from './TemplateEditor';

/** What a dentist sees when their plan or the owner's switch keeps them from changing specialty templates. */
function Locked({ lock }: { lock: 'plan' | 'global' }) {
  const { t } = useTranslation();
  return (
    <Card className="p-2">
      <EmptyState
        icon={<Lock className="size-6" aria-hidden />}
        title={lock === 'plan' ? t('specialtyTemplates.lockedPlanTitle') : t('specialtyTemplates.lockedGlobalTitle')}
        body={lock === 'plan' ? t('specialtyTemplates.lockedPlanBody') : t('specialtyTemplates.lockedGlobalBody')}
        action={
          lock === 'plan' ? (
            <Link to="/subscription" className="inline-flex h-10 items-center rounded-[10px] bg-accent px-4 text-sm font-semibold text-on-accent shadow-sm hover:bg-accent-hover pointer-coarse:h-11">
              {t('specialtyTemplates.seePlans')}
            </Link>
          ) : undefined
        }
      />
    </Card>
  );
}

/** Settings > My specialty templates: the list of specialties, and the editor of the one that is open. */
export default function TemplatesPage() {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const access = useTemplatesAccess();
  const [params, setParams] = useSearchParams();
  const id = params.get('specialty');
  const rawTab = params.get('tab');
  const tab = isTemplateTab(rawTab) ? rawTab : 'problem';

  const open = useCallback((specialtyId: string) => nav(templatesRoute(specialtyId)), [nav]);
  const close = useCallback(() => nav(TEMPLATES_ROUTE, { replace: true }), [nav]);

  /** Reset to standard: ask, delete the dentist's copy, and offer Undo for a few seconds. */
  const reset = useCallback(
    async (specialtyId: string) => {
      const name = getSpecialty(specialtyId);
      const label = i18n.language === 'ar' ? name.nameAr : name.name;
      const ok = await confirmDialog({
        title: t('specialtyTemplates.resetTitle', { name: label }),
        body: t('specialtyTemplates.resetBody'),
        confirmLabel: t('specialtyTemplates.resetConfirm'),
        danger: true,
      });
      if (!ok) return;
      // Save whatever the editor still holds first, so that it cannot write the copy back after it is deleted.
      if (useTemplateSession.getState().id === specialtyId) await useTemplateSession.getState().close();
      const row = await resetTemplate(specialtyId);
      if (id) close();
      if (!row) return;
      toast(t('specialtyTemplates.resetDone', { name: label }), {
        tone: 'ok',
        action: {
          label: t('specialtyTemplates.undo'),
          run: () => {
            void restoreTemplate(row).then(() => toast(t('specialtyTemplates.restored', { name: label }), { tone: 'ok' }));
          },
        },
      });
    },
    [t, i18n.language, id, close],
  );

  return (
    <div className="flex flex-col gap-5">
      {!id && (
        <SectionTitle title={t('specialtyTemplates.title')} subtitle={t('specialtyTemplates.subtitle')} />
      )}
      {!access.allowed && access.lock ? (
        <Locked lock={access.lock} />
      ) : id ? (
        <TemplateEditor id={id} tab={tab} onTab={(k) => setParams({ specialty: id, tab: k }, { replace: true })} onDone={close} onReset={reset} />
      ) : (
        <SpecialtyList onOpen={open} onReset={(sid) => void reset(sid)} />
      )}
    </div>
  );
}
