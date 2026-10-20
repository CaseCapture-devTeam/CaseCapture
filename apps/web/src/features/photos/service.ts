import { beginBusy } from '@/app/busy';
import { db } from '@/storage/db';
import { noteLibraryChange } from '@/features/library/changes';
import type { CompositeInfo, EditRecipe } from '@casecapture/shared';
import { tombstoneId, type PhotoRecord } from '@/domain/types';
import { uid } from '@/lib/text';
import { resolveKind, type PhotoCategory } from '@/features/specialties/catalog';
import { classify, correctedCategory, isGenericHint, nameHint } from './classifier';
import { hashBlob } from './dhash';
import { processInBackground } from './pipeline';
import { withoutTiny } from './tiny';
import { tinyFields } from './tinyBuild';
import { dropTiny, putTiny } from './tinyStore';
import { putPhotos } from '@/storage/photoSync';
import { assertReadable } from './health/guard';
import { readExifDate } from './phase/exifDate';
import { placeContextOf, placer, type Place, type PlaceContext } from './phase/phases';

export const IMAGE_TYPES = /^image\/(jpeg|png|webp|gif|bmp|avif|heic|heif)$/i;

/**
 * A change to a photo is a change to its case: the case's `updatedAt` moves forward (never back) so a copy of the case from
 * another place can tell which side is newer. Only that one field is written, so the case editor's own autosave and its undo
 * history are not affected (its next save simply stamps a later time). Call inside the transaction that changed the photo.
 */
async function touchCase(caseId: string, at: number) {
  await db.cases.where('id').equals(caseId).modify((c) => {
    if (c.updatedAt < at) c.updatedAt = at;
  });
}

/** Process, auto-sort and store images for a case. Returns the new photo records. */
/**
 * The dentist's corrections for a specialty. Corrections saved by older versions may carry a generic name hint ("img wa" for every
 * WhatsApp photo); those hints are blanked here, once, so they stop capturing every later photo with the same boilerplate name. The
 * picture features of such corrections are kept: they still teach by what the photo looks like.
 */
async function loadCorrections(specialty: string) {
  const rows = await db.corrections.where('specialty').equals(specialty).toArray();
  const stale = rows.filter((c) => c.nameHint && isGenericHint(c.nameHint));
  if (stale.length) {
    await Promise.all(stale.map((c) => db.corrections.update(c.id!, { nameHint: '' })));
    for (const c of stale) c.nameHint = '';
  }
  return rows;
}

/** Bring photos into a case (the cut-down copies, the sorting and the saving take a while): counted as a long job, see app/busy. */
export interface AddPhotosOptions {
  /** Put every new photo in this category instead of the one the sorter picks (ignored when the specialty has no such category). */
  category?: string;
  /** The photos were taken a moment ago with the camera of this device: a picture with no date inside it was taken now. */
  fresh?: boolean;
  /** What the rules for "start, during, final" need to know about the case (the editor passes it: it knows whether every step is ticked). Without it the case on the device is read. */
  placeContext?: PlaceContext;
}

export async function addPhotos(
  caseId: string,
  specialty: string,
  cats: PhotoCategory[],
  files: File[],
  onProgress?: (done: number, total: number) => void,
  opts: AddPhotosOptions = {},
): Promise<PhotoRecord[]> {
  const endBusy = beginBusy('photos');
  try {
    return await importPhotos(caseId, specialty, cats, files, onProgress, opts);
  } finally {
    endBusy();
  }
}

