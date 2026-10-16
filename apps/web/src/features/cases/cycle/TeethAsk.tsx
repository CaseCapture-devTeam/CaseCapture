import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { MouthChart } from '@/features/specialties/widgets/teeth/MouthChart';
import { QuickSelect } from '@/features/specialties/widgets/teeth/QuickSelect';
import { mouthRows } from '@/features/specialties/widgets/teeth/mouthMap';
import { compareFdi, dentitionNeeded, toothText, type Dentition, type NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';

/**
 * "Which teeth?": the question a problem pop-up asks when a TOOTH treatment (a crown, an extraction ...) is chosen for a problem that is not on a tooth. The same map as the tooth charts
 * and the step-teeth dialog (select only, Full mouth / Upper / Lower and the quadrants); a treatment that also serves the whole mouth (scaling, whitening) starts on Full mouth. Done stays
 * disabled until a tooth is picked, and the line beside it says why. Pure view: the parent writes the treatment.
 */
export function TeethAsk({ name, both, system, dentition: chartDentition, onBack, onDone }: { name: string; both: boolean; system: NumberingSystem; dentition: Dentition; onBack: () => void; onDone: (teeth: string[]) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<ReadonlySet<string>>(() => new Set(both ? mouthRows(chartDentition).flat() : []));
  const dentition = useMemo(() => {
    const needed = dentitionNeeded([...draft]);
    return chartDentition === 'mixed' || needed === chartDentition ? chartDentition : 'mixed';
  }, [chartDentition, draft]);
  const rows = useMemo(() => mouthRows(dentition), [dentition]);
  const sorted = [...draft].sort(compareFdi);
  const pickTooth = (fdi: string) =>
    setDraft((cur) => {
      const next = new Set(cur);
      if (next.has(fdi)) next.delete(fdi);
      else next.add(fdi);
      return next;
    });
  const label = (fdi: string) => t('widgets.teeth.toothAria', { n: system === 'FDI' ? fdi : `${toothText(fdi, system)} (FDI ${fdi})` });
  const everything = sorted.length > 0 && sorted.length === rows.flat().length;
  return (
    <div data-teeth-ask className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1">
        <Button variant="ghost" size="sm" className="min-h-11" icon={<ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={onBack} data-teeth-back>
          {t('cycle.other.teeth.back')}
        </Button>
        <h3 className="min-w-0 flex-1 text-[14px] font-bold leading-snug text-ink">
          <bdi>{t('cycle.other.teeth.title', { name })}</bdi>
        </h3>
      </div>
      {/* the question and the buttons keep their place; only the map scrolls when the sheet is short */}
      <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain pe-1">
      <QuickSelect rows={rows} selected={draft} onSelect={(teeth) => setDraft(new Set(teeth))} onClear={() => setDraft(new Set())} withClear={false} className="self-start" />
      <div className="rounded-xl border border-line bg-surface-2 p-2 sm:p-3" data-tooth-chart>
        <MouthChart
          dentition={dentition}
          system={system}
          selected={draft}
          label={label}
          onPick={pickTooth}
          onRange={(teeth) => setDraft((cur) => new Set([...cur, ...teeth]))}
          quadrants={{ onSelect: (teeth) => setDraft(new Set(teeth)) }}
          groupLabels={{ upper: t('widgets.teeth.upperTeeth'), lower: t('widgets.teeth.lowerTeeth') }}
        />
      </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-line pt-2">
        <p className="min-w-0 flex-1 text-[13px] font-semibold text-ink" aria-live="polite" data-teeth-status>
          {sorted.length ? (
            <>
              {everything ? t('widgets.teeth.quick.whole') : <span dir="ltr" className="tabular-nums">{t('cycle.other.teeth.selected', { teeth: sorted.map((f) => toothText(f, system)).join(', ') })}</span>}
            </>
          ) : (
            <span className="text-ink-2">{t('cycle.other.teeth.pick', { name })}</span>
          )}
        </p>
        <Button variant="primary" disabled={sorted.length === 0} onClick={() => onDone(sorted)} data-teeth-done className="min-h-11">
          {t('cycle.other.teeth.done')}
        </Button>
      </div>
    </div>
  );
}
