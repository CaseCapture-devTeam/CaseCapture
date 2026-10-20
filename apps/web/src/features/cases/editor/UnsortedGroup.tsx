import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { Badge, cx, inputCls } from '@/ui/primitives';
import { PhotoGrid } from './PhotoGrid';

/** The id this group's grid goes by (a real category never has it): the other grids of the page are told apart by their id. */
export const UNSORTED_ID = '__unsorted';

/** Categories a photo can be chosen into here: the specialty's own picture categories (not the cover, step or diagnosis photos or "Don't use", which say nothing about what a picture shows). */
export const sortableCats = (cats: PhotoCategory[]): PhotoCategory[] => cats.filter((c) => !['profile', 'steps', 'diagnosis', 'unused'].includes(c.id));

/**
 * "Not sorted yet": the photos the sorter was NOT sure about wait here, at the top of the Photos step, instead of being filed in a wrong category. Each photo is the same tile as everywhere
 * (`PhotoGrid`) with one-tap category chips under it (the sorter's best guess is marked); "All these are..." files the whole group in one go. Every choice also teaches the sorter.
 */
export function UnsortedGroup({
  list,
  c,
  cats,
  flashId,
  canPair,
  onOpen,
  onEdit,
  onEditPicture,
  onBeforeAfter,
  onChoose,
  onChooseAll,
}: {
  list: PhotoRecord[];
  c: CaseRecord;
  cats: PhotoCategory[];
  flashId: string | null;
  canPair: boolean;
  onOpen: (p: PhotoRecord) => void;
  onEdit: (p: PhotoRecord) => void;
  onEditPicture: (p: PhotoRecord) => void;
  onBeforeAfter: (p: PhotoRecord) => void;
  /** One photo was given a category. */
  onChoose: (p: PhotoRecord, category: string) => void;
  /** The whole group was given a category. */
  onChooseAll: (list: PhotoRecord[], category: string) => void;
}) {
  const { t } = useTranslation();
  const options = useMemo(() => sortableCats(cats), [cats]);
  const footer = useCallback((p: PhotoRecord) => <SortChips p={p} options={options} onChoose={onChoose} />, [options, onChoose]);
  return (
    <section
      data-photo-unsorted
      aria-labelledby="sorter-unsorted-title"
      className="rounded-[var(--radius)] border border-accent/40 bg-accent-soft/25 p-3 sm:p-4"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <h3 id="sorter-unsorted-title" className="text-[14.5px] font-bold text-ink">
            {t('sorter.unsorted.title')}
            <span className="font-medium text-ink-3"> · {t('sorter.unsorted.titleHint')}</span>
          </h3>
          <Badge>{list.length}</Badge>
        </div>
        <select
          value=""
          onChange={(e) => {
            if (e.target.value) onChooseAll(list, e.target.value);
            e.target.value = '';
          }}
          aria-label={t('sorter.unsorted.allThese')}
          className={cx(inputCls, 'h-8 !w-auto pe-7 text-[12.5px] pointer-coarse:h-11')}
        >
          <option value="">{t('sorter.unsorted.allThese')}</option>
          {options.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      </div>
      <p className="mb-3 text-[12.5px] leading-snug text-ink-2">{t('sorter.unsorted.hint')}</p>
      <PhotoGrid
        category={UNSORTED_ID}
        list={list}
        c={c}
        cats={cats}
        flashId={flashId}
        canPair={canPair}
        onOpen={onOpen}
        onEdit={onEdit}
        onEditPicture={onEditPicture}
        onBeforeAfter={onBeforeAfter}
        // the order inside this group means nothing: a photo is moved out of it by choosing a category
        onReorder={() => undefined}
        footer={footer}
      />
    </section>
  );
}

/** One tap on a category files the photo there. The category the sorter guessed is marked, not chosen for the dentist. */
function SortChips({ p, options, onChoose }: { p: PhotoRecord; options: PhotoCategory[]; onChoose: (p: PhotoRecord, category: string) => void }) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t('sorter.unsorted.chooseLabel')} className="flex flex-wrap gap-1.5">
      {options.map((x) => {
        const guess = x.id === p.category;
        return (
          <button
            key={x.id}
            type="button"
            data-sort-chip={x.id}
            data-guess={guess ? '' : undefined}
            aria-label={t('sorter.unsorted.chipFor', { name: p.name, cat: x.label })}
            onClick={() => onChoose(p, x.id)}
            className={cx(
              'inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 text-[12.5px] font-semibold transition-colors duration-150 pointer-coarse:min-h-11 pointer-coarse:px-3.5',
              guess ? 'border-accent bg-accent-soft text-accent-text hover:bg-accent-soft/70' : 'border-line bg-surface text-ink-2 hover:border-accent hover:text-ink',
            )}
          >
            {guess && <Sparkles className="size-3.5 shrink-0" aria-hidden />}
            <span>{x.label}</span>
            {guess && <span className="sr-only"> ({t('sorter.unsorted.guess')})</span>}
          </button>
        );
      })}
    </div>
  );
}
