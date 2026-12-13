import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';
import { Callout } from '@/features/admin/ui/States';
import type { RemovedItem } from './usage';

/**
 * A gentle note under the tabs: "3 cases use this column; their content stays in those cases". Shown only for things the
 * dentist removed that existing cases still hold something under.
 */
export function RemovedNotice({ items, kind }: { items: RemovedItem[]; kind: 'columns' | 'rows' | 'types' | 'photos' }) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  const shown = items.slice(0, 5);
  const footer = { columns: t('specialtyTemplates.removedColumns'), rows: t('specialtyTemplates.removedRows'), types: t('specialtyTemplates.removedTypes'), photos: t('specialtyTemplates.removedPhotos') };
  return (
    <Callout tone="info" className="flex items-start gap-2.5">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">
        <p className="font-semibold">{t('specialtyTemplates.removedTitle')}</p>
        <ul className="mt-1 list-disc ps-4 font-normal">
          {shown.map((it) => (
            <li key={it.name}>{kind === 'photos' ? t('specialtyTemplates.usedByPhotos', { name: it.name, count: it.count }) : t('specialtyTemplates.usedBy', { name: it.name, count: it.count })}</li>
          ))}
          {items.length > shown.length && <li>…</li>}
        </ul>
        <p className="mt-1 font-normal">{footer[kind]}</p>
      </div>
    </Callout>
  );
}
