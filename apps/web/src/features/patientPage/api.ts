import {
  PATIENT_PAGE_ADOPT_HEADER,
  PATIENT_PAGE_CASE_HEADER,
  PATIENT_PAGE_CHARGE_HEADER,
  PATIENT_PAGE_EXISTS_CODE,
  PATIENT_PAGE_ID_RE,
  PATIENT_PAGE_KEY_BOX_HEADER,
  PATIENT_PAGE_KEY_BOX_RE,
  PATIENT_PAGE_REPLACE_HEADER,
  type CreatePatientPageResponse,
  type ListPatientPagesResponse,
  type PatientPageDto,
  type PatientPageForCaseResponse,
  type UpdatePatientPageResponse,
} from '@casecapture/shared';
import { authedCall, authedFile, authedResponse, isApiError, toApiError } from '@/features/auth/api';
import { readBodyBytes } from '@/lib/bodyProgress';
import { revFromHeaders } from '@/features/share/liveMeta';

/**
 * The patient-page calls of the server (`/v1/patient-pages`, `/v1/public/patient-page/:id`). Only the ENCRYPTED page goes up: nothing here carries a
 * case id, a name, a language or a specialty. The key stays in the link's `#fragment`, which no request ever contains.
 */

export type PatientPageFailure = 'limit' | 'too_large' | 'gone' | 'unpaid' | 'exists' | 'elsewhere';

/**
 * The server refused for a reason the dentist can act on. Any other failure is the usual `ApiError` (or an offline error).
 * - 'exists' (a create): this case already has a page - `id` is its id and `keyBox` its locked key (null when none was stored).
 * - 'elsewhere' (made on this device, never sent): the case's page was made on another device and its key cannot be opened here.
 */
export class PatientPageError extends Error {
  readonly reason: PatientPageFailure;
  /** With 'exists': the id of the page the case already has. */
  readonly id?: string;
  /** With 'exists': the page key locked for the account (null = none stored). */
  readonly keyBox?: string | null;
  constructor(reason: PatientPageFailure, found?: { id: string; keyBox: string | null }) {
    super(`patient_page_${reason}`);
    this.name = 'PatientPageError';
    this.reason = reason;
    if (found) {
      this.id = found.id;
      this.keyBox = found.keyBox;
    }
  }
}

const CODES: Record<string, PatientPageFailure> = { patient_page_limit: 'limit', page_too_large: 'too_large', page_gone: 'gone', patient_page_unpaid: 'unpaid' };

const asBlob = (bytes: Uint8Array): Blob => new Blob([bytes as BlobPart], { type: 'application/octet-stream' });

function refuse(e: unknown): never {
  const reason = isApiError(e) ? CODES[e.code] : undefined;
  if (reason) throw new PatientPageError(reason);
  throw e;
}

/** The locked key as a header: only a well-formed box is sent (the server cannot open it). Never the key itself. */
const boxHeader = (keyBox: string | null | undefined): Record<string, string> => (keyBox && PATIENT_PAGE_KEY_BOX_RE.test(keyBox) ? { [PATIENT_PAGE_KEY_BOX_HEADER]: keyBox } : {});

/**
 * Upload the encrypted page as a NEW page. `chargeFor` is the case's anonymous sync id: the proof that the page was paid for (see `ensurePageCharged`) and the case the
 * page belongs to; the server refuses a page without it (`PatientPageError` 'unpaid'). `keyBox` is the page key locked for the account (the server stores it and cannot open it).
 * A case has ONE page: when it already has one the answer is `PatientPageError` 'exists' (with the page's `id` and `keyBox`) and nothing was stored. With `replace` the case's old page is stopped
 * and this one takes its place (a deliberate "make a new link").
 */
export async function createPatientPage(bytes: Uint8Array, chargeFor: string, opts: { keyBox?: string | null; replace?: boolean } = {}): Promise<PatientPageDto> {
  const res = await authedResponse('POST', '/patient-pages', {
    raw: { body: asBlob(bytes), type: 'application/octet-stream' },
    headers: { [PATIENT_PAGE_CHARGE_HEADER]: chargeFor, ...boxHeader(opts.keyBox), ...(opts.replace ? { [PATIENT_PAGE_REPLACE_HEADER]: '1' } : {}) },
  });
  if (res.ok) return ((await res.json()) as CreatePatientPageResponse).page;
  if (res.status === 409) {
    const found = await existsBody(res.clone());
    if (found) throw new PatientPageError('exists', found);
  }
  return refuse(await toApiError(res));
}

