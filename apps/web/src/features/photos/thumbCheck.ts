/**
 * Is a stored or downloaded picture whole? A picture file cut short (a download that stopped, a file Chrome could not finish reading) draws as a white box or a thin strip
 * at the top. Looked at from the file's first and last few bytes only, so it costs next to nothing: a JPEG must start with its start marker and end with its end marker,
 * a PNG must end with its IEND chunk, a WebP must be as long as its header says. A file that is none of these is not judged (it is accepted: only a picture that is KNOWN
 * to be cut short is refused). Never throws.
 */

const read = async (b: Blob): Promise<Uint8Array | null> => {
  try {
    const buf = typeof b.arrayBuffer === 'function' ? await b.arrayBuffer() : await new Response(b).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
};

/** The verdict from the first 16 and the last 16 bytes of a file (and its length). `true` = whole or not judged, `false` = known to be cut short. */
export function bytesLookWhole(head: Uint8Array, tail: Uint8Array, size: number): boolean {
  if (size === 0) return false;
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8) {
    // JPEG: ends with FF D9 (a camera or an encoder may add zero bytes after it)
    let end = tail.length;
    while (end > 0 && tail[end - 1] === 0) end--;
    return end >= 2 && tail[end - 2] === 0xff && tail[end - 1] === 0xd9;
  }
  if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) {
    // PNG: the last 12 bytes are the empty IEND chunk
    const iend = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
    return tail.length >= 8 && iend.every((v, i) => tail[tail.length - 8 + i] === v);
  }
  if (head.length >= 12 && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50) {
    const declared = (head[4]! | (head[5]! << 8) | (head[6]! << 16) | (head[7]! << 24)) >>> 0;
    return declared + 8 <= size;
  }
  return true;
}

/** Does this file look whole? Reads only its first and last bytes. */
export async function blobLooksWhole(b: Blob | null | undefined): Promise<boolean> {
  if (!b || typeof b.size !== 'number') return false;
  if (b.size === 0) return false;
  // (not a real file, so there is nothing to read: not judged)
  if (typeof b.slice !== 'function') return true;
  try {
    const head = await read(b.slice(0, 16));
    const tail = await read(b.slice(Math.max(0, b.size - 16)));
    if (!head || !tail) return false;
    return bytesLookWhole(head, tail, b.size);
  } catch {
    return false;
  }
}

/** A downloaded thumbnail that is whole, else null (the caller treats it as missing and the stand-in picture and the later look for the real one take over). */
export async function wholeOrNull(b: Blob | null | undefined): Promise<Blob | null> {
  return b && (await blobLooksWhole(b)) ? b : null;
}
