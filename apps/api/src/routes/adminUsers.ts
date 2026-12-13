import { Hono } from 'hono';
import { z } from 'zod';
import {
  GOVERNORATES,
  SPECIALTY_ID_RE,
  STAFF_ROLES,
  bonusSchema,
  correctEmailSchema,
  deleteUserSchema,
  extendSchema,
  grantPlanSchema,
  noteSchema,
  REFERRAL_STATUSES,
  referralBlockSchema,
  whatsappBlockSchema,
  suspendSchema,
  trialLimitSchema,
  walletAdjustSchema,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { capsOf, scrubUserDetail, scrubUserRow } from '../lib/staffView.js';
import { csvResponse, toCsv } from '../lib/csv.js';
import { ApiError } from '../lib/errors.js';
import { parseJsonBody } from '../lib/validate.js';
import { parseQuery, uuidParam } from './adminHelpers.js';
import { UUID_RE } from '../lib/cursor.js';
import { audit, auditCtx } from '../services/audit.js';
import { getUserDetail, listUsers } from '../services/adminUsers.js';
import { getUserFeatures } from '../services/adminUserFeatures.js';
import { listAdminReferrals } from '../services/referrals.js';
import {
  addBonusCases,
  addNote,
  correctUserEmail,
  deleteNote,
  deleteUserAccount,
  extendSubscription,
  grantPlan,
  logoutAllDevices,
  reactivateUser,
  sendResetLink,
  setReferralBlocked,
  setWhatsappBlocked,
  setTrialLimit,
  suspendUser,
} from '../services/adminUserActions.js';
import { findUserById } from '../services/users.js';
import { getUserTechnical } from '../services/adminTechnical.js';
import { adjustWallet, getAdminWallet } from '../services/wallet.js';

const CSV_MAX_ROWS = 5000;

const usersQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  role: z.enum(['user', 'staff', ...STAFF_ROLES]).optional(),
  plan: z
    .string()
    .max(40)
    .regex(/^[a-z0-9][a-z0-9_-]*$/)
    .optional(),
  status: z.enum(['active', 'suspended']).optional(),
  specialty: z.string().regex(SPECIALTY_ID_RE).optional(),
  governorate: z.enum(GOVERNORATES).optional(),
  activeWithin: z.coerce.number().int().min(1).max(3650).optional(),
  casesMin: z.coerce.number().int().min(0).max(1_000_000).optional(),
  sort: z.enum(['createdAt', 'lastActive', 'name', 'casesTotal']).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  format: z.enum(['json', 'csv']).optional(),
});

