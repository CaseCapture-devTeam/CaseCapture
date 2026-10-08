import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { WandSparkles } from 'lucide-react';
import { useEditor } from '@/app/stores';
import { Button, Card, SectionTitle } from '@/ui/primitives';
import { loadKeyTaught } from '../cycle/keyTaught';
import { needsFirstWrite, writeFromRecords } from '../cycle/sync';
import { ColumnsStep } from './ColumnsStep';
import { CycleBar } from './CycleBar';
import { FindingsStep } from './FindingsStep';

/**
 * The first chapter of the connected flow: what the dentist found. The clinical records (when the specialty has any) come first; below them "Your diagnosis" holds
 * the key findings and the problem list, which the records write for the dentist (see features/cases/cycle). Every problem has a star that makes it a key finding.
 * `clinical` is the clinical records step, already wrapped for lazy loading by the editor (null when the specialty has no clinical tool).
 */
export function DiagnoseStep({ clinical }: { clinical: ReactNode }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  // the dentist's taught preferences are read once, so the first record already follows them
  useEffect(() => void loadKeyTaught(), []);
  // an older case that holds records but no written diagnosis yet: one tap writes it (nothing is written just by opening)
  const waiting = needsFirstWrite(c);

  return (
    <div className="flex flex-col gap-6">
      <CycleBar current="diagnose" />
      <SectionTitle title={t('steps.diagnose')} subtitle={t('cycle.diagnoseSub')} />
      {clinical}
      <Card as="section" aria-labelledby="diagnosis-title" data-diagnosis className="flex flex-col gap-5 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="diagnosis-title" className="text-[16px] font-bold text-ink">
              {t('cycle.diagnosisTitle')}
            </h3>
            <p className="mt-0.5 max-w-[68ch] text-[13px] text-ink-3">{waiting ? t('cycle.writeFromRecordsHint') : t('cycle.diagnosisHint')}</p>
          </div>
          {waiting && (
            <Button variant="primary" size="lg" icon={<WandSparkles className="size-4" />} data-write-from-records onClick={writeFromRecords}>
              {t('cycle.writeFromRecords')}
            </Button>
          )}
        </div>
        <section aria-labelledby="key-findings-title" className="flex flex-col gap-2">
          <div>
            <h4 id="key-findings-title" className="text-[14.5px] font-bold text-ink">
              {t('cycle.keyFindings')}
            </h4>
            <p className="text-[12.5px] text-ink-3">{t('cycle.keyFindingsHint')}</p>
          </div>
          <FindingsStep embedded />
        </section>
        <section aria-labelledby="problem-list-title" className="flex flex-col gap-2">
          <div>
            <h4 id="problem-list-title" className="text-[14.5px] font-bold text-ink">
              {t('cycle.problemList')}
            </h4>
            <p className="text-[12.5px] text-ink-3">{t('cycle.problemListHint')}</p>
          </div>
          <ColumnsStep kind="problem" embedded keyStar />
        </section>
      </Card>
    </div>
  );
}
