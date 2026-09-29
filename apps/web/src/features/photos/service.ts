import { db } from '@/storage/db';
import type { PhotoRecord } from '@/domain/types';
import { uid } from '@/lib/text';
import { resolveKind, type PhotoCategory } from '@/features/specialties/catalog';
import { classify, correctedCategory, nameHint } from './classifier';
import { processInBackground } from './pipeline';

export const IMAGE_TYPES = /^image\/(jpeg|png|webp|gif|bmp|avif|heic|heif)$/i;

/** Process, auto-sort and store images for a case. Returns the new photo records. */
export async function addPhotos(
  caseId: string,
  specialty: string,
  cats: PhotoCategory[],
  files: File[],
  onProgress?: (done: number, total: number) => void,
): Promise<PhotoRecord[]> {
  const images = files.filter((f) => IMAGE_TYPES.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
  if (!images.length) return [];
  const corrections = await db.corrections.where('specialty').equals(specialty).toArray();
  const validIds = new Set(cats.map((c) => c.id));
  const start = (await db.photos.where('caseId').equals(caseId).count()) + 0;
  let done = 0;
  const out: PhotoRecord[] = [];

  await Promise.all(
    images.map(async (file, i) => {
      try {
        const p = await processInBackground(file);
        const auto = resolveKind(cats, classify(file.name, p.stats));
        const learned = correctedCategory(p.features, file.name, corrections);
        const category = learned && validIds.has(learned) ? learned : auto;
        const rec: PhotoRecord = {
          id: uid(),
          caseId,
          name: file.name,
          category,
          order: start + i,
          cover: false,
          w: p.w,
          h: p.h,
          blob: p.blob,
          thumb: p.thumb,
          mime: p.mime,
          createdAt: Date.now(),
          features: p.features,
          autoCategory: category,
        };
        await db.photos.add(rec);
        out.push(rec);
      } catch (e) {
        console.warn('Could not process', file.name, e);
      } finally {
        onProgress?.(++done, images.length);
      }
    }),
  );
  return out.sort((a, b) => a.order - b.order);
}

/** Move a photo to another category and remember the correction for next time. */
export async function recategorize(photo: PhotoRecord, to: string, specialty: string) {
  if (photo.category === to) return;
  await db.photos.update(photo.id, { category: to });
  if (photo.autoCategory && photo.autoCategory !== to) {
    await db.corrections.add({
      specialty,
      features: photo.features ?? [],
      nameHint: nameHint(photo.name),
      from: photo.autoCategory,
      to,
      at: Date.now(),
    });
    // Keep the correction set small and recent.
    const all = await db.corrections.where('specialty').equals(specialty).primaryKeys();
    if (all.length > 300) await db.corrections.bulkDelete(all.slice(0, all.length - 300));
  }
}

export async function reorderPhotos(ids: string[]) {
  await db.transaction('rw', db.photos, async () => {
    for (let i = 0; i < ids.length; i++) await db.photos.update(ids[i], { order: i });
  });
}

export async function deletePhoto(id: string) {
  await db.photos.delete(id);
}

export async function replacePhotoImage(id: string, blob: Blob, thumb: Blob, w: number, h: number, mime: string) {
  await db.photos.update(id, { blob, thumb, w, h, mime });
}

export function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}
