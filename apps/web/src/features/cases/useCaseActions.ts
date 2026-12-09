import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { stepFor } from './editor/steps';
import { sharedCaseRoute } from '@/features/team/links';
import type { CaseRecord } from '@/domain/types';
import { confirmDialogWithOption, toast } from '@/ui/overlays';
import { driveDeleteOption } from '@/features/drive/deleteOption';
import { duplicateGated } from '@/features/sync/gate';
import { deleteCaseForever, restoreCase, trashCase } from './repo';
import type { CaseActions } from './CaseCard';
import { useSafeRunner } from './useSafeRunner';

/** What the case cards and rows can do. Every action reports a failure (toast) and ignores a second tap while it runs. */
export function useCaseActions(): CaseActions {
  const { t } = useTranslation();
  const nav = useNavigate();
  const cycle = useGlobalFeatures().cycle;
  const run = useSafeRunner();
  return {
    duplicate: (c: CaseRecord) =>
      void run(`duplicate:${c.id}`, async () => {
        const id = await duplicateGated(c.id, false);
        if (id) toast(t('library.duplicated'), { tone: 'ok', action: { label: t('common.open'), run: () => nav(`/cases/${id}`) } });
      }),
    template: (c: CaseRecord) =>
      void run(`template:${c.id}`, async () => {
        const id = await duplicateGated(c.id, true);
        if (id) {
          toast(t('library.templated'), { tone: 'ok' });
          nav(`/cases/${id}/photos`);
        }
      }),
    // The dialog lives on the export page of the case (it needs the case and its photos there); `?share=1` opens it on arrival.
    share: (c: CaseRecord) => nav(`/cases/${c.id}/export?share=1`),
    // The patient page's dialog lives in the editor (it needs the case and its photos): `?patientPage=1` opens it on arrival, on the treatment steps.
    patientPage: (c: CaseRecord) => nav(`/cases/${c.id}/${stepFor('steps', { cycle })}?patientPage=1`),
    // The team page of a shared case (the cards offer it only while the team switch is on).
    teamPage: (c: CaseRecord) => {
      if (c.team) nav(sharedCaseRoute(c.team.id));
    },
    trash: (c: CaseRecord) =>
      void run(`trash:${c.id}`, async () => {
        await trashCase(c.id);
        toast(t('library.trashed'), { action: { label: t('common.undo'), run: () => void run(`restore:${c.id}`, () => restoreCase(c.id)) } });
      }),
    restore: (c: CaseRecord) =>
      void run(`restore:${c.id}`, async () => {
        await restoreCase(c.id);
        toast(t('library.restored'), { tone: 'ok' });
      }),
    destroy: (c: CaseRecord) =>
      void run(`destroy:${c.id}`, async () => {
        const answer = await confirmDialogWithOption({ title: t('library.deleteForever'), body: t('library.confirmDeleteForever'), danger: true, confirmLabel: t('common.delete'), option: driveDeleteOption(1) });
        if (answer.ok) {
          await deleteCaseForever(c.id, { trashDriveFolder: answer.checked });
          toast(t('library.deletedForever'));
        }
      }),
  };
}