async function importPhotos(
  caseId: string,
  specialty: string,
  cats: PhotoCategory[],
  files: File[],
  onProgress: ((done: number, total: number) => void) | undefined,
  opts: AddPhotosOptions,
): Promise<PhotoRecord[]> {
  const images = files.filter((f) => IMAGE_TYPES.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
  if (!images.length) return [];
  const corrections = await loadCorrections(specialty);
  const validIds = new Set(cats.map((c) => c.id));
  const forced = opts.category && validIds.has(opts.category) ? opts.category : null;
  const start = (await db.photos.where('caseId').equals(caseId).count()) + 0;
  let done = 0;
  const out: PhotoRecord[] = [];
  // When each picture was taken (the camera's own date inside the file; never the file's "last modified"), and what the case already holds, so the batch can be placed as a whole.
  const addedAt = Date.now();
  const taken = await Promise.all(images.map(async (f) => (await readExifDate(f)) ?? (opts.fresh ? addedAt : null)));
  const heldTimes = (await db.photos.where('caseId').equals(caseId).toArray()).filter((r) => !r.composite).map((r) => r.takenAt).filter((x): x is number => typeof x === 'number');
  const caseRow = opts.placeContext ? undefined : await db.cases.get(caseId);
  const ctx: PlaceContext | undefined = opts.placeContext ?? (caseRow ? placeContextOf(caseRow) : undefined);
  const kindOf = new Map(cats.map((c) => [c.id, c.kind]));
  // (each photo is placed once its category is known: a "During" or "Final" category says its phase)
  const placeOne = ctx ? placer(taken, heldTimes, ctx, addedAt) : null;

  await Promise.all(
    images.map(async (file, i) => {
      try {
        const p = await processInBackground(file);
        const auto = resolveKind(cats, classify(file.name, p.stats));
        const learned = correctedCategory(p.features, file.name, corrections);
        // A photo added for a treatment step goes to that category as it is: the sorter has no say, and learns nothing from it.
        const category = forced ?? (learned && validIds.has(learned) ? learned : auto);
        // The fingerprint of the original thumbnail is worked out once, here, and kept with the photo (null = this browser cannot read it).
        const hash = await hashBlob(p.thumb);
        const now = Date.now();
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
          createdAt: now,
          updatedAt: now,
          ...(taken[i] != null ? { takenAt: taken[i]! } : {}),
          features: p.features,
          ...(forced ? {} : { autoCategory: category }),
          ...(hash ? { hash } : {}),
        };
        const place = placeOne?.({ id: rec.id, takenAt: taken[i] ?? null, kind: kindOf.get(category) });
        if (place) applyPlace(rec, place);
        await db.transaction('rw', db.photos, db.cases, async () => {
          await db.photos.add(rec);
          await touchCase(caseId, now);
        });
        // The thumbnail's bytes are at hand: keep the small display copy (its own table) from the start; the background filler covers every other way a photo arrives.
        // The copy is also carried on the photo handed back, in memory only.
        const tiny = await tinyFields(rec);
        if (tiny) {
          await putTiny(rec.id, tiny);
          Object.assign(rec, tiny);
        }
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

/** Put a place on a photo record in memory (the same fields `placePhotos` writes). */
function applyPlace(p: PhotoRecord, place: Place): void {
  p.phase = place.phase;
  if (place.phase === 'd') p.visit = place.visit;
  else delete p.visit;
}

/**
 * Put photos in their place in the treatment (start, a visit, final). Every photo moved gets a new stamp, so the change travels to the dentist's other devices and wins over an older copy,
 * and the case moves forward. Photos that are gone are skipped.
 */
export async function placePhotos(moves: ReadonlyArray<{ id: string; place: Place }>): Promise<void> {
  if (!moves.length) return;
  await db.transaction('rw', db.photos, db.cases, async () => {
    const now = Date.now();
    const touched = new Set<string>();
    for (const { id, place } of moves) {
      const p = await db.photos.get(id);
      if (!p) continue;
      if (p.phase === place.phase && (p.visit ?? '') === (place.phase === 'd' ? place.visit : '')) continue;
      // (only these fields are written: the pictures of the row are not touched)
      await db.photos.update(id, { phase: place.phase, visit: place.phase === 'd' ? place.visit : undefined, updatedAt: Math.max(now, (p.updatedAt ?? p.createdAt) + 1) });
      touched.add(p.caseId);
    }
    for (const caseId of touched) await touchCase(caseId, now);
  });
}

/** Move a photo to another category and remember the correction for next time. */
export async function recategorize(photo: PhotoRecord, to: string, specialty: string) {
  if (photo.category === to) return;
  await setPhotoCategory(photo.id, to);
  if (photo.autoCategory && photo.autoCategory !== to) {
    await db.corrections.add({
      specialty,
      features: photo.features ?? [],
      // A camera / chat-app name ("IMG-…-WA0027") teaches nothing: only the picture's own features are kept for it.
      nameHint: isGenericHint(nameHint(photo.name)) ? '' : nameHint(photo.name),
      from: photo.autoCategory,
      to,
      at: Date.now(),
    });
    // Keep the correction set small and recent.
    const all = await db.corrections.where('specialty').equals(specialty).primaryKeys();
    if (all.length > 300) await db.corrections.bulkDelete(all.slice(0, all.length - 300));
    noteLibraryChange('learning');
  }
}

/** Change one photo's category (no learning: see `recategorize` for a correction made by the dentist). */
export async function setPhotoCategory(id: string, category: string) {
  await db.transaction('rw', db.photos, db.cases, async () => {
    const p = await db.photos.get(id);
    if (!p) return;
    const now = Date.now();
    await db.photos.update(id, { category, updatedAt: now });
    await touchCase(p.caseId, now);
  });
}

/** Mark a photo as a cover photo, or not. */
export async function setPhotoCover(id: string, cover: boolean) {
  await db.transaction('rw', db.photos, db.cases, async () => {
    const p = await db.photos.get(id);
    if (!p) return;
    const now = Date.now();
    await db.photos.update(id, { cover, updatedAt: now });
    await touchCase(p.caseId, now);
  });
}

/** Put the photos in this order. Only the photos that really moved get a new stamp. */
export async function reorderPhotos(ids: string[]) {
  await db.transaction('rw', db.photos, db.cases, async () => {
    const now = Date.now();
    const rows = await db.photos.bulkGet(ids);
    const touched = new Set<string>();
    for (let i = 0; i < ids.length; i++) {
      const p = rows[i];
      if (!p || p.order === i) continue;
      await db.photos.update(p.id, { order: i, updatedAt: now });
      touched.add(p.caseId);
    }
    for (const caseId of touched) await touchCase(caseId, now);
  });
}

/**
 * Delete a photo for good. It leaves a tombstone so a restore or sync from another copy cannot bring it back (and its Google Drive copy
 * is deleted). So it only happens while the photo can still be READ on this device: when the reader is stuck, an Undo could not put the
 * photo back. Throws `PicturesUnreadableError` instead, and nothing changes.
 */
export async function deletePhoto(id: string) {
  const row = await db.photos.get(id);
  if (!row) return;
  await assertReadable(row, { alsoWhenStuck: true });
  await db.transaction('rw', db.photos, db.cases, db.tombstones, async () => {
    const p = await db.photos.get(id);
    if (!p) return;
    const at = Math.max(Date.now(), (p.updatedAt ?? p.createdAt) + 1);
    await db.photos.delete(id);
    await db.tombstones.put({ id: tombstoneId('photo', id), kind: 'photo', refId: id, caseId: p.caseId, at });
    await touchCase(p.caseId, at);
  });
}

/** Undo of `deletePhoto`: the photo comes back with a fresh stamp (newer than its tombstone, which is removed). */
export async function restorePhoto(photo: PhotoRecord) {
  // The pictures handed back are the copies held in memory: if the device cannot read them now, putting them back would store a broken photo.
  await assertReadable(photo);
  await db.transaction('rw', db.photos, db.photoSync, db.cases, db.tombstones, async () => {
    const now = Date.now();
    // Its Drive copy was deleted when the deletion was backed up: it must be uploaded again.
    await putPhotos(db, [{ ...withoutTiny(photo), updatedAt: now, driveFileId: null, driveSyncedAt: null, driveSig: null }]);
    await db.tombstones.delete(tombstoneId('photo', photo.id));
    await touchCase(photo.caseId, now);
  });
}

/**
 * What an edit changes besides the picture. `orig` is the untouched image the recipe was applied to: it is stored the FIRST time a
 * photo is edited and never replaced after that (a later edit starts from the same original again).
 */
export interface PhotoEditChange {
  orig: Blob;
  recipe: EditRecipe;
}

/** Thrown when a photo that is only a small preview (not downloaded from Google Drive yet) is asked to be edited. */
export class PhotoNotReadyError extends Error {
  constructor() {
    super('The full picture is not on this device yet.');
    this.name = 'PhotoNotReadyError';
  }
}

/**
 * Put a new picture in place of a photo's own.
 *  - `edit` undefined: just a new picture (the photo's edit details are left alone).
 *  - `edit` given: the picture is the RENDERED result of `edit.recipe` on `edit.orig`; the original is kept (the first one stays).
 *  - `edit` null: the photo is back to its original: `blob` is the original, and the stored original and recipe are dropped.
 * `hash` stays whatever the case: it is the fingerprint of the ORIGINAL picture, so a touched-up photo is never mistaken for a new
 * one (and an edit can never cause a new charge). A new image is a complete one: it also ends any "small preview only" state.
 */
export async function replacePhotoImage(id: string, blob: Blob, thumb: Blob, w: number, h: number, mime: string, edit?: PhotoEditChange | null) {
  await db.transaction('rw', db.photos, db.cases, async () => {
    const p = await db.photos.get(id);
    if (!p) return;
    if (edit && p.pending) throw new PhotoNotReadyError();
    const now = Date.now();
    const next: PhotoRecord = { ...p, blob, thumb, w, h, mime, updatedAt: now, pending: false, thumbPlaceholder: false };
    if (edit === null) {
      delete next.orig;
      delete next.edit;
    } else if (edit) {
      next.orig = p.orig ?? edit.orig;
      next.edit = edit.recipe;
    }
    await db.photos.put(next);
    await touchCase(p.caseId, now);
  });
  await dropTiny([id]); // the old display copy shows the old picture
}

export interface RenderedPicture {
  blob: Blob;
  thumb: Blob;
  w: number;
  h: number;
  mime: string;
}

export interface NewComposite {
  caseId: string;
  category: string;
  name: string;
  picture: RenderedPicture;
  composite: CompositeInfo;
}

/**
 * Store a before/after picture as a NEW photo of the case, right after the later of the two photos it was made from. Like any added
 * photo it gets its own fingerprint (worked out from its own thumbnail) and stamps; the case moves forward. The reuse guard
 * leaves composites out of its comparison (see `isCompositePhoto`), so adding one never costs a case.
 */
export async function addCompositePhoto(input: NewComposite): Promise<PhotoRecord> {
  const hash = await hashBlob(input.picture.thumb);
  const now = Date.now();
  const rec: PhotoRecord = {
    id: uid(),
    caseId: input.caseId,
    name: input.name,
    category: input.category,
    order: 0,
    cover: false,
    w: input.picture.w,
    h: input.picture.h,
    blob: input.picture.blob,
    thumb: input.picture.thumb,
    mime: input.picture.mime,
    createdAt: now,
    updatedAt: now,
    composite: input.composite,
    ...(hash ? { hash } : {}),
  };
  await db.transaction('rw', db.photos, db.cases, async () => {
    const rows = (await db.photos.where('caseId').equals(input.caseId).toArray()).sort((a, b) => a.order - b.order);
    const after = Math.max(rows.findIndex((r) => r.id === input.composite.leftId), rows.findIndex((r) => r.id === input.composite.rightId));
    const at = after < 0 ? rows.length : after + 1;
    rows.splice(at, 0, rec);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      if (r === rec) {
        rec.order = i;
        await db.photos.add(rec);
      } else if (r.order !== i) {
        await db.photos.update(r.id, { order: i, updatedAt: now });
      }
    }
    await touchCase(input.caseId, now);
  });
  return rec;
}

/**
 * The dentist changed a before/after picture's settings: its picture is drawn again and its details replaced. The picture is a
 * made one, so any "edit this picture" original/recipe is dropped (the pair settings are its recipe). The fingerprint stays.
 */
export async function updateCompositePhoto(id: string, input: { category: string; picture: RenderedPicture; composite: CompositeInfo }) {
  await db.transaction('rw', db.photos, db.cases, async () => {
    const p = await db.photos.get(id);
    if (!p) return;
    const now = Date.now();
    const next: PhotoRecord = {
      ...p,
      category: input.category,
      blob: input.picture.blob,
      thumb: input.picture.thumb,
      w: input.picture.w,
      h: input.picture.h,
      mime: input.picture.mime,
      composite: input.composite,
      updatedAt: now,
      pending: false,
      thumbPlaceholder: false,
    };
    delete next.orig;
    delete next.edit;
    await db.photos.put(next);
    await touchCase(p.caseId, now);
  });
  await dropTiny([id]); // the old display copy shows the old picture
}

export function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}
