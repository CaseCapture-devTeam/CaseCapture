import { z } from 'zod';
import { isValidTimeZone } from './dates.js';

/**
 * The account remembers the dentist's time zone ("Africa/Cairo", "Asia/Riyadh" …), told by the app on start, so the texts the SERVER writes (e-mails, a weekly
 * summary, a notice with a date) name the same day the dentist's phone shows. A zone name is a place, not a person: no patient data. Default when unknown: Africa/Cairo.
 * Body of `PUT /v1/me/time-zone`.
 */
export const timeZoneBodySchema = z.strictObject({
  timeZone: z.string('time_zone_invalid').max(64, 'time_zone_invalid').refine(isValidTimeZone, 'time_zone_invalid'),
});
export type TimeZoneBody = z.infer<typeof timeZoneBodySchema>;
