import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { CaseRecord } from '@/domain/types';
import { confirmDialog, toast } from '@/ui/overlays';
import { duplicateGated } from '@/features/sync/gate';
import { deleteCaseForever, restoreCase, trashCase } from './repo';
import type { CaseActions } from './CaseCard';

export function useCaseActions(): CaseActions {
  const { t } = useTranslation();
  const nav = useNavigate();
  return {
    async duplicate(c: CaseRecord) {
      const id = await duplicateGated(c.id, false);
      if (id) toast(t('library.duplicated'), { tone: 'ok', action: { label: t('common.open'), run: () => nav(`/cases/${id}`) } });
    },
    async template(c: CaseRecord) {
      const id = await duplicateGated(c.id, true);
      if (id) {
        toast(t('library.templated'), { tone: 'ok' });
        nav(`/cases/${id}/photos`);
      }
    },
    async trash(c: CaseRecord) {
      await trashCase(c.id);
      toast(t('library.trashed'), { action: { label: t('common.undo'), run: () => void restoreCase(c.id) } });
    },
    async restore(c: CaseRecord) {
      await restoreCase(c.id);
    },
    async destroy(c: CaseRecord) {
      if (await confirmDialog({ title: t('library.deleteForever'), body: t('library.confirmDeleteForever'), danger: true, confirmLabel: t('common.delete') })) {
        await deleteCaseForever(c.id);
        toast(t('library.deletedForever'));
      }
    },
  };
}
