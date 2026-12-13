import { librarySchema, type Library, type LibraryFingerprint } from '@casecapture/shared';
import { ApiError, authedResponse, toApiError } from '@/features/auth/api';

/** The library calls of the server (`/v1/me/library`). What may be in the file is decided in `payload.ts`; the server refuses the rest. */

export type LibraryRead =
  /** The device already holds exactly this file (HTTP 304). */
  | { kind: 'unchanged' }
  /** The account has no library file yet (HTTP 404). */
  | { kind: 'none' }
  | { kind: 'file'; library: Library; sha256: string };

/** `"abc..."` (also the weak form) → the 64-character fingerprint. */
const shaOfEtag = (etag: string | null): string | null => {
  const m = /^(?:W\/)?"([0-9a-f]{64})"$/.exec((etag ?? '').trim());
  return m ? m[1]! : null;
};

export const libraryApi = {
  /** Read the file; with the fingerprint this device last merged, the server answers 304 when nothing changed. A file that does not look right is refused (the device keeps what it has). */
  async get(knownSha: string | null): Promise<LibraryRead> {
    const res = await authedResponse('GET', '/me/library', { accept: 'application/json', headers: knownSha ? { 'If-None-Match': `"${knownSha}"` } : undefined });
    if (res.status === 304) return { kind: 'unchanged' };
    if (res.status === 404) return { kind: 'none' };
    if (!res.ok) throw await toApiError(res);
    const sha256 = shaOfEtag(res.headers.get('ETag'));
    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      throw new ApiError(res.status, 'library_answer_invalid');
    }
    const parsed = librarySchema.safeParse(raw);
    if (!parsed.success || !sha256) throw new ApiError(res.status, 'library_answer_invalid');
    return { kind: 'file', library: parsed.data, sha256 };
  },

  /** Save the file. With `ifMatch` (the fingerprint this device merged into) the server refuses with 412 `library_changed` when another device saved in between. */
  async put(library: Library, ifMatch: string | null): Promise<LibraryFingerprint> {
    const res = await authedResponse('PUT', '/me/library', { body: library, headers: ifMatch ? { 'If-Match': `"${ifMatch}"` } : undefined });
    if (!res.ok) throw await toApiError(res);
    const body = (await res.json().catch(() => null)) as { library?: Partial<LibraryFingerprint> } | null;
    const fp = body?.library;
    if (!fp || typeof fp.sha256 !== 'string' || typeof fp.size !== 'number' || typeof fp.at !== 'number') throw new ApiError(res.status, 'library_answer_invalid');
    return { sha256: fp.sha256, size: fp.size, at: fp.at };
  },
};
