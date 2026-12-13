import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Check, Columns2 } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { confirmPairs, pairsOf, suggestedPairs, type PhotoPair } from '@/features/photos/phase/pairs';
import { visitIdOf } from '@/features/photos/phase/phases';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { toast } from '@/ui/overlays';
import { Button, cx } from '@/ui/primitives';
import { PhaseChip } from './PhaseChip';
import { usePlacement } from './usePlacement';
import { usePhaseWords } from './words';

/** How many pairs are listed before "N more pairs". */
const SHOWN = 3;

/** "Not now" is kept per case on this device: the box comes back only when there are more suggestions than when it was put away. */
const hideKey = (caseId: string) => `cc.pairsHidden.${caseId}`;
function readHidden(caseId: string): number {
  try {
    return Number(localStorage.getItem(hideKey(caseId)) ?? 0) || 0;
  } catch {
    return 0;
  }
}

/**
 * "Suggested pairs": the same view at the start and at the end, matched by itself (the n-th start photo of a category with the n-th final photo of it). Each pair shows both photos and their dates
 * with Confirm and Change; "Change" opens a tray with the other photos of the same view to pick another final photo; "Confirm all" does every pair at once. A confirmed pair is written as the
 * case's before and after photos, so the slides, the cover and the patient page follow. Pairs already confirmed are not listed.
 */
