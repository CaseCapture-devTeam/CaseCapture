import { billingApi } from './api';

/**
 * Receipt files live behind the access pass (an <img src> cannot send it), so they are downloaded as a Blob and shown
 * through an object URL. One download per receipt; the copies are dropped when the dentist signs out.
 */
export interface LoadedReceipt {
  blob: Blob;
  url: string;
}

const cache = new Map<string, Promise<LoadedReceipt>>();

export function getReceipt(receiptUrl: string, fetcher: (u: string) => Promise<Blob> = billingApi.receipt): Promise<LoadedReceipt> {
  let hit = cache.get(receiptUrl);
  if (!hit) {
    hit = fetcher(receiptUrl).then((blob) => ({ blob, url: URL.createObjectURL(blob) }));
    // A failed download must not stay cached, or "Try again" would never try.
    hit.catch(() => cache.delete(receiptUrl));
    cache.set(receiptUrl, hit);
  }
  return hit;
}

export function clearReceipts(): void {
  for (const p of cache.values()) void p.then((r) => URL.revokeObjectURL(r.url), () => undefined);
  cache.clear();
}
