import { Hono } from 'hono';
import { z } from 'zod';
import { PAYMENT_KINDS, PAYMENT_METHODS, PAYMENT_STATUSES, SUBSCRIPTION_STATUSES, bulkApproveSchema, cancelSubscriptionSchema, rejectRequestSchema, type AdminMeResponse } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { capsOf, scrubAuditRow } from '../lib/staffView.js';
import { csvResponse, toCsv } from '../lib/csv.js';
import { UUID_RE } from '../lib/cursor.js';
import { ApiError } from '../lib/errors.js';
import { parseJsonBody } from '../lib/validate.js';
import { parseQuery, uuidParam } from './adminHelpers.js';
import { createAdminUserRoutes } from './adminUsers.js';
import { createAdminSettingsRoutes } from './adminSettings.js';
import { createAdminTeamRoutes } from './adminTeam.js';
import { createAdminContentRoutes } from './adminContent.js';
import { createAdminSupportRoutes } from './adminSupport.js';
import { createAdminInsightsRoutes } from './adminInsights.js';
import { createAdminMessagingRoutes } from './adminMessaging.js';
import { createAdminAutopilotRoutes } from './adminAutopilot.js';
import { createAdminEmailRoutes } from './adminEmail.js';
import { createAdminWhatsappRoutes } from './adminWhatsapp.js';
import { createAdminUsageRoutes } from './adminUsage.js';
import { createAdminFinanceRoutes } from './adminFinance.js';
import { createAdminMarketingRoutes } from './adminMarketing.js';
import { createAdminPortfolioRoutes } from './adminPortfolios.js';
import { createAdminIssueRoutes } from './adminIssues.js';
import { applyDueProposals } from '../services/financeProposals.js';
import { audit, auditCtx, listAudit } from '../services/audit.js';
import { getOverview } from '../services/adminOverview.js';
import { bulkApprove, cancelSubscription, listSubscriptions } from '../services/adminBilling.js';
import { approveRequest, listAdminRequests, rejectRequest } from '../services/billing.js';
import { undoAutoApproval } from '../services/rechargeUndo.js';
import { isTotpEnabled } from '../services/staffMfa.js';
import { findUserById } from '../services/users.js';

const CSV_MAX_ROWS = 5000;

const requestsQuerySchema = z.object({
  // Asking for the automatic ones (`auto`) without a status means every status: an automatically approved request is not pending any more.
  status: z.enum([...PAYMENT_STATUSES, 'all']).optional(),
  auto: z.enum(['approved', 'held', 'dry']).optional(),
  q: z.string().trim().max(100).optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  kind: z.enum(PAYMENT_KINDS).optional(),
  planCode: z
    .string()
    .max(40)
    .regex(/^[a-z0-9][a-z0-9_-]*$/)
    .optional(),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const subscriptionsQuerySchema = z.object({
  status: z.enum(SUBSCRIPTION_STATUSES).optional(),
  plan: z
    .string()
    .max(40)
    .regex(/^[a-z0-9][a-z0-9_-]*$/)
    .optional(),
  expiringWithinDays: z.coerce.number().int().min(1).max(3650).optional(),
  q: z.string().trim().max(100).optional(),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  format: z.enum(['json', 'csv']).optional(),
});

const date = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)))
  .transform((v) => new Date(v));

const auditQuerySchema = z.object({
  actor: z.uuid().optional(),
  action: z.string().max(80).optional(),
  targetType: z.string().max(40).optional(),
  targetId: z.string().max(80).optional(),
  from: date.optional(),
  to: date.optional(),
  cursor: z.string().min(1).max(300).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  format: z.enum(['json', 'csv']).optional(),
});

/**
 * The Owner Console API. Every route names the permission it needs; the role is re-read from the database on every
 * request (see requirePermission), so the screen hiding a button is never the only protection.
 */
