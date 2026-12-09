/**
 * The CASE VIDEO: a short film (9:16 story or square) made ON THE DENTIST'S DEVICE from a case: no photo, no case text and no video ever goes to our server.
 * Only the CHARGE travels (an anonymous case UUID, the word 'video', cycle 1) so the first video can be free and the next ones cost one case, once per case.
 * Making the video of the same case again is free.
 */

/** The first N case videos of every dentist are free (owner setting rules.videoFree); after that a case video costs one case, once per case. */
export const CASE_VIDEO_FREE_DEFAULT = 1;
export const CASE_VIDEO_FREE_MIN = 0;
export const CASE_VIDEO_FREE_MAX = 20;
/**
 * In the wallet ledger a case video is a 'charge' row with this cycle (an export's cycles start at 1, a patient page uses 0, a team case -1), so one case can
 * hold its export, page, team and video charges.
 */
export const CASE_VIDEO_WALLET_CYCLE = -2;
/**
 * "Made with CaseCapture" is drawn on the closing card of every video. Removing it costs one case, ONCE per case (the case's `video_clean` charge: no free first one, the
 * same source order as a video after that). In the wallet ledger it is a 'charge' row with this cycle, distinct from every other charge of the same case.
 */
export const CASE_VIDEO_CLEAN_WALLET_CYCLE = -3;

/** The three shapes a case video can be made in: tall 9:16 (stories, reels), square 1:1 and wide 16:9. */
export const CASE_VIDEO_FORMATS = ['story', 'square', 'wide'] as const;
export type CaseVideoFormat = (typeof CASE_VIDEO_FORMATS)[number];
