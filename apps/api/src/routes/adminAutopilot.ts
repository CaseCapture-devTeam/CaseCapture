import { Hono } from 'hono';
import { autopilotPatchSchema, messagingSettingsSchema } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { parseJsonBody } from '../lib/validate.js';
import { auditCtx } from '../services/audit.js';
import { listAutopilot, updateAutopilotRule, updateMessagingSettings } from '../services/autopilot.js';
import { MemoryCache, type JsonCache } from '../services/cache.js';

/**
 * Owner Console "Autopilot": the standing rules and the limits on how often one dentist gets a new message. Everything needs
 * `messaging.send`; the gift part of a rule (credits, monthly cap, switching on a rule that gives a gift) needs the owner role (checked in the service).
 */
export function createAdminAutopilotRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now } = deps;
  const cache: JsonCache = deps.cache ?? new MemoryCache(now);
  const perm = requirePermission(deps.config, db, 'messaging.send');
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());
  const actorOf = (c: Parameters<typeof getStaff>[0]) => ({ id: getStaff(c).userId, role: getStaff(c).role });

  app.get('/admin/autopilot', perm, async (c) => c.json(await listAutopilot(db, now())));

  // The frequency limits (registered before "/:key" so "settings" is never read as a rule name).
  app.put('/admin/autopilot/settings', perm, async (c) => {
    const input = await parseJsonBody(c, messagingSettingsSchema);
    return c.json({ settings: await updateMessagingSettings(db, ctxOf(c), input) });
  });

  app.patch('/admin/autopilot/:key', perm, async (c) => {
    const patch = await parseJsonBody(c, autopilotPatchSchema);
    return c.json({ rule: await updateAutopilotRule(db, cache, ctxOf(c), actorOf(c), c.req.param('key'), patch) });
  });

  return app;
}
