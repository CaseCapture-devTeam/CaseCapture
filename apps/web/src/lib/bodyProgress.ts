/**
 * Reads the body of a response and reports how much of it has arrived. `onProgress` gets a fraction (0 to 1) when the server says how big the file is
 * (a `Content-Length` that means the same bytes we count: a compressed answer reports the compressed size, so then the size is treated as unknown and
 * the fraction is null). Without `onProgress`, or in a browser that cannot read the body piece by piece, it simply reads it whole.
 */
export async function readBodyBytes(res: Response, onProgress?: (fraction: number | null) => void): Promise<Uint8Array> {
  const reader = onProgress ? res.body?.getReader?.() : undefined;
  if (!reader) return new Uint8Array(await res.arrayBuffer());
  const total = declaredLength(res);
  const parts: Uint8Array[] = [];
  let got = 0;
  onProgress?.(total ? 0 : null);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      parts.push(value);
      got += value.length;
      onProgress?.(total ? Math.min(1, got / total) : null);
    }
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The size the server announced, or 0 when it did not (or when the answer is compressed, so the number would not match the bytes we count). */
function declaredLength(res: Response): number {
  const encoding = res.headers?.get?.('content-encoding');
  if (encoding && encoding.toLowerCase() !== 'identity') return 0;
  const n = Number(res.headers?.get?.('content-length'));
  return Number.isFinite(n) && n > 0 ? n : 0;
}
