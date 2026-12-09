import type { TFunction } from 'i18next';
import { FullPhotosError } from './fullPhotos';

/** A plain-words explanation of why the full-size photos could not be downloaded (EN/AR through `drive.photos.*`). */
export function fullPhotosMessage(e: unknown, t: TFunction): string {
  const reason = e instanceof FullPhotosError ? e.reason : 'failed';
  if (reason === 'missing') return t('drive.photos.missing', { count: e instanceof FullPhotosError ? Math.max(1, e.count) : 1 });
  return t(`drive.photos.${reason}`);
}
