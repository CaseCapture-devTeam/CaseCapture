import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import {
  PATIENT_PAGE_ID_RE,
  PUSH_ERROR,
  deletePushBodySchema,
  patientBeaconBodySchema,
  patientVisitBodySchema,
  postPatientAnswerBodySchema,
  putPushBodySchema,
  type PatientOwnerKeyResponse,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { ApiError, sendError } from '../lib/errors.js';
import { clientIp, createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { parseJsonBody } from '../lib/validate.js';
import { recordPatientBeacon, recordPatientVisit, placeOf } from '../services/patientVisits.js';
import { forgetPatientPhone, getPageOwnerKey, savePatientPhone, storePatientAnswer } from '../services/patientRetention.js';
import { emitNudge } from '../services/live.js';
import { emitProbe } from '../services/pushNotify.js';
import { ensureVapid, isPushEndpointAllowed } from '../services/webPush.js';
import { keysUsable, parsePushJson } from './push.js';

/**
 * The PUBLIC half of "the patient page that brings patients back" (no login: the page id is the capability; see services/patientRetention.ts and packages/shared/src/patientRetention.ts):
 *
 *   GET    /public/patient-page/:id/owner-key  the dentist's ACCOUNT public key, so the page can lock an answer
 *   POST   /public/patient-page/:id/answer     one locked answer (ciphertext only; the server checks its SHAPE)
 *   POST   /public/patient-page/:id/visit      the page was opened (a random visit id the browser made; counts only, see services/patientVisits.ts)
 *   POST   /public/patient-page/:id/beacon     how long, how far, what screen, which card was tapped (counts only; sendBeacon sends text/plain)
 *   GET    /public/push-key                    the server's public push key, for the patient's phone to subscribe
 *   POST   /public/patient-page/:id/push       the patient's phone wants "News about your treatment" for this page
 *   DELETE /public/patient-page/:id/push       the phone does not want it any more (idempotent)
 *
 * Every answer is `no-store`. An unknown, stopped and expired page all answer the same 404 `page_gone`. A phone's subscription address is a capability, so nothing here echoes one back or
 * logs one (this sub-app has its own error handler, like routes/push.ts, because a database error would quote the values).
 */
export function createPublicPatientRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now } = deps;
  const byIp = (name: string) => (c: Context) => `${name}:${clientIp(c)}`;
  const keyLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 60 });
  const answerLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 40 });
  const visitLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 120 });
  const beaconLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 600 });
  const pushKeyLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 30 });
  const pushWriteLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 20 });

  app.onError((err, c) => {
    if (err instanceof ApiError) return sendError(c, err.status, err.code, err.message, err.fields, err.extra);
    if (err instanceof HTTPException && err.status === 413) return sendError(c, 413, 'payload_too_large', 'The request body is too large.');
    console.error('[patient-public] a request failed:', err instanceof Error ? err.name : 'unknown error');
    return sendError(c, 500, 'internal_error', 'Something went wrong.');
  });

  const noStore = (c: Context) => c.header('Cache-Control', 'no-store');
  const gone = (c: Context) => sendError(c, 404, 'page_gone', 'This page is no longer available.');

  app.get('/public/patient-page/:id/owner-key', rateLimitMiddleware(keyLimiter, now, byIp('patient-owner-key')), async (c) => {
    noStore(c);
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id)) return gone(c);
    const found = await getPageOwnerKey(db, id, now());
    if (found === 'page_gone') return gone(c);
    if (found === 'owner_key_none') return sendError(c, 404, 'owner_key_none', 'This clinic cannot receive answers yet.');
    return c.json(found satisfies PatientOwnerKeyResponse);
  });

  app.post('/public/patient-page/:id/answer', rateLimitMiddleware(answerLimiter, now, byIp('patient-answer')), async (c) => {
    noStore(c);
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id)) return gone(c);
    const body = await parseJsonBody(c, postPatientAnswerBodySchema);
    const result = await storePatientAnswer(db, id, body.box, body.urgent === true, now(), body.low === true);
    if (result.status === 'page_gone') return gone(c);
    if (result.status === 'limit') return sendError(c, 429, 'answers_limit', 'Too many answers today. Please try again tomorrow.');
    // The dentist's phones: `{type, lang}` and nothing about the patient. The rows go to the request's outbox and are sent after the answer.
    emitProbe(result.pushRows);
    // The bell row of a low answer: the dentist's open apps look at their bell now.
    if (result.bellFor) emitNudge(result.bellFor, 'bell');
    return c.json({ ok: true as const });
  });

  // The anonymous visit counts of the page. Nothing identifies the person (a random id the browser made up), nothing the patient typed ever travels here, and the answers echo nothing.
  app.post('/public/patient-page/:id/visit', rateLimitMiddleware(visitLimiter, now, byIp('patient-visit')), async (c) => {
    noStore(c);
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id)) return gone(c);
    const body = await parseJsonBody(c, patientVisitBodySchema);
    if (!(await recordPatientVisit(db, id, body.visitor, now(), placeOf((c.get as (key: string) => unknown)('cf'))))) return gone(c);
    return c.json({ ok: true as const });
  });

  // `navigator.sendBeacon` sends text/plain and cannot set headers, so the body is read as text and parsed as JSON whatever the content type says.
  app.post('/public/patient-page/:id/beacon', rateLimitMiddleware(beaconLimiter, now, byIp('patient-beacon')), async (c) => {
    noStore(c);
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id)) return gone(c);
    let raw: unknown;
    try {
      raw = JSON.parse(await c.req.text());
    } catch {
      throw new ApiError(422, 'invalid_json', 'The request body must be valid JSON.');
    }
    const parsed = patientBeaconBodySchema.safeParse(raw);
    if (!parsed.success) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.');
    await recordPatientBeacon(db, id, parsed.data, now());
    return c.body(null, 204);
  });

  app.get('/public/push-key', rateLimitMiddleware(pushKeyLimiter, now, byIp('patient-push-key')), async (c) => {
    noStore(c);
    const vapid = await ensureVapid(db, now());
    return c.json({ key: vapid.publicKey });
  });

  app.post('/public/patient-page/:id/push', rateLimitMiddleware(pushWriteLimiter, now, byIp('patient-push')), async (c) => {
    noStore(c);
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id)) return gone(c);
    const body = await parsePushJson(c, putPushBodySchema);
    if (!isPushEndpointAllowed(body.endpoint, deps.allowPrivatePushEndpoints)) {
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'endpoint', code: PUSH_ERROR.endpointInvalid }]);
    }
    if (!(await keysUsable(body.keys.p256dh))) {
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'keys.p256dh', code: PUSH_ERROR.endpointInvalid }]);
    }
    if (!(await savePatientPhone(db, id, body, now()))) return gone(c);
    return c.json({ ok: true as const });
  });

  app.delete('/public/patient-page/:id/push', rateLimitMiddleware(pushWriteLimiter, now, byIp('patient-push')), async (c) => {
    noStore(c);
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id)) return gone(c);
    const body = await parsePushJson(c, deletePushBodySchema);
    await forgetPatientPhone(db, id, body.endpoint);
    return c.json({ ok: true as const });
  });

  return app;
}
