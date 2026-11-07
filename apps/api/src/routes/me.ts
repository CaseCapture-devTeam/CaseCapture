import { Hono } from 'hono';
import { LIBRARY_MAX_BYTES, driveBeatBodySchema, driveHintBodySchema, emailChangeSchema, librarySchema, passwordCheckSchema, profileSchema, putPrefsBodySchema, timeZoneBodySchema } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { issueLicence } from '../lib/licence.js';
import { ApiError, sendError } from '../lib/errors.js';
import { getDummyHash, verifyPassword } from '../lib/password.js';
import { parseJsonBody } from '../lib/validate.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { readImageSize } from '../services/files.js';
import { checkLogo, deleteLogo, putLibrary, putLogo, readLibrary, readLogo, readPrefs, recordDriveBeat, setDriveHint, writePrefs } from '../services/prefs.js';
import { requestEmailChange } from '../services/emailChanges.js';
import { getPulse } from '../services/pulse.js';
import { saveTimeZone } from '../services/timeZone.js';
import type { NudgeDetail } from '../services/live.js';
import { findUserById, toUserDto, updateProfile } from '../services/users.js';

/** The Drive notice's body when there is a valid one (see driveBeatBodySchema); undefined for none, an old app's empty request, too much, or anything else. Never throws. */
async function readBeatDetail(c: Parameters<typeof getAuth>[0]): Promise<NudgeDetail | undefined> {
  try {
    const text = await c.req.text();
    if (text.length === 0 || text.length > 4_096) return undefined;
    const parsed = driveBeatBodySchema.safeParse(JSON.parse(text));
    if (!parsed.success) return undefined;
    const { cases, library, from } = parsed.data;
    const detail: NudgeDetail = { ...(cases && cases.length > 0 ? { cases } : {}), ...(library !== undefined ? { library } : {}), ...(from ? { from } : {}) };
    return Object.keys(detail).length > 0 ? detail : undefined;
  } catch {
    return undefined;
  }
}

