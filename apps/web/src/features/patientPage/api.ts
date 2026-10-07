import { PATIENT_PAGE_CHARGE_HEADER, PATIENT_PAGE_ID_RE, type CreatePatientPageResponse, type ListPatientPagesResponse, type PatientPageDto, type UpdatePatientPageResponse } from '@casecapture/shared';
import { authedCall, authedFile, isApiError, toApiError } from '@/features/auth/api';

/**
 * The patient-page calls of the server (`/v1/patient-pages`, `/v1/public/patient-page/:id`). Only the ENCRYPTED page goes up: nothing here carries a
 * case id, a name, a language or a specialty. The key stays in the link's `#fragment`, which no request ever contains.
 */

export type PatientPageFailure = 'limit' | 'too_large' | 'gone' | 'unpaid';

/** The server refused for a reason the dentist can act on. Any other failure is the usual `ApiError` (or an offline error). */
export class PatientPageError extends Error {
  readonly reason: PatientPageFailure;
  constructor(reason: PatientPageFailure) {
    super(`patient_page_${reason}`);
    this.name = 'PatientPageError';
    this.reason = reason;
  }
}

const CODES: Record<string, PatientPageFailure> = { patient_page_limit: 'limit', page_too_large: 'too_large', page_gone: 'gone', patient_page_unpaid: 'unpaid' };

const asBlob = (bytes: Uint8Array): Blob => new Blob([bytes as BlobPart], { type: 'application/octet-stream' });

function refuse(e: unknown): never {
  const reason = isApiError(e) ? CODES[e.code] : undefined;
  if (reason) throw new PatientPageError(reason);
  throw e;
}

/**
 * Upload the encrypted page as a NEW page. `chargeFor` is the case's anonymous sync id: the proof that the page was paid for (see `ensurePageCharged`); the server
 * refuses a page without it (`PatientPageError` 'unpaid') and never stores it with the page.
 */
export async function createPatientPage(bytes: Uint8Array, chargeFor: string): Promise<PatientPageDto> {
  try {
    return (await authedFile<CreatePatientPageResponse>('POST', '/patient-pages', asBlob(bytes), 'application/octet-stream', { [PATIENT_PAGE_CHARGE_HEADER]: chargeFor })).page;
  } catch (e) {
    return refuse(e);
  }
}

/** Replace the page behind an id with a fresh encrypted copy (this starts its 90 days again). `reason: 'gone'` = it was stopped or expired: make a new one. */
export async function updatePatientPage(id: string, bytes: Uint8Array): Promise<PatientPageDto> {
  if (!PATIENT_PAGE_ID_RE.test(id)) throw new PatientPageError('gone');
  try {
    return (await authedFile<UpdatePatientPageResponse>('PUT', `/patient-pages/${id}`, asBlob(bytes), 'application/octet-stream')).page;
  } catch (e) {
    return refuse(e);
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
export async function fetchPublicPatientPage(id: string): Promise<Uint8Array | 'gone'> {
  if (!PATIENT_PAGE_ID_RE.test(id)) return 'gone';
  const res = await fetch(`/v1/public/patient-page/${id}`, { method: 'GET', cache: 'no-store', credentials: 'omit', headers: { Accept: 'application/octet-stream' } });
  if (res.status === 404) return 'gone';
  if (!res.ok) throw await toApiError(res);
  return new Uint8Array(await res.arrayBuffer());
}
