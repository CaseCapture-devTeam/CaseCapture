import { useTranslation } from 'react-i18next';
import { Plus, TriangleAlert } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { withoutStep } from '../planTreatments';
import { useTreatments } from '../cycle/useTreatments';
import { addMissingStepsNow, undoIfLast } from './decideActions';

/** Treatments named in the note before "+n". */
const NAMED_MAX = 3;

/**
 * Track's safety net: every planned treatment already has its step (choosing it made one), so this is normally not there. When some treatment has none (a case planned before
 * steps were made by themselves, or a step the dentist took out by hand), the top of Track says so and one button adds them, with the same rules as choosing a treatment.
 */
export function MissingStepsNote() {
  const { t } = useTranslation();
  const view = useTreatments();
  const missing = view ? withoutStep(view.treatments) : [];
  if (!view || !missing.length) return null;
  const isolate = (s: string) => `⁨${s}⁩`;
  const names = missing.slice(0, NAMED_MAX).map((x) => isolate(x.label)).join(', ') + (missing.length > NAMED_MAX ? ` ${t('cycle.net.more', { count: missing.length - NAMED_MAX })}` : '');
  return (
    <div data-missing-steps role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-warn/40 bg-warn-soft px-4 py-3">
      <TriangleAlert className="size-5 shrink-0 text-warn" aria-hidden />
      <p className="min-w-0 flex-1 basis-56 break-words text-[13.5px] font-semibold text-ink">{t('cycle.net.text', { count: missing.length, names })}</p>
      <Button
        variant="secondary"
        size="sm"
        icon={<Plus className="size-4" aria-hidden />}
        className="min-h-11 max-sm:w-full"
        data-missing-add
        onClick={() => {
          const undo = undoIfLast();
          const made = addMissingStepsNow(view.ctx);
          if (!made.count) return;
          const stage = view.stages.find((s) => s.id === made.stageId)?.title ?? '';
          toast(made.count > 1 ? t('journey.planSteps.addedAll', { count: made.count }) : t('journey.planSteps.added', { stage }), { tone: 'ok', action: { label: t('common.undo'), run: undo } });
        }}
      >
        {t('cycle.net.add', { count: missing.length })}
      </Button>
    </div>
  );
}
