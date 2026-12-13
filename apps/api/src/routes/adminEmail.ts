import { Hono } from 'hono';
import { emailAudienceSchema, emailSettingsSchema, sendBatchSchema, type EmailStatsResponse } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { ApiError } from '../lib/errors.js';
import { parseJsonBody } from '../lib/validate.js';
import { auditCtx } from '../services/audit.js';
import { getCampaign } from '../services/campaigns.js';
import { getEmailStats, getEmailStatus, previewEmailAudience, sendEmailBatch, sendEmailTest, updateEmailSettings } from '../services/emailCampaigns.js';
import { uuidParam } from './adminHelpers.js';

/**
 * Owner Console "Messaging" > email campaigns: the settings and the global switch, the audience count, the numbers of one campaign,
 * the send loop (`send-batch`) and "send a test to me". Everything needs `messaging.send`; the SETTINGS (including the switch) can
 * only be changed by the owner (checked in the service). The campaign itself (create, edit, activate...) is in adminMessaging.ts.
 */
export function createAdminEmailRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now } = deps;
  const perm = requirePermission(deps.config, db, 'messaging.send');
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());
  const sendDeps = { db, mailer: deps.mailer, config: deps.config, now };

  app.get('/admin/email/status', perm, async (c) => c.json(await getEmailStatus(db, deps, { role: getStaff(c).role }, now())));

  app.put('/admin/email/settings', perm, async (c) => {
    const input = await parseJsonBody(c, emailSettingsSchema);
    const settings = await updateEmailSettings(db, ctxOf(c), { role: getStaff(c).role }, input);
    return c.json({ settings });
  });

  app.post('/admin/email/audience', perm, async (c) => {
    const input = await parseJsonBody(c, emailAudienceSchema);
    return c.json(await previewEmailAudience(db, input.segmentId, now()));
  });

  app.get('/admin/campaigns/:id/email-stats', perm, async (c) => {
    const campaign = await getCampaign(db, uuidParam(c, 'id', 'Campaign'));
    if (campaign.kind !== 'email') throw new ApiError(409, 'not_email', 'This is not an email campaign.');
    return c.json({ stats: await getEmailStats(db, { id: campaign.id, segmentId: campaign.segment?.id ?? null }, now()) } satisfies EmailStatsResponse);
  });

  app.post('/admin/campaigns/:id/send-batch', perm, async (c) => {
    const id = uuidParam(c, 'id', 'Campaign');
    // The body is optional ({} = send the next batch); { retryFailed: true } retries the failed ones.
    const body = await c.req.json().catch(() => ({}));
    const parsed = sendBatchSchema.safeParse(body ?? {});
    if (!parsed.success) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', parsed.error.issues.map((i) => ({ path: i.path.join('.'), code: i.message })));
    return c.json(await sendEmailBatch(sendDeps, ctxOf(c), id, { retryFailed: parsed.data.retryFailed === true }));
  });

  app.post('/admin/campaigns/:id/test-send', perm, async (c) => c.json(await sendEmailTest(sendDeps, ctxOf(c), uuidParam(c, 'id', 'Campaign'), getStaff(c).userId)));

  return app;
}
