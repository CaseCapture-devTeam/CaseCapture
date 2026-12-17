import { analyzePixels, statsToFeatures, type ImageStats } from '../classifier';

/** The colour readings of a stored photo, worked out again on this device from its thumbnail (the same 60 x 60 look as when it was added). Null where the browser cannot decode or read it. */
export async function statsOfThumb(thumb: Blob, w: number, h: number): Promise<{ stats: ImageStats; features: number[] } | null> {
  try {
    if (typeof createImageBitmap === 'undefined' || typeof document === 'undefined') return null;
    const bmp = await createImageBitmap(thumb);
    try {
      const S = 60;
      const c = document.createElement('canvas');
      c.width = S;
      c.height = S;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(bmp, 0, 0, S, S);
      const stats = analyzePixels(ctx.getImageData(0, 0, S, S).data, S, w, h);
      return { stats, features: statsToFeatures(stats) };
    } finally {
      bmp.close();
    }
  } catch {
    return null;
  }
}