/** The id and locked key a 409 `page_exists` names, or null when the answer is some other 409. */
async function existsBody(res: Response): Promise<{ id: string; keyBox: string | null } | null> {
  try {
    const body = (await res.json()) as { error?: { code?: unknown }; id?: unknown; keyBox?: unknown };
    if (body.error?.code !== PATIENT_PAGE_EXISTS_CODE || typeof body.id !== 'string' || !PATIENT_PAGE_ID_RE.test(body.id)) return null;
    return { id: body.id, keyBox: typeof body.keyBox === 'string' && PATIENT_PAGE_KEY_BOX_RE.test(body.keyBox) ? body.keyBox : null };
  } catch {
    return null;
  }
}

/**
 * Replace the page behind an id with a fresh encrypted copy (this starts its 90 days again). A page that was switched off, or went past its 90 days, comes back under the SAME id.
 * `caseRef` tells the server which case the page belongs to (set once); `adopt` says "this is the link my patient has" (every other page of the case is stopped). `keyBox` replaces the
 * stored locked key. `reason: 'gone'` = the id is not this dentist's page at all.
 */
export async function updatePatientPage(id: string, bytes: Uint8Array, opts: { caseRef?: string; keyBox?: string | null; adopt?: boolean } = {}): Promise<PatientPageDto> {
  if (!PATIENT_PAGE_ID_RE.test(id)) throw new PatientPageError('gone');
  try {
    const headers = { ...(opts.caseRef ? { [PATIENT_PAGE_CASE_HEADER]: opts.caseRef } : {}), ...(opts.caseRef && opts.adopt ? { [PATIENT_PAGE_ADOPT_HEADER]: '1' } : {}), ...boxHeader(opts.keyBox) };
    return (await authedFile<UpdatePatientPageResponse>('PUT', `/patient-pages/${id}`, asBlob(bytes), 'application/octet-stream', headers)).page;
  } catch (e) {
    return refuse(e);
  }
}

/**
 * The page this case has on the server (alive or switched off) and its locked key, or null when it has none. Other failures (offline...) throw.
 * An answer that does not look like a page counts as "none" (an older server).
 */
export async function pageForCase(ref: string): Promise<PatientPageForCaseResponse | null> {
  try {
    const found = await authedCall<PatientPageForCaseResponse | undefined>('GET', `/patient-pages/case/${ref}`);
    const page = found?.page;
    if (!page || typeof page.id !== 'string' || !PATIENT_PAGE_ID_RE.test(page.id)) return null;
    return { page: { ...page, alive: page.alive !== false }, keyBox: typeof found.keyBox === 'string' && PATIENT_PAGE_KEY_BOX_RE.test(found.keyBox) ? found.keyBox : null };
  } catch (e) {
    if (isApiError(e) && e.status === 404) return null;
    throw e;
  }
}

/** The dentist's live pages and the most they may have at once. */
export const listPatientPages = (): Promise<ListPatientPagesResponse> => authedCall<ListPatientPagesResponse>('GET', '/patient-pages');

/** Stop a page for good. True when the server answered; a page that was already gone counts too. Other failures (offline...) throw. */
export async function stopPatientPage(id: string): Promise<boolean> {
  if (!PATIENT_PAGE_ID_RE.test(id)) return false;
  try {
    await authedCall<unknown>('DELETE', `/patient-pages/${id}`);
    return true;
  } catch (e) {
    if (isApiError(e) && e.status === 404) return true;
    throw e;
  }
}

/**
 * What anyone with the link downloads: the encrypted bytes, or `'gone'` when the page is dead (stopped, expired, never existed or not a page id).
 * No sign-in, no cookies, and NOTHING is cached: the patient must always see the latest update. A network failure throws (the viewer offers "try again").
 */
export async function fetchPublicPatientPage(id: string, onProgress?: (fraction: number | null) => void, onInfo?: (info: { rev: number | null }) => void): Promise<Uint8Array | 'gone'> {
  if (!PATIENT_PAGE_ID_RE.test(id)) return 'gone';
  const res = await fetch(`/v1/public/patient-page/${id}`, { method: 'GET', cache: 'no-store', credentials: 'omit', headers: { Accept: 'application/octet-stream' } });
  if (res.status === 404) return 'gone';
  if (!res.ok) throw await toApiError(res);
  onInfo?.({ rev: revFromHeaders(res.headers) });
  return readBodyBytes(res, onProgress);
}
