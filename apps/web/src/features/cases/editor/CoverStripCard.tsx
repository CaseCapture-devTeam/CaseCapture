import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImagePlus, Plus, Star, X } from 'lucide-react';
import { useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { setPhotoCover } from '@/features/photos/service';
import { PhotoPickerDialog } from '@/features/photos/PhotoPickerDialog';
import { PendingBadge } from '@/features/drive/PendingPhotos';
import { Button, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { trackFeature } from '@/features/sync/caseEvents';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { COVER_MAX, coverPreview } from './coverStrip';

/**
 * The row of photos that will appear on the cover slide (or a faded guess when none are picked). "Choose photos" (or any empty
 * slot) opens a picker; each chosen photo has a small × to take it off. Tapping a photo scrolls to it below.
 */
export function CoverStrip({ photos, cats, onJump }: { photos: PhotoRecord[]; cats: PhotoCategory[]; onJump: (id: string) => void }) {
  const { t } = useTranslation();
  const cover = useMemo(() => coverPreview(photos, cats), [photos, cats]);
  const [picking, setPicking] = useState(false);
  const auto = cover.chosen.length === 0;
  const list = auto ? cover.auto : cover.chosen;
  const empty = Math.max(0, COVER_MAX - list.length);

  /** Make exactly these photos the cover photos (only the ones that change are written). */
  const apply = async (ids: string[]) => {
    const want = new Set(ids);
    let changed = false;
    try {
      for (const p of photos) {
        if (p.category === 'unused') continue;
        if (p.cover !== want.has(p.id)) {
          await setPhotoCover(p.id, want.has(p.id));
          changed = true;
        }
      }
      if (changed) void trackFeature('photo_cover_pick', useEditor.getState().c?.specialty);
    } catch (e) {
      console.error('Could not save the cover photos', e);
      toast(t('common.somethingFailed'), { tone: 'error' });
    }
    await useEditor.getState().refreshPhotos();
  };
  const remove = async (id: string) => {
    try {
      await setPhotoCover(id, false);
    } catch (e) {
      console.error('Could not save the cover photos', e);
      toast(t('common.somethingFailed'), { tone: 'error' });
    }
    await useEditor.getState().refreshPhotos();
  };

  return (
    <section aria-labelledby="cover-strip-title" className="rounded-[var(--radius)] border border-line bg-surface p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <h3 id="cover-strip-title" className="flex items-center gap-1.5 text-[14px] font-bold text-ink">
            <Star className="size-4 text-accent-text" aria-hidden />
            {t('photos.cover')}
            <span className="tnum text-[12.5px] font-semibold text-ink-3">
              {list.length}/{COVER_MAX}
            </span>
          </h3>
          <p className="mt-0.5 text-[12.5px] text-ink-3">{auto ? t('photos.coverAuto') : cover.over > 0 ? t('photos.coverOver') : t('photos.coverEdit')}</p>
        </div>
        <Button variant="primary" size="sm" icon={<ImagePlus className="size-4" aria-hidden />} onClick={() => setPicking(true)}>
          {t('photos.choose')}
        </Button>
      </div>
      <ul className="no-scrollbar mt-2.5 flex gap-2 overflow-x-auto pb-0.5">
        {list.map((p, i) => (
          <li key={p.id} className="relative shrink-0">
            <button
              type="button"
              onClick={() => onJump(p.id)}
              aria-label={t('photos.jumpTo', { name: p.name })}
              title={p.name}
              className={cx(
                'relative block size-16 overflow-hidden rounded-lg bg-surface-2 transition-transform duration-150 hover:-translate-y-0.5 pointer-coarse:size-20',
                auto ? 'border-2 border-dashed border-line-strong opacity-70' : 'border border-line',
              )}
            >
              <img data-patient-photo src={thumbUrl(p)} alt="" className="size-full object-cover" loading="lazy" />
              {p.pending && <PendingBadge />}
              <span className="absolute start-1 top-1 grid size-5 place-items-center rounded-full bg-rail/80 text-xs font-bold text-white tnum">{i + 1}</span>
            </button>
            {!auto && (
              <button
                type="button"
                onClick={() => void remove(p.id)}
                aria-label={t('photos.coverRemove', { name: p.name })}
                title={t('photos.coverRemoveShort')}
                className={cx(
                  'absolute -end-1.5 -top-1.5 grid size-6 place-items-center rounded-full border border-line bg-surface text-ink-2 shadow-sm transition-colors duration-150 hover:bg-danger hover:text-on-danger focus-visible:bg-danger focus-visible:text-on-danger',
                  // the touch area is 44px although the circle stays small
                  'after:absolute after:-inset-2.5 after:content-[""]',
                )}
              >
                <X className="size-3.5" aria-hidden />
              </button>
            )}
          </li>
        ))}
        {Array.from({ length: empty }, (_, k) => (
          <li key={`empty-${k}`} className="shrink-0">
            <button
              type="button"
              onClick={() => setPicking(true)}
              aria-label={t('photos.coverAdd')}
              title={t('photos.coverAdd')}
              className="grid size-16 place-items-center rounded-lg border-2 border-dashed border-line-strong text-ink-3 transition-colors duration-150 hover:border-accent hover:bg-accent-soft/40 hover:text-accent-text pointer-coarse:size-20"
            >
              <Plus className="size-5" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <PhotoPickerDialog
        open={picking}
        onClose={() => setPicking(false)}
        photos={photos}
        cats={cats}
        mode="multi"
        max={COVER_MAX}
        selected={cover.chosen.map((p) => p.id)}
        onApply={(ids) => void apply(ids)}
        title={t('photoPicker.coverTitle')}
        hint={t('photoPicker.coverHint', { max: COVER_MAX })}
        note={t('photoPicker.coverNote')}
      />
    </section>
  );
}
