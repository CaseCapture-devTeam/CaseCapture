import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles, WandSparkles } from 'lucide-react';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';
import { useEditor } from '@/app/stores';
import { Button, Card, cx } from '@/ui/primitives';
import { loadKeyTaught } from '../cycle/keyTaught';
import { needsFirstWrite, writeFromRecords } from '../cycle/sync';
import { useCycleView } from '../cycle/useCycleView';
import { ChapterHeader } from './CycleBar';
import { PointPhotoSheet, type PointTarget } from './PointPhotoSheet';
import { goToDiagnosis } from './goToDiagnosis';
import { ProblemList } from './ProblemList';
import { useDiagnosisPoints } from './useDiagnosisPoints';

/**
 * The first chapter of the connected flow: what the dentist found. Two halves from the `xl` width: "Records" on the left (the specialty's clinical tools, passed in as `records`, already
 * wrapped for lazy loading by the editor, or null when the specialty has none) and the "Diagnosis" on the right, which stays in view while the records scroll. Below that width it is
 * one column, the records first, with a small jump chip at the bottom edge that leads to the diagnosis. The diagnosis is ONE list (ProblemList.tsx): every point once, in the order recorded, with a dot that says problem or finding and a star that makes it a key point; the records write it for the dentist (see
 * features/cases/cycle). A specialty without clinical tools gets the list at full width. Every row has a camera button (the number of its photos on it) and, under it, the small pictures of those photos.
 */
export function DiagnoseStep({ clinical, chart, others }: { clinical: ReactNode; chart?: ReactNode; others?: ReactNode }) {
  // the dentist's taught preferences are read once, so the first record already follows them
  useEffect(() => void loadKeyTaught(), []);
  const records = !!clinical;
  const proto = readDiagnoseProto();
  if (proto) return <DiagnoseProtoView version={proto} chart={chart} others={others} />;

  return (
    <div className="flex flex-col gap-5">
      <ChapterHeader chapter="diagnose" />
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
  return (
    <div data-jump-chip-row className="pointer-events-none sticky bottom-3 z-[var(--z-sticky)] flex justify-center xl:hidden">
      <button
        ref={chip}
        type="button"
        onClick={() => goToDiagnosis()}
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

/**
 * PROTOTYPE (branch proto/diagnose-simple, English only): the two simpler Diagnose screens the owner compares with today's.
 *  A  "Chart first": one calm column. Plain title and one sentence, the tooth chart, "What you found", the other records folded under "More records (optional)", one button: Next.
 *  B  "Guided": the same pieces, but with a three-step line on top that says what to do now, the findings list appearing only after the first finding, and one big next-step button.
 * No chapter bar (the left rail already shows where the dentist is), one progress, one vocabulary (finding, treatment).
 */
function DiagnoseProtoView({ version, chart, others }: { version: 'a' | 'b'; chart?: ReactNode; others?: ReactNode }) {
  useTranslation(); // re-render on a language change
  const found = useCycleView()?.chain.found ?? 0;
  const more = others ? (
    <details data-proto-more className="rounded-2xl border border-line bg-surface p-4 text-[14px] text-ink-2">
      <summary className="cursor-pointer select-none text-[15px] font-semibold text-ink">{pt('More records (optional)', 'سجلات أخرى (اختياري)')}</summary>
      <div className="mt-3">{others}</div>
    </details>
  ) : null;
  const chartCard = chart ? <Card className="p-4 sm:p-5">{chart}</Card> : null;

  if (version === 'a') {
    return (
      <div data-proto="a" className="mx-auto flex max-w-5xl flex-col gap-5">
        <div>
          <h2 className="text-[22px] font-bold text-ink">{pt('What did you find?', 'ماذا وجدت؟')}</h2>
          <p className="mt-1 text-[14.5px] text-ink-2">{pt('Tap a tooth on the chart, then choose what you see.', 'اضغط على سن في المخطط، ثم اختر ما تراه.')}</p>
        </div>
        {chartCard}
        <DiagnosisCard title={pt('What you found', 'ما وجدته')} />
        {more}
      </div>
    );
  }

  // B: no strip of steps and no "Next" button here (the bottom bar already has Next): the chart, then the findings once there is one, then the optional records
  return (
    <div data-proto="b" className="mx-auto flex max-w-5xl flex-col gap-5">
      {/* one plain line that says what to do (a first-time user otherwise sees a chart and no instruction) */}
      <p data-diagnose-hint className="text-[14.5px] font-semibold text-ink-2">
        {found > 0
          ? pt('Tap another tooth. For several teeth: hold one, then tap the others. Tap Next when you are done.', 'اضغط على سن آخر. لاختيار عدة أسنان: اضغط مطولا على سن ثم اضغط على الباقي. اضغط التالي عند الانتهاء.')
          : pt('Tap a tooth, then choose what you see. For several teeth: hold one, then tap the others.', 'اضغط على سن ثم اختر ما تراه. لاختيار عدة أسنان: اضغط مطولا على سن ثم اضغط على الباقي.')}
      </p>
      <div className={cx('grid gap-5', found > 0 && 'lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start')}>
        {chartCard}
        {found > 0 && <DiagnosisCard title={pt('What you found', 'ما وجدته')} />}
      </div>
      {more}
    </div>
  );
}

function DiagnosisCard({ title }: { title?: string } = {}) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const view = useCycleView();
  // an older case that holds records but no written diagnosis yet: one tap writes it (nothing is written just by opening)
  const waiting = needsFirstWrite(c);
  const empty = !waiting && (view?.chain.found ?? 0) === 0;
  // Every problem has a camera button and the small pictures of its photos; ONE sheet ("Add a photo to…") serves them all.
  const points = useDiagnosisPoints();
  const [target, setTarget] = useState<PointTarget | null>(null);

  return (
    <Card as="section" aria-labelledby="diagnosis-title" data-diagnosis className="flex flex-col gap-4 p-4 sm:p-5">
      <div className="min-w-0">
        {/* focusable by the program only: "Next: Diagnosis" after the last record puts the focus here */}
        <h3 id="diagnosis-title" tabIndex={-1} className="rounded text-[16px] font-bold text-ink outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50">
          {title ?? t('cycle.diagnosisTitle')}
        </h3>
        {waiting && <p className="mt-0.5 text-[13px] text-ink-3">{t('cycle.writeFromRecordsHint')}</p>}
        {/* PROTOTYPE (simple screens): says what the two small buttons on each row do */}
        {readDiagnoseProto() && !waiting && !empty && <p className="mt-0.5 text-[12.5px] leading-snug text-ink-3">{pt('Tap ★ on the most important ones: they go on your cover slide. Tap the camera to add a photo.', 'اضغط ★ على أهمها لتظهر في شريحة الغلاف. اضغط الكاميرا لإضافة صورة.')}</p>}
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
      <ProblemList points={points} photos={{ points, onAdd: setTarget }} waiting={waiting} />
      <PointPhotoSheet target={target} onClose={() => setTarget(null)} />
    </Card>
  );
}
