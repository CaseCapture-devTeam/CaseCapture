import { Hono, type MiddlewareHandler } from 'hono';
import { whatsappContactSchema, whatsappListQuerySchema, whatsappTemplateSchema } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { sendError } from '../lib/errors.js';
import { parseJsonBody } from '../lib/validate.js';
import { auditCtx } from '../services/audit.js';
import { getWhatsappList, markContacted, saveWhatsappTemplate } from '../services/whatsapp.js';
import { parseQuery, uuidParam } from './adminHelpers.js';

/**
 * WhatsApp outreach lists. They show dentists' names AND phone numbers, so they need `messaging.send` (the feature) and `users.view`
 * (the permission that already lets someone see phone numbers on the Users page): both, or nothing. No CSV, no sending: staff tap each button.
 */
export function createAdminWhatsappRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now, config } = deps;
  const perm = requirePermission(config, db, 'messaging.send');
  const canSeePhones: MiddlewareHandler = async (c, next) => {
    if (!getStaff(c).permissions.includes('users.view')) return sendError(c, 403, 'forbidden', 'You need permission to see dentists and their phone numbers.');
    await next();
  };
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());

  app.get('/admin/whatsapp/list', perm, canSeePhones, async (c) => c.json(await getWhatsappList(db, { appUrl: config.APP_URL }, parseQuery(c, whatsappListQuerySchema), now())));

  app.put('/admin/whatsapp/lists/:segmentId/template', perm, canSeePhones, async (c) => {
    const segmentId = uuidParam(c, 'segmentId', 'Segment');
    const input = await parseJsonBody(c, whatsappTemplateSchema);
    return c.json({ template: await saveWhatsappTemplate(db, ctxOf(c), segmentId, input) });
  });

  app.post('/admin/whatsapp/lists/:segmentId/contacted', perm, canSeePhones, async (c) => {
    const segmentId = uuidParam(c, 'segmentId', 'Segment');
    const { userId } = await parseJsonBody(c, whatsappContactSchema);
    return c.json(await markContacted(db, ctxOf(c), segmentId, userId));
  });

  return app;
}
