import { Hono } from 'hono';
import { z } from 'zod';
import {
  RECEIPT_MAX_BYTES,
  markNotificationsReadSchema,
  paymentPreviewSchema,
  paymentRequestFieldsSchema,
  type PaymentRequestFields,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { ApiError, sendError } from '../lib/errors.js';
import { getAuth, loadStaffAccess, requireAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { parseJsonBody } from '../lib/validate.js';
import { cancelRequest, createPaymentRequest, getRequestForReceipt, listOwnRequests, previewRequest } from '../services/billing.js';
import { getPlansResponse } from '../services/catalog.js';
import { checkReceipt } from '../services/files.js';
import { listRecentNotifications, markAllNotificationsRead, markNotificationsRead } from '../services/notifications.js';
import { getSubscriptionOverview } from '../services/subscriptionOverview.js';
import { getWallet, getWalletGifts } from '../services/wallet.js';
import { getReferral } from '../services/referrals.js';
import { findUserById } from '../services/users.js';

export const PAYMENT_REQUESTS_PER_HOUR = 10;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type FieldIssue = { path: string; code: string };

function issuesToFields(error: z.ZodError): FieldIssue[] {
  // Report only field names and codes; never echo the submitted values back.
  return error.issues.map((issue) =>
    issue.code === 'unrecognized_keys' ? { path: issue.keys.join(','), code: 'unrecognized_key' } : { path: issue.path.join('.'), code: issue.message },
  );
}

/**
 * Plans, subscription, payment requests (with receipt upload) and notifications.
 * Mounted BEFORE the "me" routes on purpose: /plans is public and must not hit their blanket auth middleware.
 */
export function createBillingRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now, storage } = deps;
  const auth = requireAuth(config);
  const submitLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: PAYMENT_REQUESTS_PER_HOUR });
  const previewLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 60 });
  const giftsLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 30 });

  // ---- public pricing
  app.get('/plans', async (c) => {
    c.header('Cache-Control', 'public, max-age=60');
    return c.json(await getPlansResponse(db));
  });

  // ---- subscription overview
  app.get('/subscription', auth, async (c) => {
    const { userId } = getAuth(c);
    return c.json(await getSubscriptionOverview(db, userId, now()));
  });

  // ---- pay-as-you-go wallet: balance, what it buys, bonus tiers and the last 50 movements
  app.get('/wallet', auth, async (c) => {
    const { userId } = getAuth(c);
    return c.json(await getWallet(db, userId));
  });

  // ---- gift history (levels, streaks, weekly goals, invites, campaigns): what each was for, its size in cases, when. Never the raw ledger reason.
  app.get('/wallet/gifts', auth, rateLimitMiddleware(giftsLimiter, now, (c) => `wallet-gifts:${getAuth(c).userId}`), async (c) => {
    const { userId } = getAuth(c);
    c.header('Cache-Control', 'private, no-store');
    return c.json(await getWalletGifts(db, userId));
  });

  // ---- invite a colleague: the dentist's code, link, reward sizes and counters
  app.get('/referral', auth, async (c) => {
    const { userId } = getAuth(c);
    const user = await findUserById(db, userId);
    if (!user) return sendError(c, 404, 'not_found', 'User not found.');
    return c.json(await getReferral(db, user, deps.config.APP_URL, now()));
  });

  // ---- payment requests
  app.post('/payment-requests/preview', auth, rateLimitMiddleware(previewLimiter, now, (c) => `pay-preview:${getAuth(c).userId}`), async (c) => {
    const { userId } = getAuth(c);
    const input = await parseJsonBody(c, paymentPreviewSchema);
    const { preview } = await previewRequest(db, userId, input, now());
    return c.json({ preview });
  });

  app.post('/payment-requests', auth, rateLimitMiddleware(submitLimiter, now, (c) => `pay-submit:${getAuth(c).userId}`), async (c) => {
    const { userId } = getAuth(c);

    if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('multipart/form-data')) {
      throw new ApiError(415, 'multipart_required', 'Send the request as multipart/form-data with a receipt file.');
    }
    let form: Record<string, string | File>;
    try {
      form = (await c.req.parseBody()) as Record<string, string | File>;
    } catch {
      throw new ApiError(422, 'invalid_form', 'The form could not be read.');
    }

    const raw: Record<string, string> = {};
    for (const [key, value] of Object.entries(form)) {
      if (key !== 'receipt' && typeof value === 'string') raw[key] = value;
    }
    const parsed = paymentRequestFieldsSchema.safeParse(raw);
    const problems: FieldIssue[] = parsed.success ? [] : issuesToFields(parsed.error);

    const receipt = form.receipt;
    if (!(receipt instanceof File)) problems.push({ path: 'receipt', code: 'receipt_required' });
    if (problems.length > 0 || !parsed.success || !(receipt instanceof File)) {
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', problems);
    }
    const fields: PaymentRequestFields = parsed.data;

    // Cheap size check first (before reading the bytes), then the real content check.
    if (receipt.size > RECEIPT_MAX_BYTES) throw new ApiError(413, 'receipt_too_large', 'The receipt must be 8 MB or smaller.');
    const bytes = new Uint8Array(await receipt.arrayBuffer());
    const checked = checkReceipt(bytes);
    if (!checked.ok) {
      if (checked.reason === 'too_large') throw new ApiError(413, 'receipt_too_large', 'The receipt must be 8 MB or smaller.');
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [
        { path: 'receipt', code: checked.reason === 'empty' ? 'receipt_required' : 'receipt_type_invalid' },
      ]);
    }

    const user = await findUserById(db, userId);
    if (!user) return sendError(c, 401, 'unauthorized', 'Account no longer exists.');
    if (user.status === 'suspended') return sendError(c, 403, 'account_suspended', 'This account has been suspended.');

    const { request, created } = await createPaymentRequest(deps, user, fields, {
      bytes,
      mime: checked.file.mime,
      sha256: checked.sha256,
      size: checked.size,
    });
    // 200 = this clientRequestId was already saved (a retry); 201 = newly created.
    return c.json({ request }, created ? 201 : 200);
  });

  app.get('/payment-requests', auth, async (c) => {
    const { userId } = getAuth(c);
    return c.json({ requests: await listOwnRequests(db, userId, 100, now()) });
  });

  app.get('/payment-requests/:id/receipt', auth, async (c) => {
    const { userId } = getAuth(c);
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return sendError(c, 404, 'not_found', 'Receipt not found.');
    const viewer = await findUserById(db, userId);
    if (!viewer) return sendError(c, 401, 'unauthorized', 'Account no longer exists.');
    // Same 404 for "not yours" and "does not exist", so ids cannot be probed.
    // Staff may open any receipt only if their role may view payment requests (and two-step login is satisfied).
    let canViewAll = false;
    if (viewer.role !== 'user') {
      const access = await loadStaffAccess(config, db, viewer.id);
      canViewAll = typeof access === 'object' && access.permissions.includes('requests.view');
    }
    const found = await getRequestForReceipt(db, id, { id: viewer.id, canViewAll });
    if (!found) return sendError(c, 404, 'not_found', 'Receipt not found.');
    const bytes = await storage.get(found.storageKey);
    if (!bytes) return sendError(c, 404, 'not_found', 'Receipt not found.');
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': found.mime,
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'private, no-store',
        'Content-Disposition': 'inline',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.post('/payment-requests/:id/cancel', auth, async (c) => {
    const { userId } = getAuth(c);
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) throw new ApiError(404, 'not_found', 'Payment request not found.');
    return c.json({ request: await cancelRequest(deps, userId, id) });
  });

  // ---- notifications
  app.get('/notifications', auth, async (c) => {
    const { userId } = getAuth(c);
    const { items, unreadCount } = await listRecentNotifications(db, userId);
    return c.json({ notifications: items, unreadCount });
  });

  app.post('/notifications/read', auth, async (c) => {
    const { userId } = getAuth(c);
    const body = await parseJsonBody(c, markNotificationsReadSchema);
    const at = now();
    if ('all' in body) return c.json({ marked: await markAllNotificationsRead(db, userId, body.upTo ? Date.parse(body.upTo) : at, at) });
    return c.json({ marked: await markNotificationsRead(db, userId, body.ids, at) });
  });

  return app;
}
