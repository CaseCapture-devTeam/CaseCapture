import { Hono } from 'hono';
import type { AdminPortfoliosResponse } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { auditCtx } from '../services/audit.js';
import { allowPortfolio, dismissPortfolioReports, listAdminPortfolios, takeDownPortfolio } from '../services/adminPortfolios.js';
import { uuidParam } from './adminHelpers.js';

/** Owner Console: the public portfolios. Listing needs `users.contact` (it shows dentists' public pages and reports), the actions need `users.edit` (like the other things staff do to a dentist's account). */
export function createAdminPortfolioRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now } = deps;
  const perm = (p: Parameters<typeof requirePermission>[2]) => requirePermission(deps.config, db, p);
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());

  app.get('/admin/portfolios', perm('users.contact'), async (c) => c.json({ items: await listAdminPortfolios(db) } satisfies AdminPortfoliosResponse));

  app.post('/admin/portfolios/:userId/take-down', perm('users.edit'), async (c) => {
    await takeDownPortfolio(db, ctxOf(c), uuidParam(c, 'userId', 'Portfolio'));
    return c.json({ ok: true });
  });

  app.post('/admin/portfolios/:userId/allow', perm('users.edit'), async (c) => {
    await allowPortfolio(db, ctxOf(c), uuidParam(c, 'userId', 'Portfolio'));
    return c.json({ ok: true });
  });

  app.post('/admin/portfolios/:userId/dismiss-reports', perm('users.edit'), async (c) => {
    await dismissPortfolioReports(db, ctxOf(c), uuidParam(c, 'userId', 'Portfolio'));
    return c.json({ ok: true });
  });

  return app;
}