export function createMeRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  app.use('*', requireAuth(deps.config));

  const { db, now, storage } = deps;
  const prefsReadLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  const prefsWriteLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
  const logoLimiter = createRateLimiter({ windowMs: 60_000, max: 6 });
  const driveLimiter = createRateLimiter({ windowMs: 60_000, max: 10 });
  const pulseLimiter = createRateLimiter({ windowMs: 60_000, max: 10 });
  // (30 a minute: one notice per case now, a few seconds apart, from each of the dentist's devices.)
  const driveBeatLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
  const libraryWriteLimiter = createRateLimiter({ windowMs: 60_000, max: 6 });
  const libraryReadLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
  const passwordCheckLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 5 });
  const emailChangeLimiter = createRateLimiter({ windowMs: 60 * 60_000, max: 3 });
  const byUser = (name: string) => (c: Parameters<typeof getAuth>[0]) => `${name}:${getAuth(c).userId}`;

  app.get('/me', async (c) => {
    const { userId } = getAuth(c);
    const user = await findUserById(deps.db, userId);
    if (!user) return sendError(c, 404, 'not_found', 'User not found.');
    return c.json({ user: toUserDto(user) });
  });

  // "Did anything change?" for an open app: short fingerprints only, one database call, never cached.
  app.get('/me/pulse', rateLimitMiddleware(pulseLimiter, now, byUser('pulse')), async (c) => {
    c.header('Cache-Control', 'private, no-store');
    return c.json(await getPulse(db, getAuth(c).userId, now(), deps.config.BUILD_ID));
  });

  // "My Google Drive changed". The server keeps the time and nothing else (no case, no count); the dentist's other devices see it in the pulse and look at their Drive soon.
  // Answers the server's clock (and the time that was stored before) so the sender can tell its own beat from another device's. One database call.
  // The body is optional (an older app sends none) and read tolerantly: if it is exactly { cases?, library?, from? } (case codes with times, a flag, a device id; see
  // driveBeatBodySchema) it travels with the live nudge so the other devices can fetch just those cases; anything else in it, or a body that is not JSON, is ignored.
  // None of it is stored, logged or answered back.
  app.post('/me/drive-beat', rateLimitMiddleware(driveBeatLimiter, now, byUser('drive-beat')), async (c) => {
    c.header('Cache-Control', 'private, no-store');
    return c.json(await recordDriveBeat(db, getAuth(c).userId, now(), await readBeatDetail(c)));
  });

  // "Is this my current password?" before the app makes the account lock of team cases (it is locked with that password). The same check as the login, 5 tries
  // per 10 minutes per account (right or wrong). The password is never logged, stored or echoed; one database call.
  app.post('/me/password-check', rateLimitMiddleware(passwordCheckLimiter, now, byUser('password-check')), async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const { password } = await parseJsonBody(c, passwordCheckSchema);
    const user = await findUserById(db, getAuth(c).userId);
    const valid = await verifyPassword(user?.passwordHash ?? (await getDummyHash()), password);
    if (!user || !valid) throw new ApiError(401, 'invalid_credentials', 'Incorrect password.');
    return c.body(null, 204);
  });

  // "Change my e-mail": the new address and the current password. A confirmation link goes to the NEW address and a plain notice to the old one; the account changes only when the link
  // is opened (POST /v1/auth/confirm-email). An address that another account already uses gets the very same answer as a success (nobody can find out who has an account).
  // 3 requests per hour per account, right or wrong. The password and the address are never logged or echoed.
  app.post('/me/email-change', rateLimitMiddleware(emailChangeLimiter, now, byUser('email-change')), async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const input = await parseJsonBody(c, emailChangeSchema);
    await requestEmailChange(deps, getAuth(c).userId, input, now());
    return c.json({ ok: true });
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

  // The dentist's time zone (told by the app on start, only when it changed): the server writes dates for this dentist in it. A place name, never patient data.
  app.put('/me/time-zone', rateLimitMiddleware(prefsWriteLimiter, now, byUser('time-zone')), async (c) => {
    const body = await parseJsonBody(c, timeZoneBodySchema);
    await saveTimeZone(db, getAuth(c).userId, body.timeZone, now());
    c.header('Cache-Control', 'private, no-store');
    return c.json({ ok: true });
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

  // The templates and learned vocabulary of the account, as one JSON file kept like the logo (see packages/shared/src/library.ts for what it may hold:
  // nothing about a patient). A device sends `If-Match: "<sha>"` (the ETag it merged into) so a save that missed another device's save is refused (412).
  app.put('/me/library', rateLimitMiddleware(libraryWriteLimiter, now, byUser('library-write')), async (c) => {
    const body = await parseJsonBody(c, librarySchema);
    const bytes = new TextEncoder().encode(JSON.stringify(body));
    if (bytes.length > LIBRARY_MAX_BYTES) return sendError(c, 413, 'payload_too_large', 'The library is too large.');
    const expect = /^"([0-9a-f]{64})"$/.exec((c.req.header('if-match') ?? '').trim());
    if (c.req.header('if-match') !== undefined && !expect) return sendError(c, 412, 'library_changed', 'The saved file was changed by another device. Please read it again.');
    c.header('Cache-Control', 'private, no-store');
    return c.json({ library: await putLibrary(db, storage, getAuth(c).userId, bytes, now(), expect?.[1]) });
  });

  app.get('/me/library', rateLimitMiddleware(libraryReadLimiter, now, byUser('library-read')), async (c) => {
    const stored = await readLibrary(db, storage, getAuth(c).userId);
    if (!stored) return sendError(c, 404, 'not_found', 'No library.');
    const headers = { ETag: `"${stored.sha256}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
    // The device already holds exactly this file: nothing to send.
    const seen = (c.req.header('if-none-match') ?? '').split(',').map((t) => t.trim().replace(/^W\//, ''));
    if (seen.includes(headers.ETag) || seen.includes('*')) return new Response(null, { status: 304, headers });
    return new Response(stored.bytes.slice().buffer as ArrayBuffer, { status: 200, headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': String(stored.bytes.byteLength) } });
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
