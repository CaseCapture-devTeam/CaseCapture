import { Hono } from 'hono';
import { driveTokenRequestSchema, DRIVE_REDIRECT_PATH, type DriveTokenRequest, type DriveTokenResponse } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { ApiError, sendError } from '../lib/errors.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { traceOp } from '../lib/tracing.js';

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const DRIVE_TOKEN_RATE_LIMIT_PER_MINUTE = 20;

const trimSlash = (s: string) => s.replace(/\/+$/, '');

/** The only addresses Google may send the dentist back to: our own app (public address, and the dev/web origin). */
export function allowedDriveRedirects(config: { APP_URL: string; WEB_ORIGIN: string }): string[] {
  return [...new Set([config.APP_URL, config.WEB_ORIGIN].map((origin) => `${trimSlash(origin)}${DRIVE_REDIRECT_PATH}`))];
}

/**
 * POST /v1/drive/token: swaps a Google sign-in code (first connection) or a refresh key (later) for a short-lived access
 * pass. Our server only holds the Google client SECRET, which must stay out of the browser. Privacy rules of this file:
 *  - patient data never comes here (the browser talks to Google Drive directly);
 *  - nothing is stored (no database writes) and no token or Google answer is ever logged or echoed back;
 *  - Google's error bodies are not passed on: only `invalid_grant` or `google_unavailable`.
 * `deps.fetch` can be replaced in tests.
 */
export function createDriveRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now } = deps;
  const limiter = createRateLimiter({ windowMs: 60 * 1000, max: DRIVE_TOKEN_RATE_LIMIT_PER_MINUTE });

  // Tokens must never sit in any cache, on any answer of this route (errors included).
  app.use('/drive/*', (c, next) => {
    c.header('Cache-Control', 'no-store');
    return next();
  });
  app.use('/drive/*', requireAuth(config, db));
  app.use('/drive/*', rateLimitMiddleware(limiter, now, (c) => `drive:${getAuth(c).userId}`));

  app.post('/drive/token', async (c) => {
    return traceOp(c, 'drive.token', async () => {
      const clientId = config.GOOGLE_CLIENT_ID?.trim();
      const clientSecret = config.GOOGLE_CLIENT_SECRET?.trim();
      if (!clientId || !clientSecret) return sendError(c, 503, 'drive_not_configured', 'Google Drive backup is not set up on this server.');

      let raw: unknown;
      try {
        raw = await c.req.json();
      } catch {
        throw new ApiError(422, 'invalid_json', 'The request body must be valid JSON.');
      }
      const parsed = driveTokenRequestSchema.safeParse(raw);
      if (!parsed.success) {
        const fields = parsed.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code }));
        return sendError(c, 422, 'validation_failed', 'The request is invalid.', fields);
      }
      const body: DriveTokenRequest = parsed.data;
      if (body.grant === 'code' && !allowedDriveRedirects(config).includes(trimSlash(body.redirectUri))) {
        return sendError(c, 422, 'validation_failed', 'The request is invalid.', [{ path: 'redirectUri', code: 'redirect_not_allowed' }]);
      }

      const form = new URLSearchParams(
        body.grant === 'code'
          ? { grant_type: 'authorization_code', code: body.code, code_verifier: body.codeVerifier, redirect_uri: body.redirectUri, client_id: clientId, client_secret: clientSecret }
          : { grant_type: 'refresh_token', refresh_token: body.refreshToken, client_id: clientId, client_secret: clientSecret },
      );

      let status: number;
      let answer: unknown;
      try {
        const res = await (deps.fetch ?? fetch)(GOOGLE_TOKEN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
          body: form.toString(),
        });
        status = res.status;
        answer = await res.json().catch(() => null);
      } catch {
        // Deliberately nothing about the error is logged: it could carry the request.
        return sendError(c, 502, 'google_unavailable', 'Google could not be reached.');
      }

      // Google says "this code or refresh key is no good (any more)": the dentist has to connect again.
      if (status === 400) return sendError(c, 400, 'invalid_grant', 'Google did not accept this sign-in. Please connect again.');
      const t = answer as { access_token?: unknown; expires_in?: unknown; refresh_token?: unknown; scope?: unknown } | null;
      if (status !== 200 || !t || typeof t.access_token !== 'string' || typeof t.expires_in !== 'number') {
        // 401 means Google refused OUR client id/secret: a server set-up mistake, worth one fixed line (no bodies) in the logs.
        if (status === 401) console.error('drive: Google rejected the server client credentials');
        return sendError(c, 502, 'google_unavailable', 'Google could not complete the request.');
      }
      const out: DriveTokenResponse = {
        accessToken: t.access_token,
        expiresIn: t.expires_in,
        ...(typeof t.refresh_token === 'string' && t.refresh_token ? { refreshToken: t.refresh_token } : {}),
        scope: typeof t.scope === 'string' ? t.scope : '',
      };
      return c.json(out, 200);
    });
  });

  return app;
}
