import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { LibraryData } from '@/storage/backup';

/**
 * What is written to the backup, as plain JSON. The case file holds the whole case AND the details (never the pictures) of its
 * photos, so a new device can rebuild a case from this one file without listing every picture first.
 * Device-only bookkeeping (which Drive folder or file something lives in, when it was copied) is left out: it is only true for
 * the device and the Drive account it was made on.
 */

export const FORMAT_VERSION = 1;

export type BackupPhotoMeta = Omit<PhotoRecord, 'blob' | 'thumb' | 'driveFileId' | 'driveSyncedAt' | 'driveSig'>;

export interface CaseBackupFile {
  formatVersion: typeof FORMAT_VERSION;
  kind: 'case';
  /** When this copy was written. */
  savedAt: number;
  case: Omit<CaseRecord, 'driveFolderId' | 'driveSyncedAt'>;
  photos: BackupPhotoMeta[];
}

export function caseBackupFile(c: CaseRecord, photos: readonly PhotoRecord[], savedAt: number): CaseBackupFile {
  const { driveFolderId: _folder, driveSyncedAt: _synced, ...caseFields } = c;
  return {
    formatVersion: FORMAT_VERSION,
    kind: 'case',
    savedAt,
    case: caseFields,
    photos: [...photos]
      .sort((a, b) => a.order - b.order)
      .map(({ blob: _blob, thumb: _thumb, driveFileId: _file, driveSyncedAt: _ps, driveSig: _sig, ...meta }) => meta),
  };
}

/** What was uploaded for a photo's pictures: if it is unchanged, the pictures need not be uploaded again. */
export const photoSignature = (p: Pick<PhotoRecord, 'blob' | 'thumb' | 'w' | 'h' | 'mime'>): string => `${p.blob.size}:${p.thumb.size}:${p.w}x${p.h}:${p.mime}`;

export interface LibraryBackupFile extends LibraryData {
  formatVersion: typeof FORMAT_VERSION;
  kind: 'library';
  savedAt: number;
}

export const libraryBackupFile = (data: LibraryData, savedAt: number): LibraryBackupFile => ({ formatVersion: FORMAT_VERSION, kind: 'library', savedAt, ...data });

/** SHA-256 of a text, as lowercase hex (used to tell whether the library changed). */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
