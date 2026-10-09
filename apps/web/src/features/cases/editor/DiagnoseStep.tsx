import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles, WandSparkles } from 'lucide-react';
import { useEditor } from '@/app/stores';
import { Button, Card, cx } from '@/ui/primitives';
import { loadKeyTaught } from '../cycle/keyTaught';
import { needsFirstWrite, writeFromRecords } from '../cycle/sync';
import { useCycleView } from '../cycle/useCycleView';
import { ChapterHeader } from './CycleBar';
import { ColumnsStep } from './ColumnsStep';
import { FindingsStep } from './FindingsStep';
import { PointPhotoSheet, type PointTarget } from './PointPhotoSheet';
import { useDiagnosisPoints } from './useDiagnosisPoints';

/**
 * The first chapter of the connected flow: what the dentist found. Two halves from the `xl` width: "Records" on the left (the specialty's clinical tools, passed in as `records`, already
 * wrapped for lazy loading by the editor, or null when the specialty has none) and "Your diagnosis" on the right, which stays in view while the records scroll. Below that width it is
 * one column, the records first, with a small jump chip at the bottom edge that leads to the diagnosis. "Your diagnosis" holds the key findings and the problem list, which the records
 * write for the dentist (see features/cases/cycle); every problem has a star that makes it a key finding. A specialty without clinical tools gets the diagnosis at full width.
 * Every point of "Your diagnosis" is a row with a camera button (the number of its photos on it) and, under it, the small pictures of those photos.
 */
export function DiagnoseStep({ clinical }: { clinical: ReactNode }) {
  const { t } = useTranslation();
  // the dentist's taught preferences are read once, so the first record already follows them
  useEffect(() => void loadKeyTaught(), []);
  const records = !!clinical;

  return (
    <div className="flex flex-col gap-5">
      <ChapterHeader chapter="diagnose" subtitle={t('cycle.diagnoseSub')} />
      <div data-diagnose-layout={records ? 'two' : 'one'} className={cx('flex flex-col gap-5', records && 'xl:grid xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] xl:items-start xl:gap-6')}>
        {records && <div data-records-column className="min-w-0">{clinical}</div>}
        <div data-diagnosis-column className={cx('min-w-0', records && 'xl:sticky xl:top-20 xl:max-h-[calc(100dvh-7rem)] xl:overflow-y-auto xl:overscroll-contain xl:rounded-2xl')}>
          <DiagnosisCard />
        </div>
        {records && <JumpChip />}
      </div>
    </div>
  );
}

/** "Your diagnosis · 5": on a screen where it sits under the records, a small chip stuck to the bottom edge (above the Back / Next bar) that scrolls to it. It fades while the diagnosis is on screen. */
function JumpChip() {
  const { t } = useTranslation();
  const count = useCycleView()?.chain.found ?? 0;
  const [visible, setVisible] = useState(true);
  const chip = useRef<HTMLButtonElement>(null);
  // while the diagnosis card is on screen the chip has nothing to say (it keeps its place, only its look changes: nothing under a finger moves)
  useEffect(() => {
    const card = document.querySelector('[data-diagnosis]');
    if (!card || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setVisible(!e?.isIntersecting), { threshold: 0.15 });
    io.observe(card);
    return () => io.disconnect();
  }, []);
  const go = () => {
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.querySelector<HTMLElement>('[data-diagnosis]')?.scrollIntoView?.({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  };
  return (
    <div data-jump-chip-row className="pointer-events-none sticky bottom-3 z-[var(--z-sticky)] flex justify-center xl:hidden">
      <button
        ref={chip}
        type="button"
        onClick={go}
        tabIndex={visible ? 0 : -1}
        aria-hidden={visible ? undefined : true}
        aria-label={t('cycle.jumpToDiagnosisLabel', { count })}
        data-jump-chip
        className={cx(
          'inline-flex min-h-11 items-center gap-2 rounded-full border border-accent bg-accent px-4 text-[13.5px] font-semibold text-on-accent shadow-lg outline-none tnum transition-opacity duration-150 motion-reduce:transition-none',
          'focus-visible:ring-[3px] focus-visible:ring-accent/50',
          visible ? 'pointer-events-auto opacity-100' : 'opacity-0',
        )}
      >
        <Sparkles className="size-4" aria-hidden />
        {t('cycle.jumpToDiagnosis', { count })}
      </button>
    </div>
  );
}

function DiagnosisCard() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const view = useCycleView();
  // an older case that holds records but no written diagnosis yet: one tap writes it (nothing is written just by opening)
  const waiting = needsFirstWrite(c);
  const empty = !waiting && (view?.chain.found ?? 0) === 0;
  // Every point of the diagnosis has a camera button and the small pictures of its photos; ONE sheet ("Add a photo to…") serves them all.
  const points = useDiagnosisPoints();
  const [target, setTarget] = useState<PointTarget | null>(null);
  const photos = { points, onAdd: setTarget };

  return (
    <Card as="section" aria-labelledby="diagnosis-title" data-diagnosis className="flex flex-col gap-5 p-4 sm:p-5">
      <div className="min-w-0">
        <h3 id="diagnosis-title" className="text-[16px] font-bold text-ink">
          {t('cycle.diagnosisTitle')}
        </h3>
        <p className="mt-0.5 max-w-[68ch] text-[13px] text-ink-3">{waiting ? t('cycle.writeFromRecordsHint') : t('cycle.diagnosisHint')}</p>
      </div>
      {waiting && (
        <div data-first-write className="flex flex-col items-start gap-2 rounded-xl border border-accent/30 bg-accent-soft/40 p-3">
          <Button variant="primary" size="lg" icon={<WandSparkles className="size-4" />} data-write-from-records onClick={writeFromRecords}>
            {t('cycle.writeFromRecords')}
          </Button>
        </div>
      )}
      {empty && (
        <p data-diagnosis-empty className="flex items-start gap-2 rounded-xl bg-surface-2 p-3 text-[13px] text-ink-2">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
          {t('cycle.diagnosisEmpty')}
        </p>
      )}
      <section aria-labelledby="key-findings-title" className="flex flex-col gap-2">
        <h4 id="key-findings-title" className="text-[14.5px] font-bold text-ink">
          {t('cycle.keyFindings')}
        </h4>
        <FindingsStep embedded pointPhotos={photos} />
      </section>
      <section aria-labelledby="problem-list-title" className="flex flex-col gap-2">
        <h4 id="problem-list-title" className="text-[14.5px] font-bold text-ink">
          {t('cycle.problemList')}
        </h4>
        <ColumnsStep kind="problem" embedded keyStar pointPhotos={photos} />
        <p className="text-[12.5px] text-ink-3">{t('cycle.starHelp')}</p>
      </section>
      <PointPhotoSheet target={target} onClose={() => setTarget(null)} />
    </Card>
  );
}
