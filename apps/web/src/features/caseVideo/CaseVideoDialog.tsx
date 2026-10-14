import { useTranslation } from 'react-i18next';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { Dialog } from '@/ui/overlays';
import { CaseVideoPanel } from './CaseVideoCard';

/** The case video from the case menu: the same panel as on the export page, in a dialog (closing it while the film is made cancels it). */
export function CaseVideoDialog({ open, onOpenChange, c, sp, photos }: { open: boolean; onOpenChange: (o: boolean) => void; c: CaseRecord; sp: Specialty; photos: readonly PhotoRecord[] }) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('caseVideo.title')} description={t('caseVideo.subtitle')} size="md">
      <CaseVideoPanel c={c} sp={sp} photos={photos} bare />
    </Dialog>
  );
}
