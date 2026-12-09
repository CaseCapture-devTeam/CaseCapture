import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Sparkles } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import type { PhotoPhase, PhotoRecord } from '@/domain/types';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { checklistOf, type ShotList } from '@/features/photos/phase/checklist';
import { useMediaQuery } from '@/lib/hooks';
import { SectionFold } from '@/ui/fold';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';
import { Badge, cx } from '@/ui/primitives';
import { phaseDot } from './PhaseChip';
import { usePlacement } from './usePlacement';
import { usePhaseWords } from './words';

/** One line of a shot: a round tick (empty when the shot is still to take) and its name. */
function ShotLine({ label, done }: { label: string; done: boolean }) {
  return (
    <li data-shot-done={done ? 'true' : 'false'} className="flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-[13px]">
      <span className={cx('grid size-5 shrink-0 place-items-center rounded-full', done ? 'bg-accent text-on-accent' : 'bg-surface-2 text-ink-3')}>{done && <Check className="size-3.5" aria-hidden />}</span>
      <span className={cx(done ? 'text-ink-3 line-through' : 'text-ink')}>{label}</span>
    </li>
  );
}

/**
 * The shots of one phase (or one visit): its title with "N of M" and a progress bar. A complete list folds to one line ("All taken"); an incomplete one lists the missing shots first and the taken
 * ones in one line below. `listMissing` false: only the count (an earlier visit of a treatment whose visits have shots).
 */
function PhaseBlock({ phase, title, list, listMissing = true, data }: { phase: PhotoPhase; title: string; list: ShotList; listMissing?: boolean; data: string }) {
  const { t } = useTranslation();
  const complete = list.total > 0 && list.done === list.total;
  const pct = list.total ? Math.round((list.done / list.total) * 100) : 0;
  return (
    <section data-shot-phase={data} className="flex flex-col gap-2 border-t border-line pt-3 first:border-t-0 first:pt-0">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex min-w-0 items-center gap-2 text-[13.5px] font-bold text-ink">
          <span aria-hidden className={cx('size-2 shrink-0 rounded-full', phaseDot(phase))} />
          <span className="break-words">{title}</span>
        </h4>
        <Badge tone={complete ? 'ok' : 'warn'} className="shrink-0 tnum">
          {t('fold.count', { done: list.done, total: list.total })}
        </Badge>
      </div>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={list.total} aria-valuenow={list.done} aria-label={title} className="h-1.5 overflow-hidden rounded-full bg-surface-3">
        <div className={cx('h-full rounded-full', complete ? 'bg-ok-fill' : 'bg-accent')} style={{ width: `${pct}%` }} />
      </div>
      {complete ? (
        <p className="flex items-center gap-2.5 px-1.5 py-1 text-[13px] text-ink-3">
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-accent text-on-accent">
            <Check className="size-3.5" aria-hidden />
          </span>
          {t('photoPhase.allTaken')}
        </p>
      ) : (
        listMissing && (
          <>
            {list.missing.length > 0 && <p className="text-[12px] font-bold text-warn">{t('photoPhase.stillToTake')}</p>}
            <ul className="flex flex-col gap-0.5">
              {list.missing.map((r, i) => (
                <ShotLine key={`${r.shot.cat}-${i}`} label={r.shot.label} done={false} />
              ))}
            </ul>
            {list.taken.length > 0 && (
              <p data-shot-taken className="flex items-start gap-2.5 px-1.5 py-1 text-[12.5px] leading-snug text-ink-2">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-accent text-on-accent">
                  <Check className="size-3.5" aria-hidden />
                </span>
                <span>
                  <b className="font-bold text-ink-2">{t('photoPhase.takenList', { count: list.taken.length })}</b> {list.taken.map((r) => r.shot.label).join(', ')}
                </span>
              </p>
            )}
          </>
        )
      )}
    </section>
  );
}

