import type { PhotoRecord } from '@/domain/types';
import { canRead, unreadableOf, type PhotoPart } from './probe';
import { deviceKnownStuck, requestHealthCheck } from './signal';

/** Thrown when something that needs a picture's bytes (delete, undo, export) meets one this device cannot read right now. */
export class PicturesUnreadableError extends Error {
  constructor(readonly ids: string[] = []) {
    super('Pictures cannot be opened on this device right now.');
    this.name = 'PicturesUnreadableError';
  }
}

type Parts = Partial<Pick<PhotoRecord, PhotoPart>> & Pick<PhotoRecord, 'id'>;

/**
 * Before something is done that cannot be fully undone: every picture of this photo (thumbnail, full picture and the untouched
 * original when there is one) must be readable. Throws `PicturesUnreadableError` (and asks for a health check) when one is not.
 * `alsoWhenStuck`: refuse as well whenever the last device check says the reader is stuck, even if this photo happens to answer.
 */
export async function assertReadable(p: Parts, opts: { alsoWhenStuck?: boolean } = {}): Promise<void> {
  if (opts.alsoWhenStuck && deviceKnownStuck()) {
    requestHealthCheck('guard');
    throw new PicturesUnreadableError([p.id]);
  }
  const blobs = (['thumb', 'blob', 'orig'] as const).map((k) => p[k]).filter((b): b is Blob => !!b);
  const ok = await Promise.all(blobs.map((b) => canRead(b)));
  if (ok.some((r) => !r)) {
    requestHealthCheck('guard');
    throw new PicturesUnreadableError([p.id]);
  }
}

/**
 * Before a page or a link is built from these photos: every one must be readable now (a stuck reader makes the build hang or fail with a raw error).
 * Throws `PicturesUnreadableError` and asks for a health check otherwise, before anything is charged or uploaded.
 */
export async function assertAllReadable(photos: readonly Parts[], opts: { parts?: readonly PhotoPart[] } = {}): Promise<void> {
  if (!photos.length) return;
  if (deviceKnownStuck()) {
    requestHealthCheck('guard');
    throw new PicturesUnreadableError();
  }
  const bad = await unreadableOf(photos as never, { parts: opts.parts ?? ['blob'] });
  if (bad.length) {
    requestHealthCheck('guard');
    throw new PicturesUnreadableError(bad);
  }
}
