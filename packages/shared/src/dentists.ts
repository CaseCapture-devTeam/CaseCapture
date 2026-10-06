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