export function createAdminRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now } = deps;
  const perm = (p?: Parameters<typeof requirePermission>[2]) => requirePermission(deps.config, db, p);
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());

  // Console answers hold accounts and money details: never let a browser or proxy keep a copy.
  app.use('/admin/*', async (c, next) => {
    await next();
    // Downloads (support pictures) set their own, equally strict, header.
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });

  // ---- who am I (any staff member)
  app.get('/admin/me', perm(), async (c) => {
    const staff = getStaff(c);
    const user = await findUserById(db, staff.userId);
    if (!user) throw new ApiError(404, 'not_found', 'User not found.');
    // The owner opening the console is one of the two moments a scheduled price change starts (the daily job is the other). It never makes this answer fail.
    if (staff.role === 'owner') {
      await applyDueProposals(deps, now(), { actorId: staff.userId, via: 'console' }).catch((err) => console.error('[finance] could not start a scheduled change:', err instanceof Error ? err.name : 'unknown error'));
    }
    const body: AdminMeResponse = {
      user: { id: user.id, name: user.name, email: user.email, phone: user.phone, role: staff.role },
      role: staff.role,
      permissions: staff.permissions,
      mfa: { enabled: await isTotpEnabled(db, user.id) },
    };
    return c.json(body);
  });

  // ---- overview
  app.get('/admin/overview', perm('overview.view'), async (c) => c.json(await getOverview(db, now())));

  // ---- payment requests
  app.get('/admin/payment-requests', perm('requests.view'), async (c) => {
    const query = parseQuery(c, requestsQuerySchema);
    return c.json(await listAdminRequests(db, { ...query, status: query.status ?? (query.auto ? 'all' : 'pending') }, now()));
  });

  // Approve up to 50 requests at once; each one runs in its own transaction and reports its own result.
  app.post('/admin/payment-requests/bulk-approve', perm('requests.decide'), async (c) => {
    const { ids } = await parseJsonBody(c, bulkApproveSchema);
    return c.json({ results: await bulkApprove(deps, ctxOf(c), ids) });
  });

  app.post('/admin/payment-requests/:id/approve', perm('requests.decide'), async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) throw new ApiError(404, 'not_found', 'Payment request not found.');
    return c.json({ request: await approveRequest(deps, ctxOf(c), id) });
  });

  // Take back an automatic approval while its undo window is open (credits come back when still unused). Both paths reach the same handler.
  const undoAuto = async (c: Parameters<typeof ctxOf>[0]) => {
    const id = c.req.param('id');
    if (!id || !UUID_RE.test(id)) throw new ApiError(404, 'not_found', 'Payment request not found.');
    return c.json({ request: await undoAutoApproval(deps, ctxOf(c), id) });
  };
  app.post('/admin/requests/:id/undo-auto', perm('requests.decide'), undoAuto);
  app.post('/admin/payment-requests/:id/undo-auto', perm('requests.decide'), undoAuto);

  app.post('/admin/payment-requests/:id/reject', perm('requests.decide'), async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) throw new ApiError(404, 'not_found', 'Payment request not found.');
    const { note } = await parseJsonBody(c, rejectRequestSchema);
    return c.json({ request: await rejectRequest(deps, ctxOf(c), id, note) });
  });

  // ---- subscriptions
  app.get('/admin/subscriptions', perm('subscriptions.view'), async (c) => {
    const { format, ...filter } = parseQuery(c, subscriptionsQuerySchema);
    if (format !== 'csv') return c.json(await listSubscriptions(db, filter, now()));

    const result = await listSubscriptions(db, { ...filter, cursor: undefined, limit: CSV_MAX_ROWS }, now(), CSV_MAX_ROWS);
    await audit(db, ctxOf(c), 'export.subscriptions', { type: 'export', id: 'subscriptions' }, null, null, { rows: result.items.length, filter });
    const headers = ['id', 'userName', 'userEmail', 'userPhone', 'plan', 'billing', 'status', 'startsAt', 'endsAt', 'daysLeft', 'pricePaidPiasters', 'extraDays', 'source', 'endedReason'];
    const rows = result.items.map((s) => [s.id, s.user.name, s.user.email, s.user.phone, s.planCode, s.billing, s.status, s.startsAt, s.endsAt, s.daysLeft, s.pricePaid, s.extraDays, s.source, s.endedReason]);
    return csvResponse(c, 'subscriptions.csv', toCsv(headers, rows));
  });

  app.post('/admin/subscriptions/:id/cancel', perm('subscriptions.edit'), async (c) => {
    const id = uuidParam(c, 'id', 'Subscription');
    const { reason } = await parseJsonBody(c, cancelSubscriptionSchema);
    return c.json({ subscription: await cancelSubscription(db, ctxOf(c), id, reason) });
  });

  // ---- audit log
  app.get('/admin/audit', perm('audit.view'), async (c) => {
    const { format, ...filter } = parseQuery(c, auditQuerySchema);
    // A role without `users.contact` (the Developer) reads the log with e-mail addresses masked, phone numbers and connection addresses left out.
    const caps = capsOf(getStaff(c).permissions);
    if (format !== 'csv') {
      const page = await listAudit(db, filter);
      return c.json({ ...page, items: page.items.map((r) => scrubAuditRow(r, caps)) });
    }

    const result = await listAudit(db, { ...filter, cursor: undefined, limit: CSV_MAX_ROWS }, CSV_MAX_ROWS);
    await audit(db, ctxOf(c), 'export.audit', { type: 'export', id: 'audit' }, null, null, { rows: result.items.length });
    const headers = ['id', 'createdAt', 'actorId', 'actorEmail', 'action', 'targetType', 'targetId', 'ip', 'userAgent', 'before', 'after', 'data'];
    const rows = result.items.map((r) => scrubAuditRow(r, caps)).map((r) => [r.id, r.createdAt, r.actor?.id, r.actor?.email, r.action, r.targetType, r.targetId, r.ip, r.userAgent, r.before, r.after, r.data]);
    return csvResponse(c, 'audit-log.csv', toCsv(headers, rows));
  });

  app.route('/', createAdminUserRoutes(deps));
  app.route('/', createAdminSettingsRoutes(deps));
  app.route('/', createAdminTeamRoutes(deps));
  app.route('/', createAdminContentRoutes(deps));
  app.route('/', createAdminSupportRoutes(deps));
  app.route('/', createAdminInsightsRoutes(deps));
  app.route('/', createAdminMessagingRoutes(deps));
  app.route('/', createAdminAutopilotRoutes(deps));
  app.route('/', createAdminEmailRoutes(deps));
  app.route('/', createAdminWhatsappRoutes(deps));
  app.route('/', createAdminUsageRoutes(deps));
  app.route('/', createAdminFinanceRoutes(deps));
  app.route('/', createAdminMarketingRoutes(deps));
  app.route('/', createAdminPortfolioRoutes(deps));
  app.route('/', createAdminIssueRoutes(deps));

  return app;
}
