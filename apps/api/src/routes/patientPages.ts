import { Hono } from 'hono';
import { PATIENT_PAGE_CHARGE_HEADER, PATIENT_PAGE_ID_RE, type CreatePatientPageResponse, type ListPatientPagesResponse, type UpdatePatientPageResponse } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { ApiError, sendError } from '../lib/errors.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { createPatientPage, listPatientPages, stopPatientPage, updatePatientPage } from '../services/patientPages.js';

/**
 * The dentist's own patient pages (see services/patientPages.ts). The body of a POST or PUT is the ENCRYPTED page, raw (`application/octet-stream`):
 * the server never parses it and never learns anything about the patient or the case. Every answer, errors included, is `private, no-store`.
 * Creating a page needs proof that it was paid for: the header `X-Charge-For: <case UUID>` of a `POST /v1/charges` with `kind: 'patient_page'` (402
 * `patient_page_unpaid` without it). Updating and stopping need nothing. The public side (anyone with the link fetches the bytes) is `GET /v1/public/patient-page/:id` in routes/public.ts.
 */
export function createPatientPageRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now, storage } = deps;
  const createLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 20 });
  const updateLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 60 });
  const listLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  const stopLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 30 });
  const byUser = (name: string) => (c: Parameters<typeof getAuth>[0]) => `${name}:${getAuth(c).userId}`;

  const noStore = (c: Parameters<typeof getAuth>[0], next: () => Promise<void>) => {
    c.header('Cache-Control', 'private, no-store');
    return next();
  };
  for (const path of ['/patient-pages', '/patient-pages/*']) {
    app.use(path, noStore);
    app.use(path, requireAuth(config));
  }

  const isOctetStream = (contentType: string | undefined): boolean => (contentType ?? '').split(';')[0]!.trim().toLowerCase() === 'application/octet-stream';
  const wrongType = () => new ApiError(415, 'unsupported_media_type', 'The page must be sent as application/octet-stream.');

  app.post('/patient-pages', rateLimitMiddleware(createLimiter, now, byUser('patient-page-create')), async (c) => {
    if (!isOctetStream(c.req.header('content-type'))) throw wrongType();
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const page = await createPatientPage({ db, storage }, getAuth(c).userId, bytes, now(), c.req.header(PATIENT_PAGE_CHARGE_HEADER) ?? null);
    const body: CreatePatientPageResponse = { page };
    return c.json(body, 201);
  });

  app.put('/patient-pages/:id', rateLimitMiddleware(updateLimiter, now, byUser('patient-page-update')), async (c) => {
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id)) throw new ApiError(404, 'page_gone', 'This page is no longer available.');
    if (!isOctetStream(c.req.header('content-type'))) throw wrongType();
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const page = await updatePatientPage({ db, storage }, getAuth(c).userId, id, bytes, now());
    const body: UpdatePatientPageResponse = { page };
    return c.json(body);
  });

  app.get('/patient-pages', rateLimitMiddleware(listLimiter, now, byUser('patient-page-list')), async (c) => {
    const body: ListPatientPagesResponse = await listPatientPages({ db, storage }, getAuth(c).userId, now());
    return c.json(body);
  });

  // Idempotent: a page that is already stopped (or gone) answers 200 too, so a retry is safe. Only an id that cannot be a page id is a 404.
  app.delete('/patient-pages/:id', rateLimitMiddleware(stopLimiter, now, byUser('patient-page-stop')), async (c) => {
    const id = c.req.param('id');
    if (!PATIENT_PAGE_ID_RE.test(id)) return sendError(c, 404, 'page_gone', 'This page is no longer available.');
    await stopPatientPage({ db, storage }, getAuth(c).userId, id, now());
    return c.json({ ok: true });
  });

  return app;
}
