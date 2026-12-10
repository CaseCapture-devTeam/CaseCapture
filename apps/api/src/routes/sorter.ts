import { Hono } from 'hono';
import { SORTER_MODEL_CACHE_SECONDS, postSorterExamplesSchema, type PostSorterExamplesAnswer } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { errorText } from '../db/atomic.js';
import { ApiError } from '../lib/errors.js';
import { getAuth, requireAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { parseJsonBody } from '../lib/validate.js';
import { ingestSorterExamples, readSorterModel } from '../services/sorter.js';

/** A body of at most 25 examples of about 150 bytes each: a few KB. */
export const SORTER_BODY_MAX = 16 * 1024;
/** Sends per account per hour (a dentist sorts a handful of photos in a sitting; a send carries up to 25 examples). */
export const SORTER_SENDS_PER_HOUR = 60;

/**
 * THE SHARED PHOTO SORTER.
 *  - `POST /v1/sorter/examples` (signed in): a device hands in what the dentist's sorting taught the sorter: a numeric fingerprint of a photo, its kind, the specialty id and whether the sorter was
 *    right or corrected. The schema is STRICT: any other field (a file name, a case id, a note, a date) is refused with 422, never ignored. Rate limited, and capped per account per day.
 *  - `GET /v1/sorter/model` (public, cached): the shared model, a few prototype fingerprints per kind. Nothing in it is about a person.
 */
export function createSorterRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now } = deps;
  const limiter = createRateLimiter({ windowMs: 60 * 60_000, max: SORTER_SENDS_PER_HOUR });

  app.use('/sorter/examples', requireAuth(config, db));
  app.use('/sorter/examples', rateLimitMiddleware(limiter, now, (c) => `sorter:${getAuth(c).userId}`));

  app.post('/sorter/examples', async (c) => {
    const { userId } = getAuth(c);
    const body = await parseJsonBody(c, postSorterExamplesSchema);
    try {
      const answer: PostSorterExamplesAnswer = await ingestSorterExamples(db, userId, body, now());
      c.header('Cache-Control', 'no-store');
      return c.json(answer);
    } catch (err) {
      // The account was deleted while the device still held a pass: the same answer as any other call.
      if (errorText(err).includes('FOREIGN KEY')) throw new ApiError(401, 'unauthorized', 'Account no longer exists.');
      throw err;
    }
  });

  app.get('/sorter/model', async (c) => {
    const model = await readSorterModel(db);
    c.header('Cache-Control', `public, max-age=${SORTER_MODEL_CACHE_SECONDS}`);
    return c.json(model);
  });

  return app;
}
