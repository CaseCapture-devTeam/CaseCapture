import { Hono } from 'hono';
import { hostingPricesPutSchema, usageDentistDetailQuerySchema, usageDentistsQuerySchema, usageSummaryQuerySchema } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { ApiError } from '../lib/errors.js';
import { parseJsonBody } from '../lib/validate.js';
import { auditCtx } from '../services/audit.js';
import { sorterOverview } from '../services/sorter.js';
import { getHostingPrices, getUsageDentist, getUsageDentists, getUsageSummary, putHostingPrices } from '../services/adminUsage.js';
import { parseQuery, uuidParam } from './adminHelpers.js';

/**
 * "Usage & hosting" of the Owner Console: what each dentist costs us (see services/meter.ts) and the price list that turns the numbers into money.
 * Reading needs `usage.view` (the owner, the developer and, if the owner ticks it, any other role); changing the price list stays OWNER ONLY: it needs `team.manage`, the
 * permission only the owner role can ever hold (the roles editor refuses to give it to anyone else). Each read is one database call.
 */
export function createAdminUsageRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now } = deps;
  const viewer = requirePermission(deps.config, db, 'usage.view');
  const ownerOnly = requirePermission(deps.config, db, 'team.manage');

  app.get('/admin/usage/summary', viewer, async (c) => {
    const { days } = parseQuery(c, usageSummaryQuerySchema);
    return c.json(await getUsageSummary(db, now(), days));
  });

  app.get('/admin/usage/dentists', viewer, async (c) => {
    const { days, sort, limit } = parseQuery(c, usageDentistsQuerySchema);
    return c.json(await getUsageDentists(db, now(), days, sort, limit));
  });

  app.get('/admin/usage/dentist/:id', viewer, async (c) => {
    const id = uuidParam(c, 'id', 'Dentist');
    const { days } = parseQuery(c, usageDentistDetailQuerySchema);
    const detail = await getUsageDentist(db, now(), days, id);
    if (!detail) throw new ApiError(404, 'not_found', 'Dentist not found.');
    return c.json(detail);
  });

  // The shared photo sorter: examples collected, the model's version and how well it does on examples it was not built from. One database call.
  app.get('/admin/usage/sorter', viewer, async (c) => c.json(await sorterOverview(db, now())));

  // The page turns the numbers into money with this list, so whoever may read the page may read the list; only the owner changes it.
  app.get('/admin/usage/prices', viewer, async (c) => c.json(await getHostingPrices(db)));

  app.put('/admin/usage/prices', ownerOnly, async (c) => {
    const prices = await parseJsonBody(c, hostingPricesPutSchema);
    return c.json(await putHostingPrices(db, auditCtx(c, getStaff(c).userId, now()), prices));
  });

  return app;
}
