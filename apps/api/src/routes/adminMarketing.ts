import { Hono } from 'hono';
import { every } from 'hono/combine';
import type { MiddlewareHandler } from 'hono';
import { isMarketingTaskId, marketingQuerySchema, marketingSettingsPutSchema, marketingTaskPutSchema } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { ApiError, sendError } from '../lib/errors.js';
import { parseJsonBody } from '../lib/validate.js';
import { auditCtx } from '../services/audit.js';
import { getMarketing } from '../services/adminMarketing.js';
import { putMarketingSettings, setTask } from '../services/marketingPlan.js';
import { parseQuery } from './adminHelpers.js';

/**
 * Owner Console "Marketing": one read of the growth numbers (accounts, payments, expenses, anonymous usage counters), the owner's ticks on the plan and his two settings.
 * OWNER ONLY, exactly like Finance: staff who pass `requirePermission` must also have the role `owner`, read from the database on every request. No permission is added to the roles editor.
 */
export function createAdminMarketingRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now } = deps;
  const ownerOnly: MiddlewareHandler = every(requirePermission(deps.config, db), async (c, next) => {
    if (getStaff(c).role !== 'owner') return sendError(c, 403, 'forbidden', 'Only the owner can open Marketing.');
    await next();
  });
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());

  app.get('/admin/marketing', ownerOnly, async (c) => c.json(await getMarketing(db, now(), getStaff(c).userId, parseQuery(c, marketingQuerySchema).months)));

  app.put('/admin/marketing/tasks/:id', ownerOnly, async (c) => {
    const id = c.req.param('id') ?? '';
    if (!isMarketingTaskId(id)) throw new ApiError(404, 'not_found', 'Task not found.');
    const { done } = await parseJsonBody(c, marketingTaskPutSchema);
    return c.json({ task: await setTask(db, ctxOf(c), getStaff(c).userId, id, done) });
  });

  app.put('/admin/marketing/settings', ownerOnly, async (c) => c.json({ settings: await putMarketingSettings(db, ctxOf(c), getStaff(c).userId, await parseJsonBody(c, marketingSettingsPutSchema)) }));

  return app;
}
