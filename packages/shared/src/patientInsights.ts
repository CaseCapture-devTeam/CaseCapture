import { z } from 'zod';
import { SHARE_DEVICES, SHARE_VISITOR_RE, SHARE_VISIT_MAX_SECONDS } from './share.js';

/**
 * PATIENT-PAGE INSIGHTS: what the dentist learns about HOW a patient's page was opened, without learning anything about the patient. The patient's browser makes up a random visit id (it names nobody),
 * reports "opened", then (while the page is on screen) how long, how far it was scrolled, what kind of screen it is and which card was tapped. Cloudflare's own facts about the first request (the country
 * and the region; never an IP address) are kept with the visit. Nothing the patient typed ever travels here: a rating, a note or a "how do you feel" answer goes ONLY as a locked answer
 * (see patientRetention.ts), so a tap is just the NAME of a card ("rating"), never its content.
 *
 * Everyone sees the basics (how often it was opened, when last, how many different browsers). The details are a Pro thing, the same rule as the insights of a shared link.
 */

/** The cards a patient can tap, as the insights count them (the number of different browsers that tapped each one). The order is the bit order in the database. */
export const PATIENT_TAPS = ['confirm', 'other_time', 'feel', 'rate', 'notify', 'calendar', 'whatsapp', 'review_google', 'review_facebook'] as const;
export type PatientTap = (typeof PATIENT_TAPS)[number];
/** The bit each tap sets in `patient_page_visits.taps` (1, 2, 4 ... 256). */
export const PATIENT_TAP_BITS: Record<PatientTap, number> = { confirm: 1, other_time: 2, feel: 4, rate: 8, notify: 16, calendar: 32, whatsapp: 64, review_google: 128, review_facebook: 256 };
/** What a beacon may report: a card tapped, or the patient turning notifications off again (which clears the `notify` bit). */
export const PATIENT_BEACON_TAPS = [...PATIENT_TAPS, 'notify_off'] as const;
export type PatientBeaconTap = (typeof PATIENT_BEACON_TAPS)[number];

/** The two public review buttons ("Share your experience" on Google / Facebook): a tap is counted, the dentist sees how many invitations were opened. Never a rating, never any text. */
export const PATIENT_REVIEW_TAPS = ['review_google', 'review_facebook'] as const satisfies readonly PatientTap[];

/** `POST /v1/public/patient-page/:id/visit` body: the browser's random visit id. */
export const patientVisitBodySchema = z.strictObject({ visitor: z.string().regex(SHARE_VISITOR_RE) });
export type PatientVisitBody = z.infer<typeof patientVisitBodySchema>;

/**
 * `POST /v1/public/patient-page/:id/beacon` body (usually sent with `navigator.sendBeacon`, so `text/plain` holding this JSON). `scroll` is left out by a page that cannot measure it (a page without
 * cards runs no script at all); `tap` is the card tapped since the last beacon, if any.
 */
export const patientBeaconBodySchema = z.strictObject({
  visitor: z.string().regex(SHARE_VISITOR_RE),
  seconds: z.number().int().min(0).max(SHARE_VISIT_MAX_SECONDS),
  scroll: z.number().int().min(0).max(100).optional(),
  device: z.enum(SHARE_DEVICES).optional(),
  tap: z.enum(PATIENT_BEACON_TAPS).optional(),
});
export type PatientBeaconBody = z.infer<typeof patientBeaconBodySchema>;

/** The Pro part of a page's insights. */
export interface PatientPageInsightDetails {
  /** How many of the people had a phone, a tablet or a computer. */
  devices: { phone: number; tablet: number; pc: number };
  /** How many people could be measured for scrolling (a page without cards cannot be) and how many of them read to the end (scrolled 90% or more). */
  measured: number;
  readToEnd: number;
  /** For each card: how many different browsers tapped it. `notify` is how many have notifications ON now. */
  taps: Record<PatientTap, number>;
  /** The most common places (region, else country), at most 3. */
  places: { name: string; country: string | null; count: number }[];
  /** People who first opened it on each of the last 14 days, oldest first (14 numbers). */
  days: number[];
}

/** `GET /v1/patient-pages/:id/insights`: everyone gets the basics; `details` is null unless the dentist is on Pro. */
export interface PatientPageInsightsDto {
  /** How many times the page was opened (the page's own counter). */
  opens: number;
  /** When it was last opened (ms), or null. */
  lastOpenedAt: number | null;
  /** How many different browsers opened it. */
  people: number;
  /** The dentist is on Pro: `details` is filled. */
  pro: boolean;
  details: PatientPageInsightDetails | null;
}

/**
 * `GET /v1/patient-pages/insights/summary?since=<ms>`: how many review invitations were opened across ALL of the dentist's patient pages since a moment (the start of this month on the dentist's device): the
 * number of patients (browsers) who tapped "Review on Google" / "Review on Facebook". Counted on visits last seen since then. `pro` false = the dentist is not on Pro and the counts are 0 (the app shows a locked teaser).
 */
export interface PatientReviewSummaryDto {
  pro: boolean;
  google: number;
  facebook: number;
}
