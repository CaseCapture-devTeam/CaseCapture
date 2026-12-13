import { db, type VideoHelloRow } from '@/storage/db';
import type { HelloClip } from '@/features/export/video/hello';

/**
 * Where a case's hello is kept: a table of this device's own database, apart from the case (see `VideoHelloRow`). It is never backed up, never synced, never in an export
 * and never uploaded; another device of the dentist has its own, or none. Reads and writes never throw: a storage that does not answer is "no hello".
 */

export async function loadHello(caseId: string): Promise<VideoHelloRow | null> {
  try {
    return (await db.videoHello.get(caseId)) ?? null;
  } catch {
    return null;
  }
}

export async function keepHello(row: VideoHelloRow): Promise<boolean> {
  try {
    await db.videoHello.put(row);
    return true;
  } catch {
    return false;
  }
}

export async function dropHello(caseId: string): Promise<void> {
  try {
    await db.videoHello.delete(caseId);
  } catch {
    /* nothing to remove */
  }
}

/** The clip as the engine takes it. */
export const clipOfRow = (r: Pick<VideoHelloRow, 'blob' | 'start' | 'end' | 'hasAudio' | 'w' | 'h'>): HelloClip => ({ blob: r.blob, start: r.start, end: r.end, hasAudio: r.hasAudio, w: r.w, h: r.h });
