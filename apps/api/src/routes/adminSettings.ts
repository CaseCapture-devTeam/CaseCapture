import { Hono } from 'hono';
import { every } from 'hono/combine';
import type { MiddlewareHandler } from 'hono';
import type { ZodType } from 'zod';
import {
  SETTINGS_GROUPS,
  engagementSettingsPutSchema,
  globalFeaturesPutSchema,
  orderSchema,
  paymentsAutoSettingsSchema,
  packCreateSchema,
  packPatchSchema,
  planCreateSchema,
  planPatchSchema,
  paymentsSettingsPutSchema,
  rulesSettingsPutSchema,
  settingsGroupSchemas,
  type SettingsFeaturesOnlyResponse,
  type SettingsGroup,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { ApiError, sendError } from '../lib/errors.js';
import { UUID_RE } from '../lib/cursor.js';
import { parseJsonBody } from '../lib/validate.js';
import { auditCtx } from '../services/audit.js';
import { createPack, createPlan, removePack, removePlan, listPacksAdmin, listPlansAdmin, patchPack, patchPlan, reorderPacks, reorderPlans, setPackActive, setPlanActive } from '../services/adminCatalog.js';
import { updateSettingsGroup } from '../services/adminSettings.js';
import { getSettingsResponse } from '../services/consoleSettings.js';
import { getPaymentsAuto, savePaymentsAuto } from '../services/rechargeAuto.js';
import { rereadRequest } from '../services/rechargeReread.js';
import { readerHealth } from '../services/receiptReads.js';
import { QR_MAX_BYTES, checkQrImage, replaceQrImage } from '../services/qr.js';

const isGroup = (value: string): value is SettingsGroup => (SETTINGS_GROUPS as readonly string[]).includes(value);

/** Settings (payments with QR upload, trial, rules, feature switches, registration, support, legal, maintenance) and plans/packs. */
export function createAdminSettingsRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now } = deps;
  const perm = (p: Parameters<typeof requirePermission>[2]) => requirePermission(deps.config, db, p);
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());

  // OWNER ONLY (like Finance): who may switch automatic approval on is not a role permission the owner can hand out. The role is read from the database on every request.
  const ownerOnly: MiddlewareHandler = every(requirePermission(deps.config, db), async (c, next) => {
    if (getStaff(c).role !== 'owner') return sendError(c, 403, 'forbidden', 'Only the owner can change how payments are approved.');
    await next();
  });

  // ---- recharge without typing: the owner's switches (Settings -> Payments). Registered before "/admin/settings/:group" so it can never be mistaken for a group.
  app.get('/admin/settings/payments-auto', ownerOnly, async (c) => c.json(await getPaymentsAuto(db)));
  app.put('/admin/settings/payments-auto', ownerOnly, async (c) => {
    // A key we do not know is refused. A key that is missing KEEPS its stored value (an older console tab that does not know a newer switch must not reset it).
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new ApiError(422, 'invalid_json', 'The request body must be valid JSON.');
    }
    const provided = typeof body === 'object' && body !== null && !Array.isArray(body) ? Object.keys(body) : [];
    const parsed = paymentsAutoSettingsSchema.strict().safeParse(body);
    if (!parsed.success) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.message })));
    return c.json(await savePaymentsAuto(deps, ctxOf(c), parsed.data, provided));
  });

  // ---- the AI reader of payment screenshots (owner only: it costs money)
  // How it has been doing: reads, success rate, typical seconds, failures by reason, spend today against the daily cap.
  app.get('/admin/payments/reader-health', ownerOnly, async (c) => {
    const days = Math.min(90, Math.max(1, Math.trunc(Number(c.req.query('days') ?? '7')) || 7));
    return c.json(await readerHealth(deps, days));
  });
  // Read the stored picture of a PENDING request again. Never approves: the owner sees the new answer and decides.
  app.post('/admin/payment-requests/:id/reread', ownerOnly, async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) throw new ApiError(404, 'not_found', 'Payment request not found.');
    return c.json(await rereadRequest(deps, ctxOf(c), id));
  });

  // ---- settings
  // The whole settings need `settings.view`; a role that only has `settings.features` (the Developer) gets the feature switches alone, read-only, and nothing else.
  app.get('/admin/settings', requirePermission(deps.config, db), async (c) => {
    const { permissions } = getStaff(c);
    if (permissions.includes('settings.view')) return c.json(await getSettingsResponse(db));
    if (permissions.includes('settings.features')) {
      const { features } = await getSettingsResponse(db);
      return c.json({ restricted: true, features } satisfies SettingsFeaturesOnlyResponse);
    }
    return sendError(c, 403, 'forbidden', 'You do not have permission to do this.');
  });

  // Registered before "/admin/settings/:group" so "payments/qr" (two segments) can never be mistaken for a group.
  app.post('/admin/settings/payments/qr', perm('settings.edit'), async (c) => {
    if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('multipart/form-data')) {
      throw new ApiError(415, 'multipart_required', 'Send the image as multipart/form-data in a field named "file".');
    }
    let form: Record<string, string | File>;
    try {
      form = (await c.req.parseBody()) as Record<string, string | File>;
    } catch {
      throw new ApiError(422, 'invalid_form', 'The form could not be read.');
    }
    const file = form.file;
    if (!(file instanceof File)) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'file', code: 'file_required' }]);
    if (file.size > QR_MAX_BYTES) throw new ApiError(413, 'file_too_large', 'The image must be 2 MB or smaller.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const checked = checkQrImage(bytes);
    if (!checked.ok) {
      if (checked.reason === 'too_large') throw new ApiError(413, 'file_too_large', 'The image must be 2 MB or smaller.');
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'file', code: checked.reason === 'empty' ? 'file_required' : 'file_type_invalid' }]);
    }
    const saved = await replaceQrImage(deps, ctxOf(c), { bytes, mime: checked.mime, sha256: checked.sha256 });
    return c.json({ fileId: saved.fileId, url: saved.url, settings: (await getSettingsResponse(db)).payments }, 201);
  });

  app.put('/admin/settings/:group', perm('settings.edit'), async (c) => {
    const group = c.req.param('group');
    if (!isGroup(group)) throw new ApiError(404, 'not_found', 'Settings group not found.');
    // Some groups also accept a body without the keys added later (an older console tab does not know them): the stored values are kept (see prepareSettingsWrite).
    // engagement: `streak` / `weeklyGoal`; rules: `pulseEveryMs` / `patientPagesMax`; features: `journey` / `patientPage` / `teams` / `cycle`; payments: `instapay.number`.
    const putSchema = group === 'engagement' ? engagementSettingsPutSchema : group === 'rules' ? rulesSettingsPutSchema : group === 'features' ? globalFeaturesPutSchema : group === 'payments' ? paymentsSettingsPutSchema : settingsGroupSchemas[group];
    const input = await parseJsonBody(c, putSchema as ZodType<unknown>);
    await updateSettingsGroup(deps, ctxOf(c), group, input);
    return c.json(await getSettingsResponse(db));
  });

  // ---- plans
  app.get('/admin/plans', perm('plans.edit'), async (c) => c.json({ plans: await listPlansAdmin(db, now()) }));
  app.post('/admin/plans', perm('plans.edit'), async (c) => c.json({ plan: await createPlan(db, ctxOf(c), await parseJsonBody(c, planCreateSchema)) }, 201));
  app.put('/admin/plans/order', perm('plans.edit'), async (c) => {
    const { codes } = await parseJsonBody(c, orderSchema);
    return c.json({ plans: await reorderPlans(db, ctxOf(c), codes) });
  });
  app.patch('/admin/plans/:code', perm('plans.edit'), async (c) => c.json({ plan: await patchPlan(db, ctxOf(c), c.req.param('code'), await parseJsonBody(c, planPatchSchema)) }));
  app.delete('/admin/plans/:code', perm('plans.edit'), async (c) => {
    await removePlan(db, ctxOf(c), c.req.param('code'));
    return c.json({ ok: true });
  });
  app.post('/admin/plans/:code/archive', perm('plans.edit'), async (c) => c.json({ plan: await setPlanActive(db, ctxOf(c), c.req.param('code'), false) }));
  app.post('/admin/plans/:code/restore', perm('plans.edit'), async (c) => c.json({ plan: await setPlanActive(db, ctxOf(c), c.req.param('code'), true) }));

  // ---- extra-case packs
  app.get('/admin/packs', perm('plans.edit'), async (c) => c.json({ packs: await listPacksAdmin(db) }));
  app.post('/admin/packs', perm('plans.edit'), async (c) => c.json({ pack: await createPack(db, ctxOf(c), await parseJsonBody(c, packCreateSchema)) }, 201));
  app.put('/admin/packs/order', perm('plans.edit'), async (c) => {
    const { codes } = await parseJsonBody(c, orderSchema);
    return c.json({ packs: await reorderPacks(db, ctxOf(c), codes) });
  });
  app.patch('/admin/packs/:code', perm('plans.edit'), async (c) => c.json({ pack: await patchPack(db, ctxOf(c), c.req.param('code'), await parseJsonBody(c, packPatchSchema)) }));
  app.delete('/admin/packs/:code', perm('plans.edit'), async (c) => {
    await removePack(db, ctxOf(c), c.req.param('code'));
    return c.json({ ok: true });
  });
  app.post('/admin/packs/:code/archive', perm('plans.edit'), async (c) => c.json({ pack: await setPackActive(db, ctxOf(c), c.req.param('code'), false) }));
  app.post('/admin/packs/:code/restore', perm('plans.edit'), async (c) => c.json({ pack: await setPackActive(db, ctxOf(c), c.req.param('code'), true) }));

  return app;
}
