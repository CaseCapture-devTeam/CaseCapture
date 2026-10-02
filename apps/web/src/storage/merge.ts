import type { CustomTemplate, KV, LearnedItem, PairItem, PhotoCorrection } from './db';
import type { CaseRecord, PhotoRecord, Snapshot, Tombstone } from '@/domain/types';
import { newerCharge } from '@/domain/charge';

/**
 * The rules for combining a copy of the data that came from somewhere else (a `.ccbackup` file today, Google Drive later)
 * with what is on this device. Pure functions: no database, no clock, no random numbers of their own, so every rule can be
 * tested on its own. Every `merge*` function answers with the record to write, or `null` when what is on the device stays.
 */

/** Time a photo last changed; photos from before the v5 upgrade only know when they were added. */
export const photoStamp = (p: Pick<PhotoRecord, 'updatedAt' | 'createdAt'>): number => p.updatedAt ?? p.createdAt;

/**
 * A case. The copy with the newer `updatedAt` wins; on a tie the one on the device stays. Whichever copy wins, the anonymous
 * sync id and the "already counted" stamp are never lost (an old backup has none: keep the device's, else create one with
 * `newId`), and the newest paid-export memory (`charge`) is kept.
 */
export function mergeCase(existing: CaseRecord | undefined, incoming: CaseRecord, newId: () => string = () => crypto.randomUUID()): CaseRecord | null {
  const merged: CaseRecord = {
    ...incoming,
    syncId: incoming.syncId ?? existing?.syncId ?? newId(),
    countedAt: incoming.countedAt ?? existing?.countedAt ?? null,
    charge: newerCharge(existing?.charge, incoming.charge),
  };
  if (!existing) return merged;
  return incoming.updatedAt > existing.updatedAt ? merged : null;
}

/**
 * A photo. A photo that is not on the device yet is added. For one that is: a copy with a newer `updatedAt` replaces its details
 * (name, category, order, cover), and a missing fingerprint is filled in; the full image on the device is never replaced by a
 * `pending` copy (one whose full image has not been downloaded), while a full image does replace a `pending` one.
 */
export function mergePhoto(existing: PhotoRecord | undefined, incoming: PhotoRecord): PhotoRecord | null {
  if (!existing) return incoming;
  const next: PhotoRecord = { ...existing };
  let changed = false;

  if (photoStamp(incoming) > photoStamp(existing)) {
    next.name = incoming.name;
    next.category = incoming.category;
    next.order = incoming.order;
    next.cover = incoming.cover;
    next.updatedAt = photoStamp(incoming);
    changed = true;
  }
  if (existing.pending && !incoming.pending) {
    next.blob = incoming.blob;
    next.thumb = incoming.thumb;
    next.w = incoming.w;
    next.h = incoming.h;
    next.mime = incoming.mime;
    next.pending = false;
    changed = true;
  }
  if (!existing.hash && incoming.hash) {
    next.hash = incoming.hash;
    changed = true;
  }
  return changed ? next : null;
}

/** A saved version of a case: add-if-missing (a version never changes once saved). */
export const mergeSnapshot = (existing: Snapshot | undefined, incoming: Snapshot): Snapshot | null => (existing ? null : incoming);

/** The dentist's own specialty template: the newer `updatedAt` wins; on a tie the one on the device stays. */
export const mergeTemplate = (existing: CustomTemplate | undefined, incoming: CustomTemplate): CustomTemplate | null =>
  !existing || incoming.updatedAt > existing.updatedAt ? incoming : null;

/** Learned values are add-if-missing: never overwrite what the dentist built up on this device. */
export const mergeLearned = (existing: LearnedItem | undefined, incoming: LearnedItem): LearnedItem | null => (existing ? null : incoming);

/** App settings (key/value) are add-if-missing too. */
export const mergeKv = (existing: KV | undefined, incoming: KV): KV | null => (existing ? null : incoming);

/** How often two values were used together: the higher count wins. */
export function mergePair(existing: PairItem | undefined, incoming: PairItem): PairItem | null {
  if (!existing) return incoming;
  return incoming.count > existing.count ? incoming : null;
}

/** What makes two photo corrections "the same one": restoring the same file twice must not add them twice. */
export const correctionKey = (c: Pick<PhotoCorrection, 'specialty' | 'features' | 'from' | 'to' | 'at'>): string =>
  JSON.stringify([c.specialty, c.features ?? [], c.from, c.to, c.at]);

/** The incoming corrections that are not on the device yet (and not repeated inside the file itself), without their old row numbers. */
export function newCorrections(existing: readonly PhotoCorrection[], incoming: readonly PhotoCorrection[]): Omit<PhotoCorrection, 'id'>[] {
  const seen = new Set(existing.map(correctionKey));
  const out: Omit<PhotoCorrection, 'id'>[] = [];
  for (const { id: _id, ...rest } of incoming) {
    const key = correctionKey(rest);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(rest);
  }
  return out;
}

/* ------------------------------ deletions ------------------------------ */

/**
 * A case against a note that it was deleted for good. A tombstone strictly newer than the case's last change wins (the case
 * stays deleted); a case edited or restored after the tombstone wins (and so does a tie: when in doubt keep the patient's data).
 */
export function caseVsTombstone(caseRec: Pick<CaseRecord, 'updatedAt'>, tombstone: Pick<Tombstone, 'at'> | undefined): 'case' | 'tombstone' {
  return tombstone && tombstone.at > caseRec.updatedAt ? 'tombstone' : 'case';
}

/** The same for a photo (its last change is `updatedAt`, or `createdAt` for a photo from before v5). */
export function photoVsTombstone(photo: Pick<PhotoRecord, 'updatedAt' | 'createdAt'>, tombstone: Pick<Tombstone, 'at'> | undefined): 'photo' | 'tombstone' {
  return tombstone && tombstone.at > photoStamp(photo) ? 'tombstone' : 'photo';
}

/** Two notes about the same deletion: the later one is kept; on a tie the one on the device stays. */
export const mergeTombstone = (existing: Tombstone | undefined, incoming: Tombstone): Tombstone | null => (!existing || incoming.at > existing.at ? incoming : null);
