import type { PhotoRecord } from '@/domain/types';
import { listPhotos } from '@/features/cases/repo';
import { ensureFullPhotos } from '@/features/drive/fullPhotos';

/**
 * The full-size picture of a case photo, as it was before any editing (the un-edited original when there is one: crops, rotation and
 * annotations only get in the way of reading). A photo restored from Google Drive is a small preview until completed; text can only
 * be read from the real image, so it is completed first (it throws the same errors the X-ray reader shows messages for).
 */
export async function loadFullPhotoBlob(caseId: string, photo: PhotoRecord): Promise<Blob> {
  await ensureFullPhotos(caseId, { photoIds: [photo.id] });
  const full = (await listPhotos(caseId)).find((p) => p.id === photo.id);
  const p = full ?? photo;
  return p.orig ?? p.blob;
}
