import { getSpecialty } from '@/app/stores';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { isSample } from '@/features/sample/flag';
import { photoCategoriesFor, type Specialty } from '@/features/specialties/catalog';

const hash = (text: string): string => {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

const faceCategories = (c: CaseRecord): Set<string> =>
  new Set(
    photoCategoriesFor(getSpecialty(c.specialty))
      .filter((cat) => cat.kind === 'face' || cat.kind === 'profile')
      .map((cat) => cat.id),
  );

const facePhotoIds = (c: CaseRecord, photos: readonly PhotoRecord[]): string[] => {
  const faces = faceCategories(c);
  return photos.filter((p) => faces.has(p.category)).map((p) => p.id).sort();
};

export function consentSignature(c: CaseRecord, photos: readonly PhotoRecord[]): string {
  return hash(JSON.stringify({ patient: c.patient, facePhotos: facePhotoIds(c, photos) }));
}

export function needsCaseAgreement(c: CaseRecord, photos: readonly PhotoRecord[], force: boolean): boolean {
  if (isSample(c)) return false;
  return force || facePhotoIds(c, photos).length > 0;
}

export function consentCurrent(c: CaseRecord, photos: readonly PhotoRecord[], force = false): boolean {
  if (!needsCaseAgreement(c, photos, force)) return true;
  return c.patientConsent?.sig === consentSignature(c, photos);
}

export function isFacePhoto(sp: Specialty, photo: Pick<PhotoRecord, 'category'>): boolean {
  const kind = photoCategoriesFor(sp).find((cat) => cat.id === photo.category)?.kind;
  return kind === 'face' || kind === 'profile';
}
