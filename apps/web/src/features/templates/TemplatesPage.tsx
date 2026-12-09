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
import { casesUsing, deleteOwnTemplate, resetTemplate, restoreTemplate, setTemplateHidden, undeleteOwnTemplate } from './repo';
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

/** A template's name in the dentist's language (an own template with no Arabic name shows its one name). */
const nameOf = (specialtyId: string, lang: string): string => {
  const sp = getSpecialty(specialtyId);
  return lang === 'ar' ? sp.nameAr || sp.name : sp.name;
};

/** Cases > My templates: the list of specialties, and the editor of the one that is open. */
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

  /** Take an own template off the New case list, or put it back. Cases that use it keep opening. */
  const hide = useCallback(
    async (specialtyId: string, hidden: boolean) => {
      const label = nameOf(specialtyId, i18n.language);
      const editing = useTemplateSession.getState().id === specialtyId;
      if (editing) await useTemplateSession.getState().flush();
      if (!(await setTemplateHidden(specialtyId, hidden))) return void toast(t('specialtyTemplates.state.error'), { tone: 'error' });
      if (editing) await useTemplateSession.getState().reload();
      toast(t(hidden ? 'specialtyTemplates.hiddenDone' : 'specialtyTemplates.shownDone', { name: label }), { tone: 'ok' });
    },
    [t, i18n.language],
  );

  /**
   * Delete an own template: only when no case on this device uses it. A template cases use cannot go (they would lose their lists), so the
   * dentist is offered "Hide from the New case list" instead. A deleted template can be brought back with Undo for a few seconds.
   */
  const remove = useCallback(
    async (specialtyId: string) => {
      const label = nameOf(specialtyId, i18n.language);
      const used = await casesUsing(specialtyId);
      if (used > 0) {
        const ok = await confirmDialog({
          title: t('specialtyTemplates.inUseTitle', { name: label }),
          body: t('specialtyTemplates.inUseBody', { count: used }),
          confirmLabel: t('specialtyTemplates.hideConfirm'),
          cancelLabel: t('specialtyTemplates.keepVisible'),
        });
        if (ok) await hide(specialtyId, true);
        return;
      }
      const ok = await confirmDialog({
        title: t('specialtyTemplates.deleteTitle', { name: label }),
        body: t('specialtyTemplates.deleteBody'),
        confirmLabel: t('specialtyTemplates.deleteConfirm'),
        danger: true,
      });
      if (!ok) return;
      // Save whatever the editor still holds first, so that it cannot write the template back after it is deleted.
      if (useTemplateSession.getState().id === specialtyId) await useTemplateSession.getState().close();
      const res = await deleteOwnTemplate(specialtyId);
      if (id) close();
      if (!res.ok) {
        // A case was made with it while the question was open.
        toast(t(res.reason === 'in_use' ? 'specialtyTemplates.inUseNow' : 'specialtyTemplates.state.error'), { tone: 'error' });
        return;
      }
      toast(t('specialtyTemplates.deleteDone', { name: label }), {
        tone: 'ok',
        action: {
          label: t('specialtyTemplates.undo'),
          run: () => {
            void undeleteOwnTemplate(res.row).then(() => toast(t('specialtyTemplates.restoredOwn', { name: label }), { tone: 'ok' }));
          },
        },
      });
    },
    [t, i18n.language, id, close, hide],
  );

  return (
    <div className="flex flex-col gap-5">
      {!id && (
        <SectionTitle title={t('specialtyTemplates.title')} subtitle={t('specialtyTemplates.subtitle')} />
      )}
      {!access.allowed && access.lock ? (
        <Locked lock={access.lock} />
      ) : id ? (
        <TemplateEditor id={id} tab={tab} onTab={(k) => setParams({ specialty: id, tab: k }, { replace: true })} onDone={close} onReset={reset} onDelete={remove} onHide={hide} />
      ) : (
        <SpecialtyList onOpen={open} onReset={(sid) => void reset(sid)} onDelete={(sid) => void remove(sid)} onHide={(sid, hidden) => void hide(sid, hidden)} />
      )}
    </div>
  );
}
