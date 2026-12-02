/**
 * "Select teeth" (new design): one button above the chart. While it is on, taps tick and untick teeth (nothing opens), and the bar shows how many
 * are ticked with Choose (ONE pop-up for all of them) and Cancel. Shared by the findings chart and the planning chart.
 */
import { useTranslation } from 'react-i18next';
import { ListChecks } from 'lucide-react';
import { Button } from '@/ui/primitives';

export function SelectTeethBar({ picking, count, onStart, onChoose, onCancel }: { picking: boolean; count: number; onStart: () => void; onChoose: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  if (!picking) {
    return (
      <div className="mb-2 flex justify-center" data-select-teeth>
        <Button variant="secondary" size="sm" icon={<ListChecks className="size-4" />} onClick={onStart} className="pointer-coarse:min-h-11">
          {t('widgets.teeth.select.start')}
        </Button>
      </div>
    );
  }
  return (
    <div role="status" aria-live="polite" className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent bg-accent-soft px-3 py-2" data-select-teeth="on">
      <span className="text-[13.5px] font-semibold text-accent-text">{count > 0 ? t('widgets.teeth.select.chosen', { count }) : t('widgets.teeth.select.none')}</span>
      <span className="flex gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel} className="pointer-coarse:min-h-11">
          {t('widgets.teeth.select.cancel')}
        </Button>
        <Button variant="primary" size="sm" disabled={count === 0} onClick={onChoose} className="pointer-coarse:min-h-11" data-select-choose>
          {t('widgets.teeth.select.choose')}
        </Button>
      </span>
    </div>
  );
}
