import { Hono } from 'hono';
import { z } from 'zod';
import { PAYMENT_STATUSES, rejectRequestSchema } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { ApiError } from '../lib/errors.js';
import { getAuth, requireAdmin } from '../lib/authMiddleware.js';
import { parseJsonBody } from '../lib/validate.js';
import { approveRequest, listAdminRequests, rejectRequest } from '../services/billing.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const listQuerySchema = z.object({
  status: z.enum([...PAYMENT_STATUSES, 'all']).default('pending'),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** Minimal admin API for reviewing payments. Every route requires an admin account (403 otherwise). */
export function createAdminRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  app.use('/admin/*', requireAdmin(deps.config, deps.db));

  app.get('/admin/payment-requests', async (c) => {
    const query = listQuerySchema.safeParse(c.req.query());
    if (!query.success) {
      throw new ApiError(
        422,
        'validation_failed',
        'Some query parameters are invalid.',
        query.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })),
      );
    }
    return c.json(await listAdminRequests(deps.db, query.data));
  });

  app.post('/admin/payment-requests/:id/approve', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) throw new ApiError(404, 'not_found', 'Payment request not found.');
    const request = await approveRequest(deps, getAuth(c).userId, id);
    return c.json({ request });
  });

  app.post('/admin/payment-requests/:id/reject', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) throw new ApiError(404, 'not_found', 'Payment request not found.');
    const { note } = await parseJsonBody(c, rejectRequestSchema);
    const request = await rejectRequest(deps, getAuth(c).userId, id, note);
    return c.json({ request });
  });

  return app;
}
