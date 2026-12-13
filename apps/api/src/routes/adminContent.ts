import { Hono } from 'hono';
import { z } from 'zod';
import { asc, isNull } from 'drizzle-orm';
import { publishContentSchema, rollbackContentSchema, type ContentDraftResponse } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { ApiError } from '../lib/errors.js';
import { parseJsonBody } from '../lib/validate.js';
import { plans } from '../db/schema.js';
import { audit, auditCtx } from '../services/audit.js';
import {
  discardDraft,
  getDraftState,
  getEffectiveContent,
  getVersionDoc,
  listVersions,
  publishDraft,
  rollbackTo,
  saveDraft,
} from '../services/content.js';

/** Bodies of these two routes are `{ doc }` where doc is checked by the shared content validation, not by a route schema. */
const docEnvelope = z.strictObject({ doc: z.unknown().refine((v) => v !== undefined, 'doc_required') });

/**
 * Content (specialties, export design access, export defaults): draft -> publish -> rollback. Everything here needs the
 * `content.edit` permission (owner, manager and the "content" role). Every write is audited.
 */
export function createAdminContentRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now } = deps;
  const perm = requirePermission(deps.config, db, 'content.edit');
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());

  // The draft (saved draft, else the published content, else the built-in content).
  app.get('/admin/content/draft', perm, async (c) => c.json(await getDraftState(db)));

  app.put('/admin/content/draft', perm, async (c) => {
    const { doc } = await parseJsonBody(c, docEnvelope);
    return c.json(await saveDraft(db, ctxOf(c), doc));
  });

  app.post('/admin/content/draft/discard', perm, async (c) => c.json(await discardDraft(db, ctxOf(c))));

  app.post('/admin/content/publish', perm, async (c) => {
    const { note } = await parseJsonBody(c, publishContentSchema);
    return c.json({ version: await publishDraft(db, ctxOf(c), note) }, 201);
  });

  app.get('/admin/content/versions', perm, async (c) => c.json({ versions: await listVersions(db) }));

  app.get('/admin/content/versions/:v', perm, async (c) => {
    const v = Number(c.req.param('v'));
    if (!Number.isInteger(v) || v < 1) throw new ApiError(404, 'not_found', 'Version not found.');
    return c.json({ doc: await getVersionDoc(db, v) });
  });

  app.post('/admin/content/rollback', perm, async (c) => {
    const { version, note } = await parseJsonBody(c, rollbackContentSchema);
    return c.json({ version: await rollbackTo(db, ctxOf(c), version, note) }, 201);
  });

  // Download the content as a JSON file (backup, or bulk editing then import). `source=published` gives what dentists have.
  app.get('/admin/content/export', perm, async (c) => {
    const source = c.req.query('source') === 'published' ? 'published' : 'draft';
    const state: Pick<ContentDraftResponse, 'doc'> =
      source === 'published' ? { doc: await getEffectiveContent(db) } : await getDraftState(db);
    await audit(db, ctxOf(c), 'content.exported', { type: 'content', id: source }, null, null, { version: state.doc.version });
    const suffix = source === 'published' ? `v${state.doc.version}` : 'draft';
    c.header('Content-Type', 'application/json; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="casecapture-content-${suffix}.json"`);
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(JSON.stringify(state.doc, null, 2));
  });

  // Import a file: it becomes the DRAFT (checked, not published). Review it, then publish.
  app.post('/admin/content/import', perm, async (c) => {
    const { doc } = await parseJsonBody(c, docEnvelope);
    return c.json(await saveDraft(db, ctxOf(c), doc, 'content.imported'));
  });

  // The plans the design-access matrix is built from (the content role has no "plans.edit", so it cannot use /admin/plans).
  app.get('/admin/content/plans', perm, async (c) => {
    const rows = await db
      .select({ code: plans.code, nameEn: plans.nameEn, nameAr: plans.nameAr, active: plans.active })
      .from(plans)
      .where(isNull(plans.removedAt))
      .orderBy(asc(plans.sort), asc(plans.code));
    return c.json({
      plans: [
        { code: 'trial', name: { en: 'Free trial', ar: 'التجربة المجانية' }, active: true },
        ...rows.map((r) => ({ code: r.code, name: { en: r.nameEn, ar: r.nameAr }, active: r.active })),
      ],
    });
  });

  return app;
}
