import { z } from 'zod';

/**
 * Google Drive backup: the only thing our server does is swap Google sign-in codes and refresh keys for short-lived
 * access passes (it holds the Google "client secret", which must never reach the browser). Patient data (cases, photos)
 * never travels through us: the browser talks to Google Drive directly.
 *
 * POST /v1/drive/token (needs a signed-in account). Nothing is stored or logged on the server.
 */

/** The only Google permission we ask for: files and folders this app itself created in the dentist's Drive. */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

/** The page Google sends the dentist back to after they agree (full-page redirect). */
export const DRIVE_REDIRECT_PATH = '/oauth/drive';

export const driveTokenRequestSchema = z.discriminatedUnion('grant', [
  z.strictObject({
    grant: z.literal('code'),
    /** The one-time code Google put in the address when it sent the dentist back. */
    code: z.string().min(1).max(2048),
    /** PKCE: the secret the browser made up before leaving; Google checks it matches the challenge it was given. */
    codeVerifier: z.string().min(43).max(128),
    redirectUri: z.string().min(1).max(300),
  }),
  z.strictObject({
    grant: z.literal('refresh'),
    refreshToken: z.string().min(1).max(2048),
  }),
]);
export type DriveTokenRequest = z.infer<typeof driveTokenRequestSchema>;

/** 200 answer of POST /v1/drive/token. `refreshToken` is only present on the first (code) exchange. */
export interface DriveTokenResponse {
  accessToken: string;
  /** Seconds the access token lives (about an hour). */
  expiresIn: number;
  refreshToken?: string;
  scope: string;
}

/** Error codes (`error.code`) the app reads from this route. */
export const DRIVE_TOKEN_ERRORS = ['invalid_grant', 'google_unavailable', 'drive_not_configured'] as const;
export type DriveTokenError = (typeof DRIVE_TOKEN_ERRORS)[number];
