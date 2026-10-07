import { decryptBytes, encryptBytes, fromBase64Url, toBase64Url } from '@/features/share/crypto';
import { sha256Hex } from '@/features/patientPage/sha256';

/**
 * Team cases: sealing and opening, on the device. Everything that goes to the server about a case goes through here first: the wire format is the share
 * links' ("CCS1" + iv(12) + AES-GCM ciphertext), one per-case key, a fresh random iv for every seal. Nothing here ever sees the server, and the key is a
 * `CryptoKey` the caller imported (`importKey`): this file never holds the key's text.
 *
 * Values stored in a database ROW (journal entries, the teaser, a member's stage grant) travel as base64url text (the "Text" variants); a case body and a
 * photo travel as raw bytes.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Seal any JSON value. */
export const sealJson = (value: unknown, key: CryptoKey): Promise<Uint8Array> => encryptBytes(enc.encode(JSON.stringify(value)), key);

/** Open a sealed JSON value (bytes, or base64url text). Throws `ShareFormatError` / `ShareDecryptError` for something that is not ours / not for this key, and a `SyntaxError` for a value that is not JSON. */
export async function openJson(sealed: Uint8Array | string, key: CryptoKey): Promise<unknown> {
  const bytes = typeof sealed === 'string' ? fromBase64Url(sealed) : sealed;
  return JSON.parse(dec.decode(await decryptBytes(bytes, key)));
}

export const sealBytes = (bytes: Uint8Array, key: CryptoKey): Promise<Uint8Array> => encryptBytes(bytes, key);
export const openBytes = (sealed: Uint8Array, key: CryptoKey): Promise<Uint8Array> => decryptBytes(sealed, key);

/** `sealJson`, written as the base64url text a database row holds (an entry's `data`, the teaser, a stage grant). */
export async function sealJsonText(value: unknown, key: CryptoKey): Promise<string> {
  return toBase64Url(await sealJson(value, key));
}

/** The bytes of a Blob (jsdom and old browsers differ in what `arrayBuffer()` offers). */
export function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer().then((b) => new Uint8Array(b));
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(blob);
  });
}

export { toBase64Url, fromBase64Url };

/**
 * The anonymous reference a member's paid EXPORT of a shared case is charged under (`caseRef` of the normal export charge): a stable, valid UUID made from
 * the team case id alone. It names no local case (a member has none), and every device of the member makes the same one, so "I already paid for this
 * shared case's export" is the same fact everywhere. SHA-256 of the id, shaped as a version-8 UUID (version nibble 8, variant 10xx).
 */
export function exportRefFor(teamCaseId: string): string {
  const h = sha256Hex(teamCaseId).slice(0, 32).split('');
  h[12] = '8';
  h[16] = ['8', '9', 'a', 'b'][parseInt(h[16]!, 16) & 3]!;
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}