/**
 * The guided shot checklist, folded on a phone and always open from the xl width. Once photos have a place (start, during, final) it is counted per phase: "Start N of M" (folded to one line when
 * complete), the during phase (a visit's own list when the specialty has fixed visit shots, else only the count), and "Final N of M" with the missing shots first. The header carries "Start 11/11 · Final 7/11".
 * Before any photo has a place it is the one list of the specialty, as it always was. The shots are a plain list with ticks, not numbered steps.
 */
export function ShotChecklist({ photos, cats }: { photos: readonly PhotoRecord[]; cats: readonly PhotoCategory[] }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const words = usePhaseWords();
  const place = usePlacement();
  const wide = useMediaQuery('(min-width: 1280px)');
  const [open, setOpen] = useState(false);
  const list = useMemo(() => checklistOf(sp.shots, cats, photos, place.visits), [sp.shots, cats, photos, place.visits]);

  if (list.mode === 'plain') {
    return (
      <SectionFold
        level={3}
        icon={<Sparkles className="size-4 shrink-0 text-accent-text" aria-hidden />}
        title={readDiagnoseProto() ? pt('Photos to take', 'الصور المطلوبة') : t('photos.shotList')}
        count={t('fold.count', { done: list.all.done, total: list.all.total })}
        summary={readDiagnoseProto() ? undefined : t('photos.shotListHint')}
        open={open}
        onOpenChange={setOpen}
        locked={wide}
        data={{ root: { 'data-shot-list': '' } }}
      >
        <ul className="flex flex-col gap-1.5">
          {list.all.rows.map((r, i) => (
            <ShotLine key={`${r.shot.cat}-${i}`} label={r.shot.label} done={r.done} />
          ))}
        </ul>
      </SectionFold>
    );
  }

  const ratio = (l: ShotList) => `${l.done}/${l.total}`;
  const parts = [list.start.total > 0 && t('photoPhase.headlineStart', { start: ratio(list.start) }), list.final.total > 0 && t('photoPhase.headlineFinal', { final: ratio(list.final) })].filter(Boolean) as string[];
  const headline = list.start.total > 0 && list.final.total > 0 ? t('photoPhase.headline', { start: ratio(list.start), final: ratio(list.final) }) : parts.join(' · ');
  const latest = list.visits[list.visits.length - 1];

  return (
    <SectionFold
      level={3}
      icon={<Sparkles className="size-4 shrink-0 text-accent-text" aria-hidden />}
      title={t('photos.shotList')}
      count={headline}
      summary={t('photoPhase.shotsByPhase')}
      open={open}
      onOpenChange={setOpen}
      locked={wide}
      data={{ root: { 'data-shot-list': '', 'data-shot-phased': '' } }}
    >
      <div className="flex flex-col gap-3">
        {list.start.total > 0 && <PhaseBlock phase="s" data="s" title={t('photoPhase.startRecords')} list={list.start} />}
        {list.duringShots.length > 0 && list.visits.length > 0 ? (
          list.visits.map((v) => <PhaseBlock key={v.visit.id} phase="d" data={`d:${v.visit.id}`} title={words.visitTitle(v.visit)} list={v} listMissing={v === latest} />)
        ) : (
          <section data-shot-phase="d" className="flex flex-col gap-1 border-t border-line pt-3">
            <h4 className="flex items-center gap-2 text-[13.5px] font-bold text-ink">
              <span aria-hidden className={cx('size-2 shrink-0 rounded-full', phaseDot('d'))} />
              {t('photoPhase.duringTitle')}
            </h4>
            <p className="text-[13px] text-ink-3">
              {list.duringPhotos > 0
                ? t('photoPhase.duringLine', { photos: t('photoPhase.photosCount', { count: list.duringPhotos }), visits: t('photoPhase.visitsCount', { count: list.visits.length }) })
                : t('photoPhase.duringNone')}
            </p>
          </section>
        )}
        {list.final.total > 0 && <PhaseBlock phase="f" data="f" title={t('photoPhase.finalRecords')} list={list.final} />}
      </div>
    </SectionFold>
  );
}
