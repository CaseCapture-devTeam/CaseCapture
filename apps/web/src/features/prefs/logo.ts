/** The clinic logo as the server wants it: a PNG, at most 256 KB and 512 px on a side. */

export const LOGO_MAX_BYTES = 256 * 1024;
/** Sizes tried, in order, when the picture is too big for the server. */
export const LOGO_SIDES = [384, 256] as const;

/** The browser pieces this needs, in a small box so a test can stand in for them. */
export interface LogoCodec {
  /** Draw the picture at most `side` px on its longest side (or as it is when `side` is null) and encode it as PNG. */
  render(source: Blob, side: number | null): Promise<Blob>;
}

export function dataUrlToBlob(dataUrl: string): Blob | null {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) return null;
  try {
    const mime = m[1] ?? 'application/octet-stream';
    if (!m[2]) return new Blob([decodeURIComponent(m[3]!)], { type: mime });
    const bin = atob(m[3]!);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}

/** The real browser codec (a canvas). */
export const canvasCodec: LogoCodec = {
  async render(source, side) {
    const bitmap = await createImageBitmap(source);
    try {
      const scale = side === null ? 1 : Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas unsupported');
      ctx.drawImage(bitmap, 0, 0, w, h);
      return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/png'));
    } finally {
      bitmap.close?.();
    }
  },
};

/**
 * The PNG to upload for a stored logo. A logo that already is a PNG within the size limit goes up as it is; otherwise it is drawn again at 384 px,
 * then at 256 px (`redraw` skips the "as it is" shortcut, for a picture the server refused). Returns null when the picture cannot be read or cannot be made small enough.
 */
export async function logoForUpload(dataUrl: string, codec: LogoCodec = canvasCodec, redraw = false): Promise<Blob | null> {
  const source = dataUrlToBlob(dataUrl);
  if (!source) return null;
  try {
    // The server also refuses more than 512 px; stored logos were made at 512 px at most, so an existing small PNG is fine as it is.
    if (!redraw && source.type === 'image/png' && source.size <= LOGO_MAX_BYTES) return source;
    for (const side of LOGO_SIDES) {
      const blob = await codec.render(source, side);
      if (blob.size <= LOGO_MAX_BYTES) return blob;
    }
  } catch {
    return null;
  }
  return null;
}

/** The bytes of a blob (FileReader works in every browser we support, `blob.arrayBuffer()` is newer). */
export function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsArrayBuffer(blob);
  });
}

/** The sha-256 of a blob as 64 lower-case hex characters (the same fingerprint the server keeps), or null when this browser cannot compute it. */
export async function blobSha256(blob: Blob): Promise<string | null> {
  try {
    const bytes = await blobBytes(blob);
    const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer as ArrayBuffer);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}
