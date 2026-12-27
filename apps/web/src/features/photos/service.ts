import { beginBusy } from '@/app/busy';
import { db } from '@/storage/db';
import { BRAIN_KINDS, extrasOf, type CompositeInfo, type EditRecipe, type SorterKind } from '@casecapture/shared';
import { tombstoneId, type PhotoRecord } from '@/domain/types';
import { uid } from '@/lib/text';
import { SCAN_CATEGORY_ID, type PhotoCategory } from '@/features/specialties/catalog';
import { classifyByName, isGenericHint, isGrayscale } from './classifier';
import { decide } from './sorter/decide';
import { fromB64, toB64 } from './sorter/embed';
import { photoEmbedder } from './sorter/embedPhoto';
import { faceCheck } from './sorter/faceDetect';
import { gatherEvidence } from './sorter/gather';
import { sorterAvailability, type SorterAvailability } from './sorter/availability';
import { statsOfThumb } from './sorter/restats';
import { enqueueExample, loadSharedModel, sorterShareEnabled } from './sorter/share';
import { recordChoice } from './sorter/learn';
import { hashBlob } from './dhash';
import { makeCanvas, THUMB_MAX, toBlob, type ProcessedImage } from './process';
import { isBlankPictureError, looksFlat, WORKER_STOPPED } from './flat';
import { processInBackground } from './pipeline';
import { peekSize } from './peekSize';
import { toast } from '@/ui/overlays';
import i18n from '@/i18n';
import { importStarted, runLimited } from './importQueue';
import { warmSorterWhenIdle } from './sorter/warm';
import { importConcurrency, wantsLightSorter } from '@/lib/memory';
import { withoutTiny } from './tiny';
import { tinyFields } from './tinyBuild';
import { dropTiny, putTiny } from './tinyStore';
import { putPhotos } from '@/storage/photoSync';
import { assertReadable } from './health/guard';
import { readExifCamera, readExifDate } from './phase/exifDate';
import { placeContextOf, placer, type Place, type PlaceContext } from './phase/phases';

