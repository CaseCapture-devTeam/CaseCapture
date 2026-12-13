import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarClock, ChevronDown, Plus } from 'lucide-react';
import { useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { unplacedPhotos } from '@/features/photos/phase/phases';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { cx } from '@/ui/primitives';
import { phaseDot } from './PhaseChip';
import { usePlaceData } from './MoveToVisit';
import { usePhaseWords } from './words';

/** The photos the dentist put off ("Decide later"), per case, on this device only: they are asked about again only when a new photo without a date arrives. */
const laterKey = (caseId: string) => `cc.photoWhenLater.${caseId}`;
function readLater(caseId: string): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(laterKey(caseId)) ?? '[]') as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}
function saveLater(caseId: string, ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(laterKey(caseId), JSON.stringify([...ids].slice(-300)));
  } catch {
    /* storage blocked: the question simply comes back next time */
  }
}

/** How many of the waiting photos are drawn as little pictures in the bar. */
const SHOWN = 6;

/**
 * One compact bar for the photos that have no date ("When were these 6 taken?"): a chat app removed the camera date, so the app does not guess. One tap puts the whole batch in the same place:
 * Start, During (the last visit is the one offered; the list "Which visit?" opens first) or Final. "Decide later" puts the question away for these photos. A single photo can still be moved later.
 */
export function WhenBar({ photos }: { photos: readonly PhotoRecord[] }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const data = usePlaceData();
  const words = usePhaseWords();
  const [later, setLater] = useState<Set<string>>(() => readLater(c.id));
  const [asking, setAsking] = useState(false);
  useEffect(() => setLater(readLater(c.id)), [c.id]);
  const waiting = useMemo(() => unplacedPhotos(photos, later), [photos, later]);
  useEffect(() => {
    if (!waiting.length) setAsking(false);
  }, [waiting.length]);
  if (!waiting.length) return null;

  const last = data.visits[data.visits.length - 1];
  const count = waiting.length;
  const choose = (place: Parameters<typeof data.move>[1]) => void data.move(waiting, place);
  const decideLater = () => {
    const next = new Set([...later, ...waiting.map((p) => p.id)]);
    saveLater(c.id, next);
    setLater(next);
  };
  const choice = 'flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl border border-line bg-surface px-2 py-2 text-center transition-colors duration-150 hover:border-line-strong hover:bg-surface-2 active:translate-y-px';

  return (
    <section data-when-bar role="region" aria-label={t('photoPhase.whenTitle', { count })} className="rounded-[var(--radius)] border border-line border-s-4 border-s-warn bg-surface p-4">
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-warn-soft text-warn">
          <CalendarClock className="size-5" />
        </span>
        <div className="min-w-0">
          <h3 className="text-[15px] font-bold text-ink">{t('photoPhase.whenTitle', { count })}</h3>
          <p className="mt-0.5 text-[13px] text-ink-2">
            {t('photoPhase.whenWhy')} {t('photoPhase.whenAsk', { count })}
          </p>
        </div>
      </div>
      <ul className="mt-3 flex flex-wrap items-center gap-1.5" aria-hidden>
        {waiting.slice(0, SHOWN).map((p) => (
          <li key={p.id}>
            <img data-patient-photo src={thumbUrl(p)} alt="" draggable={false} className="h-9 w-12 rounded-md border border-dashed border-warn object-cover" />
          </li>
        ))}
        {count > SHOWN && <li className="px-1 text-[12px] font-semibold text-ink-3">{t('photoPhase.whenMore', { count: count - SHOWN })}</li>}
      </ul>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <button type="button" data-when-choice="s" onClick={() => choose({ phase: 's' })} className={choice}>
          <span className="inline-flex items-center gap-1.5 text-[14px] font-bold text-ink">
            <span aria-hidden className={cx('size-2 rounded-full', phaseDot('s'))} />
            {words.phaseWord('s')}
          </span>
          <span className="text-[12px] text-ink-3">{t('photoPhase.startRecords')}</span>
        </button>
        <button
          type="button"
          data-when-choice="d"
          aria-expanded={asking}
          onClick={() => (last ? setAsking((v) => !v) : void data.moveToNewVisit(waiting))}
          className={cx(choice, asking && 'border-accent bg-accent-soft/40')}
        >
          <span className="inline-flex items-center gap-1.5 text-[14px] font-bold text-ink">
            <span aria-hidden className={cx('size-2 rounded-full', phaseDot('d'))} />
            {words.phaseWord('d')}
          </span>
          <span className="inline-flex items-center gap-1 text-[12px] text-ink-3">
            {last ? words.visitTitle(last) : t('photoPhase.newVisit')}
            {last && <ChevronDown className="size-3.5" aria-hidden />}
          </span>
        </button>
        <button type="button" data-when-choice="f" onClick={() => choose({ phase: 'f' })} className={choice}>
          <span className="inline-flex items-center gap-1.5 text-[14px] font-bold text-ink">
            <span aria-hidden className={cx('size-2 rounded-full', phaseDot('f'))} />
            {words.phaseWord('f')}
          </span>
          <span className="text-[12px] text-ink-3">{t('photoPhase.finalRecords')}</span>
        </button>
      </div>

      {asking && last && (
        <div data-when-visits role="radiogroup" aria-label={t('photoPhase.whichVisit')} className="mt-2 rounded-xl border border-line bg-surface p-1.5 shadow-sm">
          <p className="px-2.5 py-1.5 text-[12.5px] font-bold text-ink-2">{t('photoPhase.whichVisit')}</p>
          {data.visits.map((v) => {
            const isLast = v.id === last.id;
            return (
              <button
                key={v.id}
                type="button"
                role="radio"
                aria-checked={isLast}
                data-when-visit={v.id}
                onClick={() => choose({ phase: 'd', visit: v.id })}
                className={cx('flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 py-1.5 text-start transition-colors duration-150 hover:bg-surface-2', isLast && 'bg-accent-soft/60')}
              >
                <span aria-hidden className={cx('grid size-5 shrink-0 place-items-center rounded-full border-2', isLast ? 'border-accent' : 'border-line-strong')}>
                  {isLast && <span className="size-2.5 rounded-full bg-accent" />}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[14px] font-semibold text-ink">{words.visitTitle(v)}</span>
                  <span className="text-[12px] text-ink-3">
                    {words.day(v.date)}
                    {isLast && ` · ${t('photoPhase.lastUsed')}`}
                  </span>
                </span>
              </button>
            );
          })}
          <button type="button" data-when-new onClick={() => void data.moveToNewVisit(waiting)} className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 py-1.5 text-start text-[14px] font-semibold text-ink hover:bg-surface-2">
            <Plus className="size-4 shrink-0 text-ink-2" aria-hidden />
            {t('photoPhase.newVisit')}
          </button>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="text-[12.5px] text-ink-3">{t('photoPhase.whenHint', { count })}</p>
        <button type="button" data-when-later onClick={decideLater} className="min-h-9 rounded-lg px-1 text-[13px] font-semibold text-accent-text hover:underline pointer-coarse:min-h-11">
          {t('photoPhase.decideLater')}
        </button>
      </div>
    </section>
  );
}
