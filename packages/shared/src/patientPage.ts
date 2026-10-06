/**
 * Patient pages: a LIVING, encrypted page for one patient. Like a share link, the dentist's DEVICE builds the page and encrypts it (AES-GCM;
 * the key lives only in the link's `#fragment`, which browsers never send to a server) and uploads only the ciphertext. Unlike a share link, it
 * keeps the SAME address and key: after each visit the device uploads a fresh encrypted copy over the old one. The server therefore knows
 * nothing about the patient or the case: no case id, no name, no language, no text; only an owner, a random id, a size, times and an open count.
 *
 * Lifetime: valid 90 days from the LAST UPDATE (an update starts the 90 days again), or until the dentist stops it. Opening the page never
 * starts or restarts any clock. Constants and the lifetime rule live here so server and web agree.
 */

/** A patient page id: 16 URL-safe characters (12 random bytes, base64url), the same shape as a share id. */
export const PATIENT_PAGE_ID_RE = /^[A-Za-z0-9_-]{16}$/;
/** The largest encrypted page the server accepts. */
export const PATIENT_PAGE_MAX_BYTES = 2 * 1024 * 1024;
/** A page stays open this many days after its last update. */
export const PATIENT_PAGE_DAYS = 90;
/** The file store forgets the bytes by itself after this long (a backstop: one day more than the 90-day life, since every update writes fresh bytes). */
export const PATIENT_PAGE_TTL_SECONDS = 91 * 86400;
/** How many live patient pages one dentist may have at once, unless the owner changes it in the console (rules.patientPagesMax). */
export const PATIENT_PAGES_MAX_DEFAULT = 50;
export const PATIENT_PAGES_MAX_MIN = 1;
export const PATIENT_PAGES_MAX_MAX = 500;

const DAY_MS = 86_400_000;

/** When a page stops working (ms epoch) if the dentist does not update it before: 90 days after its last update. (Stopping it is earlier and stored separately.) */
export function patientPageEndsAt(updatedAt: number): number {
  return updatedAt + PATIENT_PAGE_DAYS * DAY_MS;
}

/** What the owner sees of one page. Nothing here describes the patient or the case. */
export interface PatientPageDto {
  id: string;
  createdAt: number;
  updatedAt: number;
  endsAt: number;
  size: number;
  openCount: number;
  lastOpenedAt: number | null;
}

/** Answer of `POST /v1/patient-pages`. */
export interface CreatePatientPageResponse {
  page: PatientPageDto;
}

/** Answer of `PUT /v1/patient-pages/:id`. */
export interface UpdatePatientPageResponse {
  page: PatientPageDto;
}

export interface ListPatientPagesResponse {
  /** The dentist's live pages, most recently updated first. */
  items: PatientPageDto[];
  /** The most live pages one dentist may have at once (the owner's setting). */
  max: number;
}
