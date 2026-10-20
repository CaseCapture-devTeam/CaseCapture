/**
 * Patient pages: a LIVING, encrypted page for one patient. Like a share link, the dentist's DEVICE builds the page and encrypts it (AES-GCM;
 * the key lives only in the link's `#fragment`, which browsers never send to a server) and uploads only the ciphertext. Unlike a share link, it
 * keeps the SAME address and key: after each visit the device uploads a fresh encrypted copy over the old one. The server therefore knows
 * nothing about the patient or the case: no case id, no name, no language, no text; only an owner, a random id, a size, times and an open count.
 *
 * Lifetime: valid 90 days from the LAST UPDATE (an update starts the 90 days again), or until the dentist stops it. Opening the page never
 * starts or restarts any clock. Constants and the lifetime rule live here so server and web agree.
 */

import { DEFAULT_TIME_ZONE, addCalendarDays } from './dates.js';

/** A patient page id: 16 URL-safe characters (12 random bytes, base64url), the same shape as a share id. */
export const PATIENT_PAGE_ID_RE = /^[A-Za-z0-9_-]{16}$/;
/** The largest encrypted page the server accepts. */
export const PATIENT_PAGE_MAX_BYTES = 2 * 1024 * 1024;
/** A page stays open this many days after its last update. */
export const PATIENT_PAGE_DAYS = 90;
/**
 * The server keeps a page alive this many days MORE than the 90 it promises. Why: the date the dentist reads is 90 CALENDAR days later at the same clock time in
 * the dentist's own time zone, and when the clocks change in between that is up to an hour later than 90 x 24 hours. The page must never stop before the date
 * the dentist was shown, so the server's own rule has a whole day of room.
 */
export const PATIENT_PAGE_SERVER_SLACK_DAYS = 1;
/** The file store forgets the bytes by itself after this long (a backstop: one day more than the server's own end, since every update writes fresh bytes). */
export const PATIENT_PAGE_TTL_SECONDS = (PATIENT_PAGE_DAYS + PATIENT_PAGE_SERVER_SLACK_DAYS + 1) * 86400;
/** How many live patient pages one dentist may have at once, unless the owner changes it in the console (rules.patientPagesMax). */
export const PATIENT_PAGES_MAX_DEFAULT = 50;
export const PATIENT_PAGES_MAX_MIN = 1;
export const PATIENT_PAGES_MAX_MAX = 500;
/**
 * The first N patient pages of every dentist are free (owner setting rules.patientPageFree); after that a page costs one case, once per case.
 * Updating, stopping and making the page again for the SAME case are free for ever.
 */
export const PATIENT_PAGE_FREE_DEFAULT = 2;
export const PATIENT_PAGE_FREE_MIN = 0;
export const PATIENT_PAGE_FREE_MAX = 20;
/**
 * What the server keeps of a page charge: the anonymous case UUID the export charge already uses, in the same ledgers. In the wallet ledger a
 * patient page is a 'charge' row with this cycle (an export's cycles start at 1), so one case can hold its export charge and its page charge.
 */
export const PATIENT_PAGE_WALLET_CYCLE = 0;
/** The header a device sends with `POST /v1/patient-pages`: the case UUID whose page charge pays for this page (a proof handle only, never stored on the page). */
export const PATIENT_PAGE_CHARGE_HEADER = 'x-charge-for';
/**
 * One patient = one link. The server remembers which CASE a page belongs to (the case's anonymous sync id, the same random UUID as the charge header, lower-cased;
 * it tells nothing about the patient) and a LOCKED copy of the page key: a "box" only a device holding the dentist's account lock can open, so the server can never
 * read the key. With these a second device finds the page of a case instead of making another one, and switching a page off and on again keeps the same link.
 */
/** On create and update: the page key locked for the dentist's account (see `PATIENT_PAGE_KEY_BOX_RE`). The server stores it and can never open it. */
export const PATIENT_PAGE_KEY_BOX_HEADER = 'x-patient-page-key-box';
/** On update: `1` = "this is the link my patient has": every other page of this case is stopped and this page takes the case. */
export const PATIENT_PAGE_ADOPT_HEADER = 'x-patient-page-adopt';
/** On create: `1` = "make a NEW link for this case": the case's old page is stopped for good and unlinked from the case. */
export const PATIENT_PAGE_REPLACE_HEADER = 'x-patient-page-replace';
/** On update: the case (its sync id) this page belongs to. */
export const PATIENT_PAGE_CASE_HEADER = 'x-patient-page-case';
/** A locked key as the header carries it: 342 characters (RSA-OAEP 2048), base64url. */
export const PATIENT_PAGE_KEY_BOX_RE = /^[A-Za-z0-9_-]{342}$/;
/** The code of the 409 a create answers when the case already has a page (its body also carries the page's `id` and `keyBox`). */
export const PATIENT_PAGE_EXISTS_CODE = 'page_exists';

const DAY_MS = 86_400_000;

/**
 * The end the DENTIST reads (ms epoch): 90 calendar days after the last update, at the same clock time in the dentist's time zone `tz`
 * ("updated 20 Oct 00:35" -> "works until 18 Jan 00:35", also when the country changed its clocks in between). (Stopping a page is earlier and stored separately.)
 */
export function patientPageEndsAt(updatedAt: number, tz: string = DEFAULT_TIME_ZONE): number {
  return addCalendarDays(updatedAt, PATIENT_PAGE_DAYS, tz);
}

/** When the SERVER really stops the page (ms epoch): never earlier than {@link patientPageEndsAt} in any time zone (a whole day of room, see {@link PATIENT_PAGE_SERVER_SLACK_DAYS}). */
export function patientPageStopsAt(updatedAt: number): number {
  return updatedAt + (PATIENT_PAGE_DAYS + PATIENT_PAGE_SERVER_SLACK_DAYS) * DAY_MS;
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
  /** The page opens for a patient right now (not switched off, not past its 90 days). A page the server remembers for a case can be asleep. */
  alive: boolean;
}

/** Answer of `GET /v1/patient-pages/case/:ref`: the page this dentist's case has (alive or asleep) and its locked key (null when none was stored). */
export interface PatientPageForCaseResponse {
  page: PatientPageDto;
  keyBox: string | null;
}

/** Body of the 409 `page_exists` a create answers: the case already has this page. */
export interface PatientPageExistsBody {
  error: { code: typeof PATIENT_PAGE_EXISTS_CODE; message: string };
  id: string;
  keyBox: string | null;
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
