import { z } from 'zod';

/**
 * The colleague search behind the "Specialist" field of a treatment stage (`GET /v1/dentists/search?q=`).
 *
 * Privacy: the answer carries ONLY the four fields below, for dentists who have not switched "Colleagues can find me by name" off. Never a
 * phone number, an e-mail address, a clinic or anything else; and a request never carries patient data (only the few letters being typed).
 */

/** The shortest text the search looks for (one letter would list everybody). */
export const DENTIST_SEARCH_MIN = 2;
/** The longest text the search accepts. */
export const DENTIST_SEARCH_MAX = 60;
/** The most colleagues one search returns. */
export const DENTIST_SEARCH_LIMIT = 8;

/** Query string of `GET /v1/dentists/search`. The text is trimmed first, so two spaces are not "two characters". */
export const dentistSearchQuerySchema = z.strictObject({
  q: z.string('q_invalid').trim().min(DENTIST_SEARCH_MIN, 'q_invalid').max(DENTIST_SEARCH_MAX, 'q_invalid'),
});
export type DentistSearchQuery = z.infer<typeof dentistSearchQuerySchema>;

/** One colleague as the search shows them: a name, a specialty code and a governorate code (the app turns the codes into words). */
export const dentistMatchSchema = z.strictObject({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(200),
  specialty: z.string().min(1).max(60).nullable(),
  governorate: z.string().min(1).max(40).nullable(),
});
export type DentistMatch = z.infer<typeof dentistMatchSchema>;

/** Answer of `GET /v1/dentists/search`: up to {@link DENTIST_SEARCH_LIMIT} colleagues, best match first. */
export const dentistSearchResponseSchema = z.strictObject({
  dentists: z.array(dentistMatchSchema).max(DENTIST_SEARCH_LIMIT),
});
export type DentistSearchResponse = z.infer<typeof dentistSearchResponseSchema>;

/**
 * "Notify" for a picked specialist (`POST /v1/dentists/:id/stage-notice`): a bell notice for the colleague, "Dr X named you specialist for the Y stage of a case".
 *
 * Privacy: the request carries ONE field, the stage TITLE (clinical vocabulary such as "Orthodontics", never typed by the patient). It is a strict
 * object, so a patient name, a case id, a note or anything else is refused with 422, and the notice the colleague receives holds only
 * `{ fromName, stageTitle }`. "Who sent it" is kept on the server only to dedupe and cap (never shown to the colleague).
 */

/** The longest stage title a notice carries. */
export const STAGE_NOTICE_TITLE_MAX = 80;
/** The most notices one dentist can send in a rolling day. */
export const STAGE_NOTICE_DAILY_MAX = 20;
/** The most notices one dentist can send in a minute (the rate limiter in front of the daily cap). */
export const STAGE_NOTICE_PER_MINUTE_MAX = 10;

/** Body of `POST /v1/dentists/:id/stage-notice`. The title is trimmed first, so spaces are not characters. */
export const stageNoticeBodySchema = z.strictObject({
  stageTitle: z.string('stage_title_invalid').trim().min(1, 'stage_title_invalid').max(STAGE_NOTICE_TITLE_MAX, 'stage_title_invalid'),
});
export type StageNoticeBody = z.infer<typeof stageNoticeBodySchema>;

/** Answer of the same call: `sent: false` means that colleague was already notified by this dentist today (UTC), so nothing was written. */
export const stageNoticeResponseSchema = z.strictObject({ sent: z.boolean() });
export type StageNoticeResponse = z.infer<typeof stageNoticeResponseSchema>;
