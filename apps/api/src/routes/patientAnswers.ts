import { Hono } from 'hono';
import { patientAnswersHandledBodySchema, type PatientAnswersResponse } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getAuth, requireAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { parseJsonBody } from '../lib/validate.js';
import { listPatientAnswers, markPatientAnswersHandled } from '../services/patientRetention.js';

/**
 * The dentist's side of the patients' answers (see services/patientRetention.ts): the locked boxes their devices fetch and open, and the "handled" marks.
 *
 *   GET  /patient-answers          the caller's answers, newest first (at most 200, none older than 180 days)
 *   POST /patient-answers/handled  mark up to 100 of the caller's answers handled (or not); other people's rows never change
 *
 * Every answer is `private, no-store`. One database call each.
 */
export function createPatientAnswerRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now } = deps;
  const listLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  const writeLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  const byUser = (name: string) => (c: Parameters<typeof getAuth>[0]) => `${name}:${getAuth(c).userId}`;

  for (const path of ['/patient-answers', '/patient-answers/*']) {
    app.use(path, async (c, next) => {
      c.header('Cache-Control', 'private, no-store');
      await next();
    });
    app.use(path, requireAuth(config, db));
  }

  app.get('/patient-answers', rateLimitMiddleware(listLimiter, now, byUser('patient-answers-list')), async (c) => {
    const body: PatientAnswersResponse = await listPatientAnswers(db, getAuth(c).userId, now());
    return c.json(body);
  });

  app.post('/patient-answers/handled', rateLimitMiddleware(writeLimiter, now, byUser('patient-answers-handled')), async (c) => {
    const body = await parseJsonBody(c, patientAnswersHandledBodySchema);
    await markPatientAnswersHandled(db, getAuth(c).userId, body.ids, body.handled, now());
    return c.json({ ok: true as const });
  });

  return app;
}
