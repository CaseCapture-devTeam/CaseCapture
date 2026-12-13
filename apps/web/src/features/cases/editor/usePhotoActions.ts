import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useEditor } from '@/app/stores';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { deletePhoto, recategorize, restorePhoto } from '@/features/photos/service';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { toast } from '@/ui/overlays';
import { addPointPhoto, photosOfPoint, pointsOfPhoto, writePointPhotos } from '../pointPhotos';
import { dropPointLinks, dropPointLinksOnDraft } from './pointPhotoActions';

/** Where a photo stood in the case's "beside the name", "before" and "after" lists, so a deletion can be undone completely. */
export interface PhotoRoles {
  hero: boolean;
  /** Position in `beforeIds` / `afterIds`, or -1. */
  before: number;
  after: number;
  /** The diagnosis points the photo was on (and the tooth it was taken for), so the same undo links it back. */
  points: Array<{ key: string; t?: string }>;
}

export function rolesOf(c: CaseRecord | null, id: string): PhotoRoles {
  const points = pointsOfPhoto(c?.pointPhotos, id).map((key) => {
    const t = photosOfPoint(c?.pointPhotos, key).find((x) => x.id === id)?.t;
    return { key, ...(t ? { t } : {}) };
  });
  return { hero: c?.heroId === id, before: c?.beforeIds.indexOf(id) ?? -1, after: c?.afterIds.indexOf(id) ?? -1, points };
}

/** Put a photo back into the roles it had (only where nothing else has taken the place since). */
export function restoreRoles(d: CaseRecord, id: string, r: PhotoRoles) {
  if (r.hero && d.heroId === null) d.heroId = id;
  if (r.before >= 0 && !d.beforeIds.includes(id)) d.beforeIds.splice(Math.min(r.before, d.beforeIds.length), 0, id);
  if (r.after >= 0 && !d.afterIds.includes(id)) d.afterIds.splice(Math.min(r.after, d.afterIds.length), 0, id);
  if (r.points.length) {
    let pp = d.pointPhotos;
    for (const x of r.points) pp = addPointPhoto(pp, x.key, id, x.t);
    writePointPhotos(d, pp);
  }
}

/**
 * Removes the photo at once (and from the cover / "beside the name" / before / after choices); the toast's Undo brings it all back.
 * Every way of deleting a photo (the tile, the phone's actions panel, a treatment step's menu) ends here. While this device cannot read
 * its pictures nothing is deleted: the dentist is told so, and the photo and every choice that uses it stay as they were.
 */
export async function removePhoto(p: PhotoRecord, t: TFunction): Promise<void> {
  const roles = rolesOf(useEditor.getState().c, p.id);
  try {
    await deletePhoto(p.id);
  } catch (e) {
    if (!(e instanceof PicturesUnreadableError)) throw e;
    toast(t('photoHealth.deleteBlocked'), { tone: 'error', duration: 7000 });
    return;
  }
  useEditor.getState().update((d) => {
    if (d.heroId === p.id) d.heroId = null;
    d.beforeIds = d.beforeIds.filter((x) => x !== p.id);
    d.afterIds = d.afterIds.filter((x) => x !== p.id);
    // The photo is gone: it leaves the diagnosis points too (an undo puts it back on them).
    dropPointLinksOnDraft(d, p.id);
  });
  await useEditor.getState().refreshPhotos();
  toast(t('photos.deleted'), {
    action: {
      label: t('common.undo'),
      run: async () => {
        try {
          await restorePhoto(p);
        } catch (e) {
          // The photo is gone and could not be put back: say so plainly (never a silent failure).
          console.warn('Could not undo the photo removal', e);
          toast(t(e instanceof PicturesUnreadableError ? 'photoHealth.undoUnreadable' : 'photoHealth.undoFailed'), { tone: 'error', duration: 7000 });
          return;
        }
        // Only while the same case is still open: the roles live in the case, which may have been closed since.
        if (useEditor.getState().c?.id === p.caseId) useEditor.getState().update((d) => restoreRoles(d, p.id, roles));
        await useEditor.getState().refreshPhotos();
      },
    },
  });
}

/**
 * What can be done to one photo besides opening it: use it as a "before" or "after" photo, put it in another category, delete it
 * (with an Undo that brings back the photo and every role it had). Shared by the tile on tablets and desktops and by the
 * actions panel on phones, so both behave the same.
 */
export function usePhotoActions(p: PhotoRecord, c: CaseRecord, cats: PhotoCategory[]) {
  const { t } = useTranslation();

  const isCover = p.cover;
  const isHero = c.heroId === p.id;
  const isBefore = c.beforeIds.includes(p.id);
  const isAfter = c.afterIds.includes(p.id);

  const toggleBefore = () => {
    useEditor.getState().update((d) => {
      d.beforeIds = d.beforeIds.includes(p.id) ? d.beforeIds.filter((x) => x !== p.id) : [...d.beforeIds, p.id];
    });
  };
  const toggleAfter = () => {
    useEditor.getState().update((d) => {
      d.afterIds = d.afterIds.includes(p.id) ? d.afterIds.filter((x) => x !== p.id) : [...d.afterIds, p.id];
    });
  };
  const changeCategory = async (to: string) => {
    if (to === p.category) return;
    const from = p.autoCategory;
    await recategorize(p, to, c.specialty, cats);
    // A photo in "Don't use" is shown nowhere: it leaves the diagnosis points.
    if (to === 'unused') dropPointLinks(p.id);
    await useEditor.getState().refreshPhotos();
    if (from && from !== to) {
      const label = cats.find((x) => x.id === to)?.label ?? to;
      toast(t('photos.learned', { cat: label }));
    }
  };
  const remove = () => removePhoto(p, t);

  return { isCover, isHero, isBefore, isAfter, toggleBefore, toggleAfter, changeCategory, remove };
}