const IMAGE_TYPES = /^image\/(jpeg|png|webp|gif|bmp|avif|heic|heif)$/i;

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
async function loadCorrections() {
  // Every specialty's corrections: what was learned about a photo's KIND helps in any specialty (the sorter prefers the specialty's own, see sorter/decide.ts).
  const rows = await db.corrections.toArray();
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
  const corrections = await loadCorrections();
  const shared = opts.category ? null : await loadSharedModel();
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

  // A couple of photos at a time (one on a small device): every photo in flight holds its decoded picture in memory.
  const endImport = importStarted(images.length);
  const lightSorter = wantsLightSorter();
  // (one quick test of the browser's canvas, remembered for the session; it cannot fail or wait, see sorter/availability.ts)
  const availability: SorterAvailability = forced ? 'ok' : await sorterAvailability().catch(() => 'ok' as const);
  let keptOriginals = 0;
  await runLimited(images, importConcurrency(), async (file, i) => {
      try {
        // A picture that came out empty three times (see processWithRetry) is never kept as the photo: the dentist's own file is kept as it is, and they are told.
        const made = await processInBackground(file).then(
          (p) => ({ p, asIs: false }),
          async (e: unknown) => {
            // (also when the image worker itself stopped, most often a device out of memory: the photo is kept, never dropped without a word)
            if (!isBlankPictureError(e) && !isWorkerStopped(e)) throw e;
            return { p: await keptAsIs(file), asIs: true };
          },
        );
        const p = made.p;
        if (made.asIs) keptOriginals++;
        // A photo added for a treatment step goes to that category as it is: the sorter has no say, and learns nothing from it.
        let embed: string | undefined;
        let extra: number[] | null = null;
        let decision: ReturnType<typeof decide> | null = null;
        if (!forced && made.asIs) {
          // (its pixels cannot be read on this device right now: only the file name, the camera and the dentist's earlier choices sort it)
          decision = decide({ name: file.name, stats: null, camera: await readExifCamera(file), w: p.w, h: p.h, corrections, shared, specialty, cats });
        } else if (!forced) {
          // The looks the sorter reads: a face check (not for a gray X-ray or a file named by its content) and the photo's fingerprint. Both run on this device; either may be unavailable (then null).
          // (A browser that hides picture details from the page gives nothing from pixels: only the file name and the dentist's earlier choices can sort, see sorter/gather.ts.)
          const [g, camera] = await Promise.all([gatherEvidence({ name: file.name, thumb: p.thumb, stats: p.stats, features: p.features, availability, light: lightSorter }), readExifCamera(file)]);
          embed = g.embed ? toB64(g.embed) : undefined;
          extra = extrasOf({ stats: g.stats, face: g.face, w: p.w, h: p.h, camera, gray: !!g.stats && isGrayscale(g.stats) });
          decision = decide({ name: file.name, stats: g.stats, face: g.face, embed: g.embed, camera, w: p.w, h: p.h, features: g.features, corrections, shared, specialty, cats });
        }
        const category = forced ?? decision!.category;
        // The fingerprint of the original thumbnail is worked out once, here, and kept with the photo (null = this browser cannot read it).
        // (none for a file kept as it is: drawn empty on this device, its fingerprint would match every other empty one)
        const hash = made.asIs ? null : await hashBlob(p.thumb);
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
          // Not sure where it goes: it waits in "Not sorted yet" until the dentist chooses (the category above is only where it is filed meanwhile).
          ...(decision && !decision.sure ? { unsure: true } : {}),
          ...(embed ? { embed } : {}),
          ...(extra ? { extra } : {}),
          ...(decision?.source === 'brain' ? { autoByBrain: true } : {}),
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
  }).finally(() => {
    endImport();
    if (keptOriginals > 0) toast(i18n.t('photoHealth.keptAsIs'), { duration: 12_000 });
    // (the sorter's engines are made ready for the next photos only now, after the last photo of this batch, never while photos are being made)
    if (!forced) warmSorterWhenIdle();
  });
  return out.sort((a, b) => a.order - b.order);
}

/** The size used when even the file's own header cannot tell it (a rare file kept as it is: the size only shapes its frame until it is replaced). */
const UNKNOWN_SIZE = { w: 1600, h: 1200 };

const isWorkerStopped = (e: unknown): boolean => e instanceof Error && e.message === WORKER_STOPPED;

/**
 * A photo whose cut-down copies came out empty on this device (see flat.ts), or whose image worker stopped: the dentist's own file is kept as the photo, unchanged, so
 * the picture is never lost. Its thumbnail is made once more here on the page, a different way (an image element drawn on a page canvas, at thumbnail size only); when that
 * comes out empty too, the original file is the thumbnail as well (an image tag shows a file without drawing it on a canvas; it is heavy, but it is the real picture).
 */
async function keptAsIs(file: File): Promise<ProcessedImage> {
  const small = await pageThumb(file);
  const size = (small && { w: small.w, h: small.h }) || (await peekSize(file)) || UNKNOWN_SIZE;
  return { blob: file, thumb: small?.thumb ?? file, mime: file.type || 'image/jpeg', w: size.w, h: size.h, stats: null, features: null };
}

/** The thumbnail of a file drawn from an image element on a page canvas (and the picture's own size, turned the way it is shown), or null when it cannot be made or comes out empty. */
async function pageThumb(file: File): Promise<{ thumb: Blob; w: number; h: number } | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) return null;
    const k = Math.min(1, THUMB_MAX / Math.max(w, h));
    const c = makeCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), true);
    const g = c.getContext('2d') as CanvasRenderingContext2D | null;
    if (!g) return null;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    if (looksFlat(c)) return null;
    return { thumb: await toBlob(c, 'image/jpeg', 0.8), w, h };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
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

/**
 * "Sort these photos": tries again to sort the photos waiting in "Not sorted yet" (after the dentist allowed the site in the browser's privacy shield, or when the sorter's engine could not start the
 * first time). The browser test runs again first. A photo is moved out of the group only when the sorter is now SURE; every other photo stays where it waits. Nothing is learned from this (only the
 * dentist's own choices teach the sorter). One photo at a time, so a small device never holds several pictures in memory.
 */
