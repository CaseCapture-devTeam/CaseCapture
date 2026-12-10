import { Hono } from 'hono';
import {
  PATIENT_PAGE_ADOPT_HEADER,
  PATIENT_PAGE_CASE_HEADER,
  PATIENT_PAGE_CHARGE_HEADER,
  PATIENT_PAGE_ID_RE,
  PATIENT_PAGE_KEY_BOX_HEADER,
  PATIENT_PAGE_REPLACE_HEADER,
  chatPreviewBodySchema,
  type CreatePatientPageResponse, type ListPatientPagesResponse, type PatientEngineClaimResponse, type PatientNotifyResponse, patientNotifyBodySchema, type UpdatePatientPageResponse,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { ApiError, sendError } from '../lib/errors.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { parseJsonBody } from '../lib/validate.js';
import { deleteChatPreview, putChatPreview } from '../services/chatPreview.js';
import { notifyPatientPage } from '../services/patientRetention.js';
import { claimEngine, getEngineStatus } from '../services/patientEngine.js';
import { patientPageInsights, patientReviewSummary } from '../services/patientVisits.js';
import { createPatientPage, getPatientPageForCase, listPatientPages, stopPatientPage, updatePatientPage } from '../services/patientPages.js';

/**
 * The dentist's own patient pages (see services/patientPages.ts). The body of a POST or PUT is the ENCRYPTED page, raw (`application/octet-stream`):
 * the server never parses it and never learns anything about the patient or the case. Every answer, errors included, is `private, no-store`.
 * Creating a page needs proof that it was paid for: the header `X-Charge-For: <case UUID>` of a `POST /v1/charges` with `kind: 'patient_page'` (402
 * `patient_page_unpaid` without it); that same UUID is the page's case reference, so a case that already has a page answers 409 `page_exists` (with the page's `id` and `keyBox`)
 * instead of making a second link. Optional headers: `X-Patient-Page-Key-Box` (the page key locked for the account, create and update), `X-Patient-Page-Replace: 1` (create: stop the case's
 * old page and make a new link), `X-Patient-Page-Case` + `X-Patient-Page-Adopt: 1` (update: give this page to the case). `GET /patient-pages/case/:ref` finds the page of a case.
 * Updating needs nothing else, and stopping needs nothing. The public side (anyone with the link fetches the bytes) is `GET /v1/public/patient-page/:id` in routes/public.ts.
 */
export function createPatientPageRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now, storage } = deps;
  const createLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 20 });
  const updateLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 60 });
  const listLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  const caseLimiter = createRateLimiter({ windowMs: 60_000, max: 120 });
  const stopLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 30 });
  const insightsLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  const notifyLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 30 });
  const byUser = (name: string) => (c: Parameters<typeof getAuth>[0]) => `${name}:${getAuth(c).userId}`;

  const noStore = (c: Parameters<typeof getAuth>[0], next: () => Promise<void>) => {
    c.header('Cache-Control', 'private, no-store');
    return next();
  };
  for (const path of ['/patient-pages', '/patient-pages/*']) {
    app.use(path, noStore);
    app.use(path, requireAuth(config, db));
  }

  const isOctetStream = (contentType: string | undefined): boolean => (contentType ?? '').split(';')[0]!.trim().toLowerCase() === 'application/octet-stream';
  const wrongType = () => new ApiError(415, 'unsupported_media_type', 'The page must be sent as application/octet-stream.');

  app.post('/patient-pages', rateLimitMiddleware(createLimiter, now, byUser('patient-page-create')), async (c) => {
    if (!isOctetStream(c.req.header('content-type'))) throw wrongType();
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const page = await createPatientPage({ db, storage }, getAuth(c).userId, bytes, now(), c.req.header(PATIENT_PAGE_CHARGE_HEADER) ?? null, {
      keyBox: c.req.header(PATIENT_PAGE_KEY_BOX_HEADER) ?? null,
      replace: c.req.header(PATIENT_PAGE_REPLACE_HEADER) === '1',
    });
    const body: CreatePatientPageResponse = { page };
    return c.json(body, 201);
  });

  app.put('/patient-pages/:id', rateLimitMiddleware(updateLimiter, now, byUser('patient-page-update')), async (c) => {
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id)) throw new ApiError(404, 'page_gone', 'This page is no longer available.');
    if (!isOctetStream(c.req.header('content-type'))) throw wrongType();
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const page = await updatePatientPage({ db, storage }, getAuth(c).userId, id, bytes, now(), {
      caseRef: c.req.header(PATIENT_PAGE_CASE_HEADER) ?? null,
      keyBox: c.req.header(PATIENT_PAGE_KEY_BOX_HEADER) ?? null,
      adopt: c.req.header(PATIENT_PAGE_ADOPT_HEADER) === '1',
    });
    const body: UpdatePatientPageResponse = { page };
    return c.json(body);
  });

  // The chat link preview of one page (CLAUDE.md rule 7, the eighth stated exception): readable words and a card picture that a chat app may show when the link is pasted into a chat. The device builds them.
  const previewLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 60 });
  app.put('/patient-pages/:id/preview', rateLimitMiddleware(previewLimiter, now, byUser('patient-page-preview')), async (c) => {
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id)) throw new ApiError(404, 'page_gone', 'This page is no longer available.');
    const body = await parseJsonBody(c, chatPreviewBodySchema);
    return c.json({ ok: true, ...(await putChatPreview({ db, storage }, 'patient', getAuth(c).userId, id, body, now())) });
  });
  app.delete('/patient-pages/:id/preview', rateLimitMiddleware(previewLimiter, now, byUser('patient-page-preview')), async (c) => {
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id) || !(await deleteChatPreview({ db, storage }, 'patient', getAuth(c).userId, id, now()))) throw new ApiError(404, 'page_gone', 'This page is no longer available.');
    return c.json({ ok: true });
  });

  app.get('/patient-pages', rateLimitMiddleware(listLimiter, now, byUser('patient-page-list')), async (c) => {
    const body: ListPatientPagesResponse = await listPatientPages({ db, storage }, getAuth(c).userId, now());
    return c.json(body);
  });

  // Registered before any `/patient-pages/:id` route could swallow it. 404 `page_none` = this case has no page (or the reference is not a UUID).
  app.get('/patient-pages/case/:ref', rateLimitMiddleware(caseLimiter, now, byUser('patient-page-case')), async (c) => {
    const found = await getPatientPageForCase({ db, storage }, getAuth(c).userId, c.req.param('ref'), now());
    if (!found) return sendError(c, 404, 'page_none', 'This case has no patient page.');
    return c.json(found);
  });

  // The patient engine (reminders, check-ins, phone notifications, review buttons, feedback details, portfolio rating) is free for a few cases and Pro after that: where this dentist stands.
  app.get('/patient-pages/engine/status', rateLimitMiddleware(insightsLimiter, now, byUser('patient-page-engine')), async (c) => c.json(await getEngineStatus(db, getAuth(c).userId, now())));

  // This page used the engine (idempotent). 402 `patient_engine_locked` when the free cases are used and the dentist is not on Pro; not their page: 404 `page_gone`.
  app.post('/patient-pages/:id/engine', rateLimitMiddleware(updateLimiter, now, byUser('patient-page-engine-claim')), async (c) => {
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id)) return sendError(c, 404, 'page_gone', 'This page is no longer available.');
    const body: PatientEngineClaimResponse = { ok: true, ...(await claimEngine(db, getAuth(c).userId, id, now())) };
    return c.json(body);
  });

  // Review invitations opened across all pages since the start of the month (the app passes it): Pro gets numbers, everyone else `pro: false`.
  app.get('/patient-pages/insights/summary', rateLimitMiddleware(insightsLimiter, now, byUser('patient-page-insights')), async (c) => {
    const raw = Number(c.req.query('since'));
    const since = Number.isFinite(raw) && raw >= 0 && raw <= now() ? Math.floor(raw) : now() - 31 * 86_400_000;
    return c.json(await patientReviewSummary(db, getAuth(c).userId, since, now()));
  });

  // The numbers of one page: everyone gets the basics, Pro gets the details (services/patientVisits.ts). Not their page: 404 `page_gone`.
  app.get('/patient-pages/:id/insights', rateLimitMiddleware(insightsLimiter, now, byUser('patient-page-insights')), async (c) => {
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id)) return sendError(c, 404, 'page_gone', 'This page is no longer available.');
    return c.json(await patientPageInsights(db, getAuth(c).userId, id, now()));
  });

  // Idempotent: a page that is already stopped (or gone) answers 200 too, so a retry is safe. Only an id that cannot be a page id is a 404.
  app.delete('/patient-pages/:id', rateLimitMiddleware(stopLimiter, now, byUser('patient-page-stop')), async (c) => {
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id)) return sendError(c, 404, 'page_gone', 'This page is no longer available.');
    await stopPatientPage({ db, storage }, getAuth(c).userId, id, now());
    return c.json({ ok: true });
  });

  // "Send news to my patient's phone": at most one a week per page (429 `notify_too_soon` with `retryAt`). Not their page, unknown or dead: 404 `page_gone`.
  app.post('/patient-pages/:id/notify', rateLimitMiddleware(notifyLimiter, now, byUser('patient-page-notify')), async (c) => {
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id)) return sendError(c, 404, 'page_gone', 'This page is no longer available.');
    // The body is optional (older apps send none): only a hint of the KIND of reminder, never anything about the patient.
    const hint = (await c.req.text()).trim() === '' ? {} : await parseJsonBody(c, patientNotifyBodySchema);
    const body: PatientNotifyResponse = await notifyPatientPage(deps, getAuth(c).userId, id, hint.kind ?? 'reminder');
    return c.json(body);
  });

  return app;
}
