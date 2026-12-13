import { decode, dims, drawResized } from './process';
import { blobToDataUrl } from './service';

/**
 * Make a picture smaller for a place that must stay light (the shared web page). Never throws: where the picture cannot be decoded
 * (an odd format, no canvas) the original comes back untouched, so a build never fails because of one picture.
 * A JPEG that is already within `max` pixels is kept as it is (re-compressing it would only make it worse and not smaller).
 */
export async function shrinkImage(blob: Blob, max: number, quality: number, type: 'image/jpeg' | 'image/png' = 'image/jpeg'): Promise<{ blob: Blob; w: number; h: number } | null> {
  try {
    const src = await decode(blob);
    try {
      const { w, h } = dims(src);
      if (Math.max(w, h) <= max && blob.type === type) return { blob, w, h };
      return await drawResized(src, max, type, quality);
    } finally {
      if ('close' in src) src.close();
    }
  } catch {
    return null;
  }
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) return null;
  try {
    const bin = m[2] ? atob(m[3]!) : decodeURIComponent(m[3]!);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: m[1] || 'application/octet-stream' });
  } catch {
    return null;
  }
}

/** A logo (data URL) with its longest side at most `max` pixels, as PNG (logos often have see-through corners). The original when it is already small or cannot be shrunk. */
export async function shrinkDataUrl(dataUrl: string, max: number): Promise<string> {
  if (!dataUrl) return dataUrl;
  const blob = dataUrlToBlob(dataUrl);
  if (!blob) return dataUrl;
  const small = await shrinkImage(blob, max, 0.9, 'image/png');
  if (!small || small.blob === blob) return dataUrl;
  const out = await blobToDataUrl(small.blob);
  return out.length < dataUrl.length ? out : dataUrl;
}