export async function resortUnsorted(photos: readonly PhotoRecord[], specialty: string, cats: PhotoCategory[]): Promise<{ sorted: number; remaining: number; availability: SorterAvailability }> {
  const availability = await sorterAvailability({ fresh: true }).catch(() => 'ok' as const);
  const waiting = photos.filter((p) => p.unsure && p.category !== 'unused');
  if (!waiting.length) return { sorted: 0, remaining: 0, availability };
  const endBusy = beginBusy('photos');
  let sorted = 0;
  try {
    const corrections = await loadCorrections();
    const shared = await loadSharedModel();
    const light = wantsLightSorter();
    for (const p of waiting) {
      try {
        const row = await db.photos.get(p.id);
        if (!row?.unsure || !row.thumb) continue;
        const px = availability === 'canvas_protected' ? null : await statsOfThumb(row.thumb, row.w, row.h);
        const g = await gatherEvidence({ name: row.name, thumb: row.thumb, stats: px?.stats ?? null, features: px?.features ?? row.features ?? null, availability, light });
        const embed = g.embed ?? (availability === 'canvas_protected' ? null : fromB64(row.embed));
        const d = decide({ name: row.name, stats: g.stats, face: g.face, embed, features: g.features, corrections, shared, specialty, cats });
        if (!d.sure) continue;
        await db.transaction('rw', db.photos, db.cases, async () => {
          const now = Date.now();
          await db.photos.update(row.id, { category: d.category, autoCategory: d.category, unsure: undefined, updatedAt: Math.max(now, (row.updatedAt ?? row.createdAt) + 1), ...(g.embed ? { embed: toB64(g.embed) } : {}) });
          await touchCase(row.caseId, now);
        });
        sorted++;
      } catch (e) {
        console.warn('Could not sort', p.name, e);
      }
    }
  } finally {
    endBusy();
  }
  return { sorted, remaining: waiting.length - sorted, availability };
}

/**
 * Move a photo to another category (or, for a photo waiting in "Not sorted yet", choose its category: also the one it is filed in already) and teach the sorter: EVERY such choice teaches
 * (see sorter/learn.ts), not only a correction of the sorter's guess. The `cats` argument (the specialty's categories) tells what KIND the chosen category is; without it nothing is learned.
 */
export async function recategorize(photo: PhotoRecord, to: string, specialty: string, cats?: PhotoCategory[]) {
  const wasUnsure = !!photo.unsure;
  if (photo.category === to && !wasUnsure) return;
  await setPhotoCategory(photo.id, to);
  const kind = cats?.find((c) => c.id === to)?.kind ?? null;
  // A photo the sorter was unsure about, put where the sorter guessed, confirms the guess; any other choice corrects the sorter (or simply tells it, for a photo it never sorted).
  const confirmed = wasUnsure && photo.category === to;
  const embed = await recordChoice(photo, to, specialty, kind, confirmed).catch(() => undefined);
  // the choice has taught the sorter: a later export does not send this photo again as a "silent yes"
  await db.photos.update(photo.id, { ...(embed ? { embed } : {}), taught: true }).catch(() => undefined);
}

/** The most photos one export confirms (a dentist's daily share of the shared sorter is limited anyway). */
const SILENT_YES_MAX = 60;

/**
 * THE SILENT "YES". When a case is exported, the dentist has looked at its photos: every photo the SORTER placed and the dentist left where it was is a correct answer, and teaches the
 * shared sorter as one (`auto_ok`), with no tap. Only photos the sorter placed by itself (never one added to a category directly, a before/after picture, one still waiting in "Not sorted
 * yet", one moved by hand: a move already taught), only kinds about looks, and each photo only once. With "Help improve photo sorting" off nothing is sent (see sorter/share.ts).
 * Returns how many were sent. Never throws.
 */
export async function confirmSortedPhotos(caseId: string, specialty: string, cats: PhotoCategory[]): Promise<number> {
  try {
    if (!sorterShareEnabled()) return 0;
    const kindOf = new Map(cats.map((c) => [c.id, c.kind]));
    const photos = (await db.photos.where('caseId').equals(caseId).toArray()).filter(
      (p) =>
        !p.composite &&
        !p.unsure &&
        !p.taught &&
        !p.autoByBrain &&
        !!p.autoCategory &&
        p.category === p.autoCategory &&
        p.category !== SCAN_CATEGORY_ID &&
        !!p.embed &&
        isBrainKind(kindOf.get(p.category)),
    );
    let sent = 0;
    for (const p of photos.slice(0, SILENT_YES_MAX)) {
      const ok = await enqueueExample({ kind: kindOf.get(p.category) as SorterKind, specialty, vec: p.embed!, source: 'auto_ok', ...(p.extra ? { x: p.extra } : {}) });
      if (!ok) continue;
      sent++;
      // at-most-once: mark taught after enqueue so a lost queue does not send this photo again. If the queue is lost before flush, the example is gone with it.
      await db.photos.update(p.id, { taught: true }).catch(() => undefined);
    }
    return sent;
  } catch {
    return 0;
  }
}