export function SuggestedPairs({ photos, cats }: { photos: readonly PhotoRecord[]; cats: readonly PhotoCategory[] }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const words = usePhaseWords();
  const place = usePlacement();
  const [all, setAll] = useState(false);
  const [changing, setChanging] = useState<string | null>(null);
  /** The final photo picked in "Change", per pair. */
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [hidden, setHidden] = useState(() => readHidden(c.id));
  useEffect(() => setHidden(readHidden(c.id)), [c.id]);

  const pairs = useMemo(() => {
    const base = pairsOf(photos, cats, getSpecialty(c.specialty).shots);
    // a final photo picked in "Change" replaces the suggested one
    return base.map((p) => {
      const choice = picked[p.key] ? p.candidates.find((x) => x.id === picked[p.key]) : undefined;
      if (choice) return { ...p, final: choice };
      // a pair confirmed with another final photo than the suggested one (picked earlier, with "Change") stays confirmed after a restart
      const used = c.beforeIds.includes(p.start.id) && !c.afterIds.includes(p.final.id) ? p.candidates.find((x) => c.afterIds.includes(x.id)) : undefined;
      return used ? { ...p, final: used } : p;
    });
  }, [photos, cats, c.specialty, c.beforeIds, c.afterIds, picked]);
  const open = suggestedPairs(c, pairs);
  if (!open.length || open.length <= hidden) return null;

  const shown = all ? open : open.slice(0, SHOWN);
  const confirm = (list: readonly PhotoPair[]) => {
    useEditor.getState().update((d) => void confirmPairs(d, list));
    toast(t('photoPhase.pairConfirmed', { count: list.length }), { tone: 'ok' });
    setChanging(null);
  };
  const notNow = () => {
    try {
      localStorage.setItem(hideKey(c.id), String(open.length));
    } catch {
      /* storage blocked: it simply stays */
    }
    setHidden(open.length);
  };
  /** The caption of a photo in the tray: its visit, or Start / Final records, and the day. */
  const caption = (p: PhotoRecord): { name: string; day: string } => {
    const at = p.takenAt ?? null;
    const name = p.phase === 'f' ? t('photoPhase.finalRecords') : p.phase === 's' ? t('photoPhase.startRecords') : p.phase === 'd' ? words.visitTitle(place.visits.find((v) => v.id === visitIdOf(p)) ?? { n: 2, label: '' }) : t('photoPhase.notPlaced');
    return { name, day: at !== null ? words.day(at) : '' };
  };
  const dayOf = (p: PhotoRecord): string => (p.takenAt !== undefined ? words.day(p.takenAt) : '');

  return (
    <section data-pairs aria-label={t('photoPhase.pairsTitle')} className="rounded-[var(--radius)] border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-[15px] font-bold text-ink">
            <Columns2 className="size-4 shrink-0 text-accent-text" aria-hidden />
            {t('photoPhase.pairsTitle')}
            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11.5px] font-semibold text-ink-2 tnum">{open.length}</span>
          </h3>
          <p className="mt-1 text-[13px] text-ink-2">{t('photoPhase.pairsHint')}</p>
        </div>
        <Button variant="primary" data-pairs-all className="!h-11" onClick={() => confirm(open)}>
          {t('photoPhase.confirmAll', { count: open.length })}
        </Button>
      </div>

      <ul className="mt-3 flex flex-col gap-2.5">
        {shown.map((p) => {
          const tray = changing === p.key;
          return (
            <li key={p.key} data-pair={p.key} className={cx('rounded-xl border bg-surface p-3', tray ? 'border-accent bg-accent-soft/30' : 'border-line')}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="flex shrink-0 items-center gap-2" aria-label={t('photoPhase.pairOf', { view: p.label })}>
                  <PairThumb photo={p.start} chip="s" />
                  <ArrowRight className="size-4 shrink-0 text-ink-3 rtl:rotate-180" aria-hidden />
                  <PairThumb photo={p.final} chip={p.final.phase ?? 'f'} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="break-words text-[14px] font-bold text-ink">{p.label}</p>
                  <p className="text-[12.5px] text-ink-3">{t('photoPhase.pairRange', { from: dayOf(p.start) || t('photoPhase.phaseStart'), to: dayOf(p.final) || t('photoPhase.phaseFinal') })}</p>
                </div>
                <div className="ms-auto flex gap-2">
                  <Button variant="secondary" data-pair-change aria-expanded={tray} className="!h-11" onClick={() => setChanging(tray ? null : p.key)}>
                    {t('photoPhase.change')}
                  </Button>
                  <Button variant="primary" data-pair-confirm className="!h-11" onClick={() => confirm([p])}>
                    {t('photoPhase.confirm')}
                  </Button>
                </div>
              </div>
              {tray && (
                <div data-pair-tray className="mt-3 border-t border-dashed border-line pt-3">
                  <p className="text-[13px] font-bold text-ink">{t('photoPhase.pickFinal', { view: p.label })}</p>
                  <p className="text-[12.5px] text-ink-3">{t('photoPhase.pickHint')}</p>
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {p.candidates.map((x) => {
                      const on = x.id === p.final.id;
                      const cap = caption(x);
                      return (
                        <li key={x.id}>
                          <button
                            type="button"
                            data-pair-pick={x.id}
                            aria-pressed={on}
                            aria-label={`${cap.name} ${cap.day}`.trim()}
                            onClick={() => setPicked((m) => ({ ...m, [p.key]: x.id }))}
                            className={cx('flex w-24 flex-col items-center gap-1 rounded-lg p-1 text-center outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50', on && 'bg-accent-soft')}
                          >
                            <span className={cx('relative block aspect-[4/3] w-full overflow-hidden rounded-md border-2', on ? 'border-accent' : 'border-transparent')}>
                              <img data-patient-photo src={thumbUrl(x)} alt="" draggable={false} className="size-full object-cover" />
                              {on && (
                                <span aria-hidden className="absolute end-1 top-1 grid size-5 place-items-center rounded-full bg-accent text-on-accent">
                                  <Check className="size-3.5" />
                                </span>
                              )}
                            </span>
                            <span className="text-[12px] font-semibold leading-tight text-ink">{cap.name}</span>
                            {cap.day && <span className="text-[11.5px] leading-tight text-ink-3">{cap.day}</span>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        {open.length > SHOWN ? (
          <button type="button" data-pairs-more onClick={() => setAll((v) => !v)} className="min-h-9 rounded-lg px-1 text-[13px] font-semibold text-accent-text hover:underline pointer-coarse:min-h-11">
            {all ? t('photoPhase.fewerPairs') : t('photoPhase.morePairs', { count: open.length - SHOWN })}
          </button>
        ) : (
          <span />
        )}
        <button type="button" data-pairs-later onClick={notNow} className="min-h-9 rounded-lg px-1 text-[12.5px] font-semibold text-ink-3 hover:text-ink pointer-coarse:min-h-11">
          {t('photoPhase.notNow')}
        </button>
      </div>
    </section>
  );
}

/** A small photo of a pair with its phase chip. */
function PairThumb({ photo, chip }: { photo: PhotoRecord; chip: 's' | 'd' | 'f' }) {
  return (
    <span className="relative block h-14 w-[4.5rem] shrink-0 overflow-hidden rounded-lg border border-line bg-surface-2">
      <img data-patient-photo src={thumbUrl(photo)} alt="" draggable={false} loading="lazy" className="size-full object-cover" />
      <PhaseChip phase={chip} tile className="absolute bottom-1 start-1 !px-1.5 !py-0.5 !text-[10.5px]" />
    </span>
  );
}
