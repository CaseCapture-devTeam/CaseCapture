import { PATIENT_PAGE_KEY_BOX_RE } from '@casecapture/shared';

/** The shape of a case reference: the case's anonymous sync id, a random UUID. */
const CASE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A case reference as stored: a UUID, lower-cased; null when it is not one. Used by patient pages and share links. */
export function normalCaseRef(raw: string | null | undefined): string | null {
  return raw && CASE_UUID_RE.test(raw) ? raw.toLowerCase() : null;
}

/** A locked key as stored: only the shape is checked (the server cannot open it); null when it does not look like a box. */
export function normalKeyBox(raw: string | null | undefined): string | null {
  return raw && PATIENT_PAGE_KEY_BOX_RE.test(raw) ? raw : null;
}