const isBrainKind = (k: string | undefined): boolean => !!k && (BRAIN_KINDS as readonly string[]).includes(k);

/** Change one photo's category (no learning: see `recategorize` for a choice made by the dentist). The photo is no longer "not sorted yet". */
export async function setPhotoCategory(id: string, category: string, opts: { keepUnsure?: boolean } = {}) {
  await db.transaction('rw', db.photos, db.cases, async () => {
    const p = await db.photos.get(id);
    if (!p) return;
    const now = Date.now();
    await db.photos.update(id, { category, updatedAt: now, ...(opts.keepUnsure ? {} : { unsure: undefined }) });
    await touchCase(p.caseId, now);
  });
}

/** The categories a re-sort never takes a photo out of: what the dentist put there on purpose (a step's photo, a diagnosis photo, "Don't use", the cover photo). */
const KEEP_ON_RESORT: ReadonlySet<string> = new Set(['steps', 'diagnosis', 'unused', 'profile']);

/**
 * "Sort again": the photos of a case the SORTER placed are sorted again with today's rules (a better sorter, or what the dentist taught it since). A photo the dentist placed
 * himself is never touched: one he moved (its category is not the one the sorter gave it), one added straight to a category (a step's photo), a before/after picture he made,
 * one in a category kept on purpose. Each photo is read again on this device (its colours, a face, its fingerprint, the camera in the file); nothing is sent anywhere.
 * Returns how many photos were looked at and how many moved.
 */
export async function resortPhotos(caseId: string, specialty: string, cats: PhotoCategory[]): Promise<{ checked: number; moved: number; settled: number }> {
  const endBusy = beginBusy('photos');
  try {
    const corrections = await loadCorrections();
    const shared = await loadSharedModel();
    const photos = (await db.photos.where('caseId').equals(caseId).toArray()).filter(
      (p) => !p.composite && !KEEP_ON_RESORT.has(p.category) && !!p.autoCategory && (p.category === p.autoCategory || !!p.unsure),
    );
    let moved = 0;
    let settled = 0;
    for (const photo of photos) {
      try {
        const source = new File([photo.blob], photo.name, { type: photo.mime || 'image/jpeg' });
        const p = await processInBackground(source);
        const named = classifyByName(photo.name) !== null;
        const [face, fp, camera] = await Promise.all([named || (p.stats && isGrayscale(p.stats)) ? null : faceCheck().check(p.thumb), photoEmbedder().embed(p.thumb), readExifCamera(photo.blob)]);
        const decision = decide({ name: photo.name, stats: p.stats, face, embed: fp, camera, w: p.w, h: p.h, features: p.features, corrections, shared, specialty, cats });
        const extra = extrasOf({ stats: p.stats, face, w: p.w, h: p.h, camera, gray: !!p.stats && isGrayscale(p.stats) });
        const unsure = !decision.sure;
        if (decision.category === photo.category && unsure === !!photo.unsure) {
          // nothing moves; a photo from before keeps its numbers for the shared brain from now on (no new stamp: the case did not change)
          if (extra && !photo.extra) await db.photos.update(photo.id, { extra }).catch(() => undefined);
          continue;
        }
        const now = Date.now();
        await db.transaction('rw', db.photos, db.cases, async () => {
          await db.photos.update(photo.id, {
            category: decision.category,
            autoCategory: decision.category,
            unsure: unsure ? true : undefined,
            updatedAt: now,
            ...(fp && !photo.embed ? { embed: toB64(fp) } : {}),
            ...(extra ? { extra } : {}),
            // placed again by the sorter: a later export may confirm it again (not when the brain itself placed it)
            taught: undefined,
            autoByBrain: decision.source === 'brain' ? true : undefined,
          });
          await touchCase(caseId, now);
        });
        if (decision.category !== photo.category) moved++;
        else if (photo.unsure && !unsure) settled++;
      } catch (e) {
        console.error('Could not sort a photo again', e);
      }
    }
    return { checked: photos.length, moved, settled };
  } finally {
    endBusy();
  }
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
