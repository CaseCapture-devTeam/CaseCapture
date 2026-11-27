import { db } from '@/storage/db';
import { noteLibraryChange } from '@/features/library/changes';
import type { PhotoRecord } from '@/domain/types';
import { isGenericHint, nameHint } from '../classifier';
import type { SorterKind } from '@casecapture/shared';
import { isLearnableKind } from './decide';
import { toB64 } from './embed';
import { photoEmbedder } from './embedPhoto';
import { enqueueExample } from './share';
import { SCAN_CATEGORY_ID } from '@/features/specialties/catalog';

/** The corrections kept per specialty (the newest). */
const CORRECTIONS_PER_SPECIALTY = 300;

/**
 * EVERY choice of a category teaches the sorter: a photo dragged, moved from the menu, moved with "Move all to...", or chosen in "Not sorted yet" (a photo put back where it
 * was, because the dentist confirmed the sorter's guess, teaches too). What is kept is how the picture LOOKS (its 64-number fingerprint, plus the old colour features) and the
 * kind of category chosen: on this device, in the dentist's own library (it follows them to their other devices), and, unless they switched it off, as one anonymous example for the
 * shared sorter (see share.ts). Never the picture and never the file name (a camera or chat-app name is blanked; a descriptive one stays on the device only).
 *
 * `kind` is the kind of the category the photo was put in (null = unknown: nothing is learned). The cover photo, step photos, diagnosis photos and "Don't use" say nothing about what
 * a picture shows, so they never teach. Returns the photo's fingerprint when one was made now (the caller keeps it on the photo).
 */
export async function recordChoice(photo: PhotoRecord, to: string, specialty: string, kind: string | null, confirmed: boolean): Promise<string | undefined> {
  if (!isLearnableKind(kind) || kind === 'profile') return undefined;
  let embed = photo.embed;
  if (!embed) {
    const v = await photoEmbedder().embed(photo.thumb);
    if (v) embed = toB64(v);
  }
  const hint = nameHint(photo.name);
  // an intraoral SCAN is filed under the intraoral kind but is not a camera photo: it never teaches the local or shared sorter
  if (to === SCAN_CATEGORY_ID) return photo.embed ? undefined : embed;
  await db.corrections.add({
    specialty,
    features: photo.features ?? [],
    // A camera / chat-app name ("IMG-...-WA0027") teaches nothing: only the picture's own features are kept for it.
    nameHint: isGenericHint(hint) ? '' : hint,
    from: photo.autoCategory ?? photo.category,
    to,
    at: Date.now(),
    kind,
    ...(embed ? { embed } : {}),
  });
  // Keep the correction set small and recent.
  const all = await db.corrections.where('specialty').equals(specialty).primaryKeys();
  if (all.length > CORRECTIONS_PER_SPECIALTY) await db.corrections.bulkDelete(all.slice(0, all.length - CORRECTIONS_PER_SPECIALTY));
  noteLibraryChange('learning');
  // an intraoral SCAN is filed under the intraoral kind but is not a camera photo: it never teaches the shared sorter as one
  if (embed && to !== SCAN_CATEGORY_ID) void enqueueExample({ kind: kind as SorterKind, specialty, vec: embed, source: confirmed ? 'auto_ok' : 'corrected', ...(photo.extra ? { x: photo.extra } : {}) });
  return photo.embed ? undefined : embed;
}
