import { Hono } from 'hono';
import { driveHintBodySchema, profileSchema, putPrefsBodySchema } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { issueLicence } from '../lib/licence.js';
import { sendError } from '../lib/errors.js';
import { parseJsonBody } from '../lib/validate.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { readImageSize } from '../services/files.js';
import { checkLogo, deleteLogo, putLogo, readLogo, readPrefs, setDriveHint, writePrefs } from '../services/prefs.js';
import { findUserById, toUserDto, updateProfile } from '../services/users.js';

export function createMeRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  app.use('*', requireAuth(deps.config));

  const { db, now, storage } = deps;
  const prefsReadLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  const prefsWriteLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
  const logoLimiter = createRateLimiter({ windowMs: 60_000, max: 6 });
  const driveLimiter = createRateLimiter({ windowMs: 60_000, max: 10 });
  const byUser = (name: string) => (c: Parameters<typeof getAuth>[0]) => `${name}:${getAuth(c).userId}`;

  app.get('/me', async (c) => {
    const { userId } = getAuth(c);
    const user = await findUserById(deps.db, userId);
    if (!user) return sendError(c, 404, 'not_found', 'User not found.');
    return c.json({ user: toUserDto(user) });
  });

  // The optional "about your practice" answers (asked once after signup). Send only the fields to change; null clears one.
  app.patch('/me/profile', async (c) => {
    const { userId } = getAuth(c);
    const input = await parseJsonBody(c, profileSchema);
    const user = await updateProfile(deps.db, userId, input, new Date(deps.now()));
    if (!user) return sendError(c, 404, 'not_found', 'User not found.');
    return c.json({ user: toUserDto(user) });
  });

  // Preferences that follow the account (one database call each). Values are never logged or put in an error.
  app.get('/me/prefs', rateLimitMiddleware(prefsReadLimiter, now, byUser('prefs-read')), async (c) => {
    c.header('Cache-Control', 'private, no-store');
    return c.json(await readPrefs(db, getAuth(c).userId, now()));
  });

  app.put('/me/prefs', rateLimitMiddleware(prefsWriteLimiter, now, byUser('prefs-write')), async (c) => {
    const body = await parseJsonBody(c, putPrefsBodySchema);
    c.header('Cache-Control', 'private, no-store');
    return c.json(await writePrefs(db, getAuth(c).userId, body.changes, now()));
  });

  // The clinic logo: a small PNG kept in the file store (never in the database), private to its owner.
  app.put('/me/logo', rateLimitMiddleware(logoLimiter, now, byUser('logo')), async (c) => {
    if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('image/png')) {
      return sendError(c, 422, 'validation_failed', 'The logo must be a PNG picture.', [{ path: 'logo', code: 'unsupported_type' }]);
    }
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    checkLogo(bytes, readImageSize);
    c.header('Cache-Control', 'private, no-store');
    return c.json({ logo: await putLogo(db, storage, getAuth(c).userId, bytes, now()) });
  });

  app.get('/me/logo', rateLimitMiddleware(logoLimiter, now, byUser('logo')), async (c) => {
    const bytes = await readLogo(db, storage, getAuth(c).userId);
    if (!bytes) return sendError(c, 404, 'not_found', 'No logo.');
    return new Response(bytes.slice().buffer as ArrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'private, no-store',
        'Content-Disposition': 'inline',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.delete('/me/logo', rateLimitMiddleware(logoLimiter, now, byUser('logo')), async (c) => {
    await deleteLogo(db, storage, getAuth(c).userId);
    c.header('Cache-Control', 'private, no-store');
    return c.json({ ok: true });
  });

  // "This account backs up to Google Drive" and the Google e-mail as a hint. Never a token (see routes/drive.ts).
  app.put('/me/drive', rateLimitMiddleware(driveLimiter, now, byUser('me-drive')), async (c) => {
    const { email } = await parseJsonBody(c, driveHintBodySchema);
    const { userId } = getAuth(c);
    await setDriveHint(db, userId, email, now());
    c.header('Cache-Control', 'private, no-store');
    return c.json({ ok: true });
  });

  app.delete('/me/drive', rateLimitMiddleware(driveLimiter, now, byUser('me-drive')), async (c) => {
    await setDriveHint(db, getAuth(c).userId, null, now());
    c.header('Cache-Control', 'private, no-store');
    return c.json({ ok: true });
  });

  app.get('/licence', async (c) => {
    const { userId } = getAuth(c);
    const user = await findUserById(deps.db, userId);
    if (!user) return sendError(c, 404, 'not_found', 'User not found.');
    const licence = await issueLicence(deps.config, deps.db, { id: user.id, name: user.name }, deps.now());
    return c.json({ licence });
  });

  return app;
}
