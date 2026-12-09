import { Hono } from 'hono';
import {
  PORTFOLIO_MAX_PICTURES,
  portfolioCaseBodySchema,
  portfolioCasePatchSchema,
  portfolioFeedbackBodySchema,
  portfolioHandleSchema,
  portfolioPageBodySchema,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { ApiError } from '../lib/errors.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { UUID_RE } from '../lib/cursor.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { parseJsonBody } from '../lib/validate.js';
import { addPortfolioCase, checkHandle, deletePortfolioPage, getMyPortfolio, patchPortfolioCase, removePortfolioCase, savePortfolioFeedback, savePortfolioPage, type UploadedPicture } from '../services/portfolio.js';

/**
 * The dentist's own public portfolio (see services/portfolio.ts). Every answer is `private, no-store`. A case is added with `multipart/form-data`: the part `meta`
 * is the JSON of `portfolioCaseBodySchema` (the consent is in it) and the parts `p0`, `p1` ... are the pictures in the order of `meta.pictures`. The public side is
 * `GET /v1/public/portfolio/:handle` in routes/public.ts.
 */
export function createPortfolioRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now, storage } = deps;
  const d = { db, storage };
  const readLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  const writeLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 60 });
  const addLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 30 });
  const byUser = (name: string) => (c: Parameters<typeof getAuth>[0]) => `${name}:${getAuth(c).userId}`;

  for (const path of ['/portfolio', '/portfolio/*']) {
    app.use(path, (c, next) => {
      c.header('Cache-Control', 'private, no-store');
      return next();
    });
    app.use(path, requireAuth(config, db));
  }

  app.get('/portfolio', rateLimitMiddleware(readLimiter, now, byUser('portfolio-read')), async (c) => c.json(await getMyPortfolio(d, getAuth(c).userId, now())));

  app.get('/portfolio/handle/:handle', rateLimitMiddleware(readLimiter, now, byUser('portfolio-handle')), async (c) => {
    const parsed = portfolioHandleSchema.safeParse(c.req.param('handle'));
    if (!parsed.success) return c.json({ ok: false, reason: parsed.error.issues[0]?.message.replace('handle_', '') ?? 'bad_characters' });
    return c.json(await checkHandle(d, getAuth(c).userId, parsed.data, now()));
  });

  app.put('/portfolio', rateLimitMiddleware(writeLimiter, now, byUser('portfolio-save')), async (c) => {
    const body = await parseJsonBody(c, portfolioPageBodySchema);
    return c.json({ page: await savePortfolioPage(d, getAuth(c).userId, body, now()) });
  });

  // "Show my patient rating": the switch, the overall rating the device worked out and the comments patients allowed (see services/portfolio.ts).
  app.put('/portfolio/feedback', rateLimitMiddleware(writeLimiter, now, byUser('portfolio-feedback')), async (c) => {
    const body = await parseJsonBody(c, portfolioFeedbackBodySchema);
    return c.json({ page: await savePortfolioFeedback(d, getAuth(c).userId, body, now()) });
  });

  app.delete('/portfolio', rateLimitMiddleware(writeLimiter, now, byUser('portfolio-delete')), async (c) => {
    await deletePortfolioPage(d, getAuth(c).userId, now());
    return c.json({ ok: true });
  });

  app.post('/portfolio/cases', rateLimitMiddleware(addLimiter, now, byUser('portfolio-add')), async (c) => {
    if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('multipart/form-data')) throw new ApiError(415, 'unsupported_media_type', 'Send the case as multipart/form-data.');
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      throw new ApiError(422, 'invalid_form', 'The request could not be read.');
    }
    const metaRaw = form.get('meta');
    let parsedMeta: unknown;
    try {
      parsedMeta = JSON.parse(typeof metaRaw === 'string' ? metaRaw : '');
    } catch {
      throw new ApiError(422, 'invalid_json', 'The case must be valid JSON.');
    }
    const parsed = portfolioCaseBodySchema.safeParse(parsedMeta);
    if (!parsed.success) {
      const fields = parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.message }));
      // The consent has its own plain answer: nothing is stored without it.
      if (fields.some((f) => f.path === 'consent')) throw new ApiError(422, 'consent_required', 'The patient\'s agreement is required.', fields);
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', fields);
    }
    const pictures: UploadedPicture[] = [];
    for (let i = 0; i < PORTFOLIO_MAX_PICTURES; i++) {
      const part = form.get(`p${i}`);
      if (part && typeof part !== 'string') pictures.push({ bytes: new Uint8Array(await (part as File).arrayBuffer()) });
    }
    return c.json({ case: await addPortfolioCase(d, getAuth(c).userId, parsed.data, pictures, now()) }, 201);
  });

  const caseId = (raw: string): string => {
    if (!UUID_RE.test(raw)) throw new ApiError(404, 'portfolio_gone', 'This case is not on your page.');
    return raw;
  };

  app.patch('/portfolio/cases/:id', rateLimitMiddleware(writeLimiter, now, byUser('portfolio-patch')), async (c) => {
    const id = caseId(c.req.param('id'));
    const body = await parseJsonBody(c, portfolioCasePatchSchema);
    await patchPortfolioCase(d, getAuth(c).userId, id, body, now());
    return c.json(await getMyPortfolio(d, getAuth(c).userId, now()));
  });

  app.delete('/portfolio/cases/:id', rateLimitMiddleware(writeLimiter, now, byUser('portfolio-remove')), async (c) => {
    await removePortfolioCase(d, getAuth(c).userId, caseId(c.req.param('id')), now());
    return c.json({ ok: true });
  });

  return app;
}
