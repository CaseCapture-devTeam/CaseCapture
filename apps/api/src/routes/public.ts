import { Hono, type Context } from 'hono';
import { SHARE_ID_RE, type LegalDocResponse } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { UUID_RE } from '../lib/cursor.js';
import { sendError } from '../lib/errors.js';
import { clientIp, createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { verifyUnsubscribeToken } from '../lib/unsubscribe.js';
import { unsubscribeUser } from '../services/marketingEmail.js';
import { getLegalSettings, getPublicConfig } from '../services/consoleSettings.js';
import { getPublicQr } from '../services/qr.js';
import { OpenThrottle, openShare } from '../services/share.js';

/**
 * Things anyone can read without a login. Mounted BEFORE the routes that require a login, on purpose:
 * the app needs the registration switch, support details and legal texts before the dentist has an account.
 */
export function createPublicRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db } = deps;

  app.get('/app-config', async (c) => {
    c.header('Cache-Control', 'public, max-age=30');
    return c.json(await getPublicConfig(db, { driveClientId: deps.config.GOOGLE_CLIENT_ID?.trim() || null }));
  });

  app.get('/legal/:doc', async (c) => {
    const doc = c.req.param('doc');
    if (doc !== 'terms' && doc !== 'privacy') return sendError(c, 404, 'not_found', 'Document not found.');
    const legal = await getLegalSettings(db);
    const body: LegalDocResponse = doc === 'terms' ? { en: legal.termsEn, ar: legal.termsAr, version: legal.version } : { en: legal.privacyEn, ar: legal.privacyAr, version: legal.version };
    c.header('Cache-Control', 'public, max-age=60');
    return c.json(body);
  });

  // ---- Unsubscribe from marketing email. No login: the token in the link is the proof (see lib/unsubscribe.ts).
  // Generous on purpose: mail providers send the one-click requests for many of their users from the same few addresses.
  const unsubscribeLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 120 });
  const unsubscribeLimit = rateLimitMiddleware(unsubscribeLimiter, deps.now, (c) => clientIp(c));
  const tokenOf = (c: Context): string => c.req.query('token') ?? '';

  // GET changes nothing (link checkers and mail scanners open links): a person's browser is sent to the web page, which confirms with a POST;
  // anything else gets a small JSON answer saying whether the link is good.
  app.get('/public/unsubscribe', unsubscribeLimit, async (c) => {
    const token = tokenOf(c);
    if ((c.req.header('accept') ?? '').includes('text/html')) return c.redirect(`${deps.config.APP_URL.replace(/\/+$/, '')}/unsubscribe?token=${encodeURIComponent(token)}`, 302);
    if ((await verifyUnsubscribeToken(deps.config, token)) === null) return sendError(c, 400, 'invalid_token', 'This unsubscribe link is not valid.');
    return c.json({ valid: true, action: 'unsubscribe' });
  });

  // The one-click button of mail apps (RFC 8058: POST with `List-Unsubscribe=One-Click`) and the web page both land here.
  app.post('/public/unsubscribe', unsubscribeLimit, async (c) => {
    const userId = await verifyUnsubscribeToken(deps.config, tokenOf(c));
    if (userId === null) return sendError(c, 400, 'invalid_token', 'This unsubscribe link is not valid.');
    await unsubscribeUser(db, userId, deps.now());
    return c.json({ ok: true });
  });

  // Only the InstaPay QR image is public. Receipts (and every other file) answer 404 here.
  app.get('/public/files/:id', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return sendError(c, 404, 'not_found', 'File not found.');
    const file = await getPublicQr(deps, id);
    if (!file) return sendError(c, 404, 'not_found', 'File not found.');
    return new Response(file.bytes as Uint8Array<ArrayBuffer>, {
      status: 200,
      headers: {
        'Content-Type': file.mime,
        'Content-Length': String(file.bytes.byteLength),
        // A new upload gets a new id, so a cached copy can never be stale.
        'Cache-Control': 'public, max-age=86400, immutable',
        'Content-Disposition': 'inline',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  // ---- A shared case: anyone with the link fetches the ENCRYPTED page (the key is in the link's #fragment and never reaches us) and opens it in
  // their browser. One answer for unknown, expired and revoked links, so nobody can tell them apart. Never cached by anyone.
  const shareLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 120 });
  const shareOpenThrottle = new OpenThrottle();
  app.get('/public/share/:id', rateLimitMiddleware(shareLimiter, deps.now, (c) => clientIp(c)), async (c) => {
    c.header('Cache-Control', 'no-store');
    const id = c.req.param('id');
    const gone = () => sendError(c, 404, 'share_gone', 'This link is no longer available.');
    if (!SHARE_ID_RE.test(id)) return gone();
    const count = shareOpenThrottle.shouldCount(id, clientIp(c), deps.now());
    const found = await openShare({ db, storage: deps.storage }, id, deps.now(), { count });
    if (!found) return gone();
    return new Response(found.bytes.slice().buffer as ArrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(found.bytes.byteLength),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    });
  });

  return app;
}