const referralsQuerySchema = z.object({
  status: z.enum(REFERRAL_STATUSES).optional(),
  inviterId: z.string().regex(UUID_RE).optional(),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const walletQuerySchema = z.object({
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const detailQuerySchema = z.object({
  timelineCursor: z.string().min(1).max(300).optional(),
  timelineLimit: z.coerce.number().int().min(1).max(100).optional(),
});

/** Dentists: the searchable table, the full user page and every action on an account. */
export function createAdminUserRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now } = deps;
  const perm = (p: Parameters<typeof requirePermission>[2]) => requirePermission(deps.config, db, p);
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());
  const actorOf = (c: Parameters<typeof getStaff>[0]) => ({ id: getStaff(c).userId, name: getStaff(c).userName, role: getStaff(c).role });

  app.get('/admin/users', perm('users.view'), async (c) => {
    const { format, ...query } = parseQuery(c, usersQuerySchema);
    // A role without `users.contact` / `users.billing` (the Developer) neither sees those parts nor can find them: the search looks at names only and the plan filter is ignored.
    const caps = capsOf(getStaff(c).permissions);
    const filter = { ...query, ...(caps.contact ? {} : { nameOnly: true }), ...(caps.billing ? {} : { plan: undefined }) };
    if (format !== 'csv') {
      const page = await listUsers(db, filter, now());
      return c.json({ ...page, items: page.items.map((u) => scrubUserRow(u, caps)) });
    }

    const result = await listUsers(db, { ...filter, cursor: undefined, limit: CSV_MAX_ROWS }, now(), CSV_MAX_ROWS);
    result.items = result.items.map((u) => scrubUserRow(u, caps));
    await audit(db, ctxOf(c), 'export.users', { type: 'export', id: 'users' }, null, null, { rows: result.items.length, filter });
    const headers = [
      'id', 'name', 'email', 'phone', 'role', 'status', 'plan', 'billing', 'subscriptionEndsAt', 'casesUsedThisPeriod', 'casesTotal',
      'trialUsed', 'trialLimit', 'lastActiveAt', 'createdAt', 'governorate', 'mainSpecialty',
    ];
    const rows = result.items.map((u) => [
      u.id, u.name, u.email, u.phone, u.role, u.status, u.planCode, u.billing, u.subEndsAt, u.casesUsedThisPeriod, u.casesTotal,
      u.trialUsed, u.trialLimit, u.lastActiveAt, u.createdAt, u.governorate, u.mainSpecialty,
    ]);
    return csvResponse(c, 'users.csv', toCsv(headers, rows));
  });

  // Opening a dentist's page is itself recorded ("who looked at whom"). Paging the timeline is not.
  app.get('/admin/users/:id', perm('users.view'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    const { timelineCursor, timelineLimit } = parseQuery(c, detailQuerySchema);
    if (!(await findUserById(db, id))) throw new ApiError(404, 'not_found', 'User not found.');
    if (!timelineCursor) await audit(db, ctxOf(c), 'user.viewed', { type: 'user', id });
    const detail = await getUserDetail(db, id, now(), { cursor: timelineCursor, limit: timelineLimit });
    if (!detail) throw new ApiError(404, 'not_found', 'User not found.');
    return c.json(scrubUserDetail(detail, capsOf(getStaff(c).permissions)));
  });

  // The features this dentist used (all time) and how their share links did. One database call. Reading it is not recorded (it is a tab of the same page).
  app.get('/admin/users/:id/features', perm('users.view'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    const features = await getUserFeatures(db, id);
    if (!features) throw new ApiError(404, 'not_found', 'User not found.');
    return c.json(features);
  });

  // The technical view of a dentist (devices and builds, problem reports, sync figures of the last 7 days): the Developer's page. It needs `usage.view` (it is the meter's data)
  // and shows the problem reports only to someone with `issues.view`. Reading it is not recorded (it is a tab of the same page).
  app.get('/admin/users/:id/technical', perm('usage.view'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    const technical = await getUserTechnical(db, id, now(), { withReports: getStaff(c).permissions.includes('issues.view') });
    if (!technical) throw new ApiError(404, 'not_found', 'User not found.');
    return c.json(technical);
  });

  app.post('/admin/users/:id/notes', perm('users.edit'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    const { text } = await parseJsonBody(c, noteSchema);
    const me = await findUserById(db, getStaff(c).userId);
    return c.json({ note: await addNote(db, ctxOf(c), me?.name ?? '', id, text) }, 201);
  });

  app.delete('/admin/users/:id/notes/:noteId', perm('users.edit'), async (c) => {
    await deleteNote(db, ctxOf(c), uuidParam(c, 'id', 'User'), uuidParam(c, 'noteId', 'Note'));
    return c.body(null, 204);
  });

  app.post('/admin/users/:id/suspend', perm('users.edit'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    const { reason } = await parseJsonBody(c, suspendSchema);
    return c.json(await suspendUser(db, ctxOf(c), actorOf(c), id, reason));
  });

  app.post('/admin/users/:id/reactivate', perm('users.edit'), async (c) => c.json(await reactivateUser(db, ctxOf(c), actorOf(c), uuidParam(c, 'id', 'User'))));

  app.post('/admin/users/:id/logout-all', perm('users.edit'), async (c) => c.json(await logoutAllDevices(db, ctxOf(c), actorOf(c), uuidParam(c, 'id', 'User'))));

  app.post('/admin/users/:id/reset-link', perm('users.edit'), async (c) => {
    await sendResetLink(deps, ctxOf(c), actorOf(c), uuidParam(c, 'id', 'User'));
    return c.json({ ok: true });
  });

  // Correct a typo in a dentist's e-mail. Same permission as the other changes on a dentist's page; audited; no mail is sent.
  app.post('/admin/users/:id/email', perm('users.edit'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    const { email } = await parseJsonBody(c, correctEmailSchema);
    return c.json(await correctUserEmail(db, ctxOf(c), actorOf(c), id, email, deps.config));
  });

  app.post('/admin/users/:id/trial-limit', perm('users.edit'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    const { limit } = await parseJsonBody(c, trialLimitSchema);
    return c.json(await setTrialLimit(db, ctxOf(c), id, limit));
  });

  // Stop (or allow again) one dentist from inviting colleagues. Same permission as the other changes on a dentist's page.
  app.post('/admin/users/:id/referral-block', perm('users.edit'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    const { blocked } = await parseJsonBody(c, referralBlockSchema);
    return c.json(await setReferralBlocked(db, ctxOf(c), id, blocked));
  });

  // Never list this dentist on a WhatsApp outreach list (or allow it again). Same permission as the other changes on a dentist's page.
  app.post('/admin/users/:id/whatsapp-block', perm('users.edit'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    const { blocked } = await parseJsonBody(c, whatsappBlockSchema);
    return c.json(await setWhatsappBlocked(db, ctxOf(c), id, blocked));
  });

  // The invites log (who invited whom, and what came of it). Read-only; it shows who invited whom with their contact details, so it needs `users.contact`.
  app.get('/admin/referrals', perm('users.contact'), async (c) => c.json(await listAdminReferrals(db, parseQuery(c, referralsQuerySchema))));

  app.post('/admin/users/:id/bonus', perm('users.edit'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    const { cases, reason } = await parseJsonBody(c, bonusSchema);
    return c.json(await addBonusCases(db, ctxOf(c), id, cases, reason));
  });

  // Giving a paid plan for free is more sensitive than the actions above, so it has its own permission.
  app.post('/admin/users/:id/grant-plan', perm('users.grant_plan'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    const input = await parseJsonBody(c, grantPlanSchema);
    return c.json(await grantPlan(db, ctxOf(c), id, input), 201);
  });

  app.post('/admin/users/:id/extend', perm('users.grant_plan'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    const { days, reason } = await parseJsonBody(c, extendSchema);
    return c.json(await extendSubscription(db, ctxOf(c), id, days, reason));
  });

  // Wallet: the whole history of one dentist (viewing needs users.billing) ...
  app.get('/admin/users/:id/wallet', perm('users.billing'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    if (!(await findUserById(db, id))) throw new ApiError(404, 'not_found', 'User not found.');
    return c.json(await getAdminWallet(db, id, parseQuery(c, walletQuerySchema)));
  });

  // ... and a manual correction, which moves money and so needs the same permission as giving a plan for free.
  app.post('/admin/users/:id/wallet/adjust', perm('users.grant_plan'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    const input = await parseJsonBody(c, walletAdjustSchema);
    return c.json(await adjustWallet(db, ctxOf(c), id, input), 201);
  });

  // Danger zone: owner only, and the owner must type the dentist's email.
  app.delete('/admin/users/:id', perm('users.delete'), async (c) => {
    const id = uuidParam(c, 'id', 'User');
    if (getStaff(c).role !== 'owner') throw new ApiError(403, 'owner_required', 'Only an owner can delete an account.');
    const { confirmEmail } = await parseJsonBody(c, deleteUserSchema);
    await deleteUserAccount(deps, ctxOf(c), actorOf(c), id, confirmEmail);
    return c.body(null, 204);
  });

  return app;
}
