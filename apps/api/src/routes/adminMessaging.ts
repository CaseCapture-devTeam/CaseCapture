import { Hono } from 'hono';
import {
  campaignCreateSchema,
  campaignListQuerySchema,
  campaignPatchSchema,
  emailCampaignCreateSchema,
  emailCampaignPatchSchema,
  segmentCreateSchema,
  segmentPatchSchema,
  segmentPreviewSchema,
  type CampaignResponse,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { parseJsonBody } from '../lib/validate.js';
import { auditCtx } from '../services/audit.js';
import { MemoryCache, type JsonCache } from '../services/cache.js';
import { campaignKindOf, changeCampaignStatus, createCampaign, duplicateCampaign, getCampaign, listCampaigns, updateCampaign } from '../services/campaigns.js';
import { createSegment, deleteSegment, listSegments, previewSegment, updateSegment } from '../services/segments.js';
import { parseQuery, uuidParam } from './adminHelpers.js';

/**
 * Owner Console "Messaging": segments and campaigns. Everything needs `messaging.send`; creating, editing or activating a GIFT
 * campaign needs the owner role on top (checked in the service, where the money decision is made).
 */
export function createAdminMessagingRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now } = deps;
  const cache: JsonCache = deps.cache ?? new MemoryCache(now);
  const perm = requirePermission(deps.config, db, 'messaging.send');
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());
  const actorOf = (c: Parameters<typeof getStaff>[0]) => ({ id: getStaff(c).userId, role: getStaff(c).role });

  // ---- segments
  app.get('/admin/segments', perm, async (c) => c.json(await listSegments(db, cache, now())));

  // A rule (or a built-in group / saved segment) -> how many dentists, and the first names. Saves nothing.
  app.post('/admin/segments/preview', perm, async (c) => {
    const input = await parseJsonBody(c, segmentPreviewSchema);
    return c.json(await previewSegment(db, input, now()));
  });

  app.post('/admin/segments', perm, async (c) => {
    const input = await parseJsonBody(c, segmentCreateSchema);
    return c.json({ segment: await createSegment(db, cache, ctxOf(c), input) }, 201);
  });

  app.patch('/admin/segments/:id', perm, async (c) => {
    const id = uuidParam(c, 'id', 'Segment');
    const patch = await parseJsonBody(c, segmentPatchSchema);
    return c.json({ segment: await updateSegment(db, cache, ctxOf(c), id, patch) });
  });

  app.delete('/admin/segments/:id', perm, async (c) => {
    await deleteSegment(db, cache, ctxOf(c), uuidParam(c, 'id', 'Segment'));
    return c.json({ ok: true });
  });

  // ---- campaigns
  app.get('/admin/campaigns', perm, async (c) => c.json(await listCampaigns(db, parseQuery(c, campaignListQuerySchema))));

  app.get('/admin/campaigns/:id', perm, async (c) => c.json({ campaign: await getCampaign(db, uuidParam(c, 'id', 'Campaign')) } satisfies CampaignResponse));

  app.post('/admin/campaigns', perm, async (c) => {
    // Email has its own message shape: the request is checked against the schema of the kind it names.
    const peek = (await c.req.json().catch(() => null)) as { kind?: unknown } | null;
    const input = peek?.kind === 'email' ? await parseJsonBody(c, emailCampaignCreateSchema) : await parseJsonBody(c, campaignCreateSchema);
    return c.json({ campaign: await createCampaign(db, cache, ctxOf(c), actorOf(c), input) } satisfies CampaignResponse, 201);
  });

  app.patch('/admin/campaigns/:id', perm, async (c) => {
    const id = uuidParam(c, 'id', 'Campaign');
    const kind = await campaignKindOf(db, id);
    const patch = kind === 'email' ? await parseJsonBody(c, emailCampaignPatchSchema) : await parseJsonBody(c, campaignPatchSchema);
    return c.json({ campaign: await updateCampaign(db, cache, ctxOf(c), actorOf(c), id, patch) } satisfies CampaignResponse);
  });

  for (const action of ['activate', 'pause', 'end'] as const) {
    app.post(`/admin/campaigns/:id/${action}`, perm, async (c) =>
      c.json({ campaign: await changeCampaignStatus(db, cache, ctxOf(c), actorOf(c), uuidParam(c, 'id', 'Campaign'), action) } satisfies CampaignResponse),
    );
  }

  app.post('/admin/campaigns/:id/duplicate', perm, async (c) =>
    c.json({ campaign: await duplicateCampaign(db, cache, ctxOf(c), actorOf(c), uuidParam(c, 'id', 'Campaign')) } satisfies CampaignResponse, 201),
  );

  return app;
}
